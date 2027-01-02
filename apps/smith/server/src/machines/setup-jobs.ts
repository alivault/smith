import { randomBytes } from "node:crypto"
import { homedir } from "node:os"
import { resolve } from "node:path"

import { VERSION } from "../config.ts"
import { MachineError, type MachineInfo } from "./manager.ts"
import {
  findProfile,
  labelFromTarget,
  machineDir,
  newMachineId,
  readProfiles,
  validTarget,
  writeProfiles,
  type MachineProfile,
} from "./profiles.ts"
import {
  errorTailscaleCheck,
  firstUrl,
  TailscaleCheckError,
  tailscaleCheckMessage,
} from "./remote.ts"
import {
  needsTerminalInput,
  runSetup,
  SETUP_STEPS,
  SetupCanceled,
  type SetupFailure,
  type SetupQuestion,
  type SetupStepId,
  type SetupStepState,
  type SetupTransport,
} from "./setup.ts"
import { SshTransport } from "./ssh.ts"
import {
  shellQuote,
  TAILSCALE_CHECK_WAIT_MS,
  TransportError,
  type TailscaleCheck,
} from "./transport.ts"

export type SetupJobState = "running" | "waiting" | "done" | "failed"

export type SetupJobStep = {
  id: SetupStepId
  state: SetupStepState
  detail?: string
}

export type SetupJobPrompt = SetupQuestion & { id: string }

export type SetupJobApproval = {
  reason: "tailscale-check"
  message: string
  url?: string
}

export type SetupJob = {
  id: string
  kind: "add" | "repair"
  machineId: string
  label: string
  target: string
  dataDir: string | null
  state: SetupJobState
  steps: SetupJobStep[]
  prompt?: SetupJobPrompt
  approval?: SetupJobApproval
  error?: SetupFailure
  added?: boolean
  log: string[]
  startedAt: number
  endedAt?: number
}

export type SetupRequest =
  | { kind: "add"; target: string; label?: string; dataDir?: string }
  | { kind: "repair"; id: string }

export type SetupHost = {
  reload(): void
  retry(idOrLabel: string): void
  info(id: string): MachineInfo | undefined
  subscribe(listener: () => void): () => void
}

export type SetupTerminals = {
  spawnJob(
    jobId: string,
    command: string,
    cwd: string,
    handlers: {
      label?: string
      onOutput: (data: string) => void
      onExit: () => void
    }
  ): Promise<unknown>
}

export type SetupJobsOptions = {
  machinesFile: string
  machinesDir: string
  hubDir: string
  host: SetupHost
  transport?: (profile: MachineProfile) => SetupTransport
  terminals?: SetupTerminals
  launcher?: string[]
  connectTimeoutMs?: number
  promptTimeoutMs?: number
  version?: string
}

const KEEP_ENDED_MS = 30 * 60_000
const MAX_JOBS = 20

type Running = {
  job: SetupJob
  abort: AbortController
  answer?: (yes: boolean) => void
  listeners: Set<(job: SetupJob) => void>
  terminalJob?: string
}

export class SetupJobs {
  readonly #options: SetupJobsOptions
  readonly #jobs = new Map<string, Running>()

  constructor(options: SetupJobsOptions) {
    this.#options = options
  }

