/**
 * Machine setup from the web: `smith machine add` and `reconnect` as jobs
 * of the hub, without a terminal. A job runs the shared setup
 * (`setup.ts`) with SSH in batch mode, so SSH never asks for input. The
 * questions of the setup (an unknown host key, an install, an update)
 * become prompts that the dialog answers with buttons. A client follows a
 * job with `GET /api/machines/setup/<id>/events`.
 *
 * When SSH needs a password or a passphrase, the dialog can run the same
 * command in a terminal of the hub. The hub builds that command itself
 * from the job (its own launcher, `machine add` or `reconnect`, and the
 * values of the job); a client only names the job.
 */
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

/**
 * The job waits for an approval in a browser: SSH waits for a Tailscale SSH
 * check. The job continues by itself after the approval. It goes away when
 * the step ends.
 */
export type SetupJobApproval = {
  reason: "tailscale-check"
  message: string
  /** The page that approves the connection. */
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
  /** While `state` is `running`: the job waits for this approval. */
  approval?: SetupJobApproval
  error?: SetupFailure
  /** The profile is in `machines.json` (an add that got that far). */
  added?: boolean
  /** The lines that the terminal would print. */
  log: string[]
  startedAt: number
  endedAt?: number
}

export type SetupRequest =
  | { kind: "add"; target: string; label?: string; dataDir?: string }
  | { kind: "repair"; id: string }

/** What the jobs need of the machine manager. */
export type SetupHost = {
  reload(): void
  retry(idOrLabel: string): void
  info(id: string): MachineInfo | undefined
  subscribe(listener: () => void): () => void
}

/** What the jobs need of the terminals. */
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
  /** The data directory of the hub (`--hub-dir` of the terminal command). */
  hubDir: string
  host: SetupHost
  /** The transport of a setup; tests use a fake. Never interactive. */
  transport?: (profile: MachineProfile) => SetupTransport
  terminals?: SetupTerminals
  /** The command that starts this Smith: node and its script. */
  launcher?: string[]
  /** How long the hub may take to connect after the setup. */
  connectTimeoutMs?: number
  /** How long a prompt waits for an answer. */
  promptTimeoutMs?: number
  /** The version that an install puts on the machine. */
  version?: string
}

/** Jobs that ended stay this long, so a dialog can read the result. */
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

  /** Start a setup. Throws a `MachineError` for a bad request. */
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
    // The step that waited for an approval moved on.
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

  /** SSH waits for a Tailscale SSH check: show its URL in the step. */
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
        // Read again: the file can have changed while the setup ran.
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
      // Keep the SSH master: the hub uses it without asking again.
      await transport.close().catch(() => undefined)
      this.#emit(entry)
    }
  }

  /** Wait until the hub's connection is online, or fails after the setup. */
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
          // The hub's SSH waits for an approval and continues after it.
          // Show the approval, and give the user the time of the check.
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

  /** Answer the open prompt of a job. */
  answer(id: string, promptId: string, yes: boolean) {
    const entry = this.#require(id)
    if (!entry.answer || entry.job.prompt?.id !== promptId)
      throw new MachineError(409, "This question is not open any more")
    entry.answer(yes)
    return this.#snapshot(entry.job)
  }

  /** Stop a job. An ended job stays as it is. */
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

  /**
   * The command that does the same setup in a terminal, so that SSH can
   * ask for a password. Only values of the job go into it, each quoted.
   */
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

  /**
   * Run the command of a failed job in a terminal job of the hub. Returns
   * the ID of the terminal job: the client shows its tab.
   */
  async openTerminal(id: string) {
    const entry = this.#require(id)
    if (entry.job.state !== "failed")
      throw new MachineError(409, "This setup did not fail")
    const terminals = this.#options.terminals
    if (!terminals)
      throw new MachineError(501, "This hub has no terminals for this")
    const command = this.terminalCommand(id)
    const terminalJob = `msetup${randomBytes(5).toString("hex")}`
    // Show the command first, so the user sees what runs.
    const shown = `printf '%s\\n' ${shellQuote(`$ ${command}`)}; ${command}`
    await terminals.spawnJob(terminalJob, shown, homedir(), {
      label: `smith machine ${entry.job.kind === "add" && !entry.job.added ? "add" : "reconnect"} ${entry.job.label}`,
      onOutput: () => {},
      onExit: () => {
        // A terminal add writes machines.json; read it now.
        try {
          this.#options.host.reload()
          this.#options.host.retry(entry.job.machineId)
        } catch {
          // The command failed before it added the machine.
        }
      },
    })
    entry.terminalJob = terminalJob
    return { jobId: terminalJob, command }
  }

  /** Stop all jobs (the server stops). */
  close() {
    for (const entry of this.#jobs.values()) entry.abort.abort()
  }
}

/** The command that starts this Smith server's CLI: node and its script. */
export function currentLauncher() {
  const script = process.argv[1]
  return script ? [process.execPath, resolve(script)] : []
}