  #transport(profile: MachineProfile) {
    return (
      this.#options.transport?.(profile) ??
      new SshTransport({ profile, machinesDir: this.#options.machinesDir })
    )
  }

  #prune() {
    const now = Date.now()
    for (const [id, entry] of this.#jobs)
      if (entry.job.endedAt && now - entry.job.endedAt > KEEP_ENDED_MS)
        this.#jobs.delete(id)
    while (this.#jobs.size >= MAX_JOBS) {
      const oldest = [...this.#jobs.values()].find((entry) => entry.job.endedAt)
      if (!oldest) break
      this.#jobs.delete(oldest.job.id)
    }
  }

  start(request: SetupRequest): SetupJob {
    this.#prune()
    let profile: MachineProfile
    const profiles = this.#profiles()
    if (request.kind === "add") {
      let target: string
      try {
        target = validTarget(request.target)
      } catch (error) {
        throw new MachineError(400, (error as Error).message)
      }
      const label = request.label?.trim() || labelFromTarget(target)
      if (findProfile(profiles, label))
        throw new MachineError(
          409,
          `A machine with the label ${label} exists. Choose another label.`
        )
      const dataDir = request.dataDir?.trim() || null
      if (dataDir?.startsWith("-"))
        throw new MachineError(400, `Invalid data directory: ${dataDir}`)
      profile = {
        id: newMachineId(profiles.map((entry) => entry.id)),
        label: label.slice(0, 64),
        target,
        dataDir,
        enabled: true,
      }
    } else {
      const found = findProfile(profiles, request.id)
      if (!found) throw new MachineError(404, `Unknown machine: ${request.id}`)
      if (!found.enabled)
        throw new MachineError(
          409,
          `${found.label} is disabled. Enable it first.`
        )
      profile = found
    }
    for (const entry of this.#jobs.values())
      if (
        !entry.job.endedAt &&
        (entry.job.machineId === profile.id ||
          (request.kind === "add" && entry.job.target === profile.target))
      )
        throw new MachineError(
          409,
          `${profile.label} is already being set up. Wait until it ends.`
        )
    const job: SetupJob = {
      id: `s_${randomBytes(6).toString("hex")}`,
      kind: request.kind,
      machineId: profile.id,
      label: profile.label,
      target: profile.target,
      dataDir: profile.dataDir,
      state: "running",
      steps: SETUP_STEPS.map((id) => ({ id, state: "pending" })),
      log: [],
      startedAt: Date.now(),
    }
    const entry: Running = {
      job,
      abort: new AbortController(),
      listeners: new Set(),
    }
    this.#jobs.set(job.id, entry)
    void this.#run(entry, profile)
    return this.#snapshot(job)
  }

  #profiles() {
    try {
      return readProfiles(this.#options.machinesFile)
    } catch (error) {
      throw new MachineError(
        409,
        `machines.json is not valid: ${(error as Error).message}`
      )
    }
  }

  #snapshot(job: SetupJob): SetupJob {
    return structuredClone(job)
  }

  #emit(entry: Running) {
    const snapshot = this.#snapshot(entry.job)
    for (const listener of entry.listeners) {
      try {
        listener(snapshot)
      } catch (error) {
        console.error("[smith] setup listener failed:", error)
      }
    }
  }

  #step(
    entry: Running,
    id: SetupStepId,
    state: SetupStepState,
    detail?: string
  ) {
    const step = entry.job.steps.find((item) => item.id === id)
    if (!step) return
    delete entry.job.approval
    step.state = state
    if (detail !== undefined) step.detail = detail
    else if (state === "running") delete step.detail
    this.#emit(entry)
  }

  #confirm(entry: Running, question: SetupQuestion) {
    return new Promise<boolean>((resolve) => {
      if (entry.abort.signal.aborted) {
        resolve(false)
        return
      }
      const timer = setTimeout(
        () => finish(false),
        this.#options.promptTimeoutMs ?? 10 * 60_000
      )
      timer.unref?.()
      const finish = (yes: boolean) => {
        clearTimeout(timer)
        entry.abort.signal.removeEventListener("abort", onAbort)
        entry.answer = undefined
        delete entry.job.prompt
        entry.job.state = "running"
        this.#emit(entry)
        resolve(yes)
      }
      const onAbort = () => finish(false)
      entry.abort.signal.addEventListener("abort", onAbort, { once: true })
      entry.answer = finish
      entry.job.prompt = {
        ...question,
        id: randomBytes(4).toString("hex"),
      }
      entry.job.state = "waiting"
      this.#emit(entry)
    })
  }

  #approval(entry: Running, label: string, check: TailscaleCheck) {
    if (entry.job.endedAt) return
    entry.job.approval = {
      reason: "tailscale-check",
      message: tailscaleCheckMessage(label),
      ...(check.url ? { url: check.url } : {}),
    }
    const step = entry.job.steps.find((item) => item.state === "running")
    if (step) step.detail = "Waiting for approval in Tailscale"
    this.#emit(entry)
  }

  async #run(entry: Running, profile: MachineProfile) {
    const { job } = entry
    const transport = this.#transport(profile)
    const stopChecks = transport.onTailscaleCheck?.((check) =>
      this.#approval(entry, profile.label, check)
    )
    try {
      await runSetup({
        profile,
        transport,
        dir: machineDir(this.#options.machinesDir, profile.id),
        install: true,
        signal: entry.abort.signal,
        version: this.#options.version ?? VERSION,
        reporter: {
          log: (message) => {
            job.log.push(message)
            this.#emit(entry)
          },
          step: (id, state, detail) => this.#step(entry, id, state, detail),
          confirm: (question) => this.#confirm(entry, question),
        },
      })
      if (entry.abort.signal.aborted) throw new SetupCanceled("Canceled.")
      this.#step(entry, "connect", "running")
      if (job.kind === "add") {
        const latest = this.#profiles()
        if (findProfile(latest, profile.label))
          throw new Error(
            `A machine with the label ${profile.label} was added meanwhile.`
          )
        writeProfiles(this.#options.machinesFile, [...latest, profile])
        job.added = true
        this.#options.host.reload()
      }
      this.#options.host.retry(profile.id)
      await this.#waitOnline(entry, profile)
      this.#step(entry, "connect", "done")
      job.state = "done"
    } catch (error) {
      const failed = job.steps.find((step) => step.state === "running")
      if (failed) failed.state = "failed"
      job.error = this.#failure(error, profile, failed?.id)
      job.state = "failed"
    } finally {
      stopChecks?.()
      delete job.prompt
      delete job.approval
      entry.answer = undefined
      job.endedAt = Date.now()
      await transport.close().catch(() => undefined)
      this.#emit(entry)
    }
  }

  #waitOnline(entry: Running, profile: MachineProfile) {
    const started = Date.now()
    return new Promise<void>((resolve, reject) => {
      let stop = () => {}
      const timeout = () => {
        stop()
        const info = this.#options.host.info(profile.id)
        const problem = info?.problem
        reject(
          problem?.reason === "tailscale-check"
            ? new TailscaleCheckError(problem.message, {
                text: problem.detail ?? "",
                ...(problem.url ? { url: problem.url } : {}),
              })
            : new Error(
                problem?.message ??
                  `The hub did not connect to ${profile.label} in time.`
              )
        )
      }
      let timer = setTimeout(timeout, this.#options.connectTimeoutMs ?? 60_000)
      timer.unref?.()
      let waiting = false
      const check = () => {
        if (entry.abort.signal.aborted) {
          finish()
          reject(new SetupCanceled("Canceled."))
          return
        }
        const info = this.#options.host.info(profile.id)
        if (info?.state === "online") {
          finish()
          resolve()
        } else if (
          info &&
          info.state === "attention" &&
          info.problem?.reason === "tailscale-check"
        ) {
          if (!waiting) {
            waiting = true
            clearTimeout(timer)
            timer = setTimeout(timeout, TAILSCALE_CHECK_WAIT_MS)
            timer.unref?.()
          }
          const url = info.problem.url
          if (!entry.job.approval || entry.job.approval.url !== url)
            this.#approval(entry, profile.label, {
              text: info.problem.detail ?? "",
              ...(url ? { url } : {}),
            })
        } else if (
          info &&
          info.since >= started &&
          (info.state === "attention" || info.state === "offline") &&
          info.problem
        ) {
          finish()
          const error = new Error(info.problem.message) as Error & {
            detail?: string
          }
          if (info.problem.detail) error.detail = info.problem.detail
          reject(error)
        }
      }
      const finish = () => {
        clearTimeout(timer)
        stop()
      }
      stop = this.#options.host.subscribe(check)
      check()
    })
  }

  #failure(
    error: unknown,
    profile: MachineProfile,
    step: SetupStepId | undefined
  ): SetupFailure {
    if (error instanceof SetupCanceled || this.#aborted(error))
      return {
        message: error instanceof SetupCanceled ? error.message : "Canceled.",
        canceled: true,
      }
    const message = error instanceof Error ? error.message : String(error)
    const check = errorTailscaleCheck(error)
    if (check)
      return {
        message: tailscaleCheckMessage(profile.label),
        reason: "tailscale-check",
        ...(check.text ? { detail: check.text } : {}),
        ...(check.url ? { url: check.url } : {}),
      }
    if (error instanceof TransportError) {
      const text = `${error.message}\n${error.stderr}`
      const url = firstUrl(text)
      const terminal = step === "ssh" && !url && needsTerminalInput(text)
      return {
        message: terminal
          ? `SSH needs a password or a key passphrase for ${profile.label}.`
          : message,
        ...(error.stderr ? { detail: error.stderr } : {}),
        ...(terminal ? { needsTerminal: true } : {}),
        ...(url ? { url } : {}),
      }
    }
    const detail = (error as { detail?: unknown }).detail
    return {
      message,
      ...(typeof detail === "string" && detail ? { detail } : {}),
    }
  }

  #aborted(error: unknown) {
    return (
      error instanceof Error &&
      (error.name === "AbortError" || error.message === "Aborted")
    )
  }

  get(id: string) {
    const entry = this.#jobs.get(id)
    return entry ? this.#snapshot(entry.job) : undefined
  }

  #require(id: string) {
    const entry = this.#jobs.get(id)
    if (!entry) throw new MachineError(404, "This setup is not known")
    return entry
  }

  answer(id: string, promptId: string, yes: boolean) {
    const entry = this.#require(id)
    if (!entry.answer || entry.job.prompt?.id !== promptId)
      throw new MachineError(409, "This question is not open any more")
    entry.answer(yes)
    return this.#snapshot(entry.job)
  }

  cancel(id: string) {
    const entry = this.#require(id)
    if (!entry.job.endedAt) entry.abort.abort()
    return this.#snapshot(entry.job)
  }

  subscribe(id: string, listener: (job: SetupJob) => void) {
    const entry = this.#require(id)
    entry.listeners.add(listener)
    return () => {
      entry.listeners.delete(listener)
    }
  }

  terminalCommand(id: string) {
    const { job } = this.#require(id)
    const launcher = this.#options.launcher
    if (!launcher?.length)
      throw new MachineError(501, "This hub cannot open a terminal for this")
    const args =
      job.kind === "add" && !job.added
        ? [
            "machine",
            "add",
            job.target,
            "--label",
            job.label,
            ...(job.dataDir ? ["--data-dir", job.dataDir] : []),
          ]
        : ["machine", "reconnect", job.machineId]
    return [...launcher, ...args, "--hub-dir", this.#options.hubDir]
      .map(shellQuote)
      .join(" ")
  }

  async openTerminal(id: string) {
    const entry = this.#require(id)
    if (entry.job.state !== "failed")
      throw new MachineError(409, "This setup did not fail")
    const terminals = this.#options.terminals
    if (!terminals)
      throw new MachineError(501, "This hub has no terminals for this")
    const command = this.terminalCommand(id)
    const terminalJob = `msetup${randomBytes(5).toString("hex")}`
    const shown = `printf '%s\\n' ${shellQuote(`$ ${command}`)}; ${command}`
    await terminals.spawnJob(terminalJob, shown, homedir(), {
      label: `smith machine ${entry.job.kind === "add" && !entry.job.added ? "add" : "reconnect"} ${entry.job.label}`,
      onOutput: () => {},
      onExit: () => {
        try {
          this.#options.host.reload()
          this.#options.host.retry(entry.job.machineId)
        } catch {}
      },
    })
    entry.terminalJob = terminalJob
    return { jobId: terminalJob, command }
  }

  close() {
    for (const entry of this.#jobs.values()) entry.abort.abort()
  }
}

export function currentLauncher() {
  const script = process.argv[1]
  return script ? [process.execPath, resolve(script)] : []
}
