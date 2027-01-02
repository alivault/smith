import { utimesSync } from "node:fs"
import { readdir, stat, unlink } from "node:fs/promises"
import { join } from "node:path"

import type { Context } from "@earendil-works/chord/context"
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context"
import Type from "typebox"
import {
  defineDoc,
  defineExtension,
  defineTool,
  section,
  type ConversationId,
  type DocumentReader,
  type ToolExecutionApi,
} from "@earendil-works/pi-durable"

import {
  PluginCommandError,
  type SmithAgentFeature,
  type SmithPlugin,
  type SmithPluginServices,
} from "../../contract.ts"
import {
  agentIdOf,
  clip,
  conversationOf,
  cwdOf,
  deleteJobLog,
  DevServerScanner,
  errorResult,
  formatBytes,
  formatDuration,
  jobLogParts,
  jobResources,
  jobScopesAvailable,
  json,
  loginShell,
  plainLine,
  projectOrOwnFolder,
  readLogTailLines,
  readLogTailRaw,
  scanLogLines,
  scopeLimits,
  stopScope,
  StringEnum,
  textResult,
  validSize,
  type AgentJob,
  type JobHandlers,
  type PtyEnd,
} from "../../toolkit.ts"
import { InputWaitWatcher, readTerminalMode } from "./input-wait.ts"
import { KEY_NAMES, keyBytes } from "./terminal-keys.ts"

export { jobLogPath, plainText } from "../../toolkit.ts"

export type Job = {
  id: string
  name: string
  command: string
  cwd: string
  status: "running" | "exited" | "stopped" | "lost" | "failed"
  exitCode?: number
  signal?: number
  startedAt: number
  endedAt?: number
  notifyOnExit: boolean
  waitOnExit?: boolean
  pid?: number
  waiting?: { since: number; prompt: string; secret: boolean }
  focus?: {
    prompt: string
    at: number
    inline?: boolean
  }
  callId?: string
  shell?: boolean
  devServer?: { port: number; path: string }
}

export function jobNeedingUser(state: JobsState | null | undefined) {
  for (const job of Object.values(state?.items ?? {})) {
    if (job.status !== "running") continue
    if (job.focus)
      return { jobId: job.id, name: job.name, prompt: job.focus.prompt }
    if (job.waiting?.secret)
      return {
        jobId: job.id,
        name: job.name,
        prompt: job.waiting.prompt || "The job waits for input.",
      }
  }
  return undefined
}

export function jobWaiting(state: JobsState | null | undefined) {
  const running = Object.values(state?.items ?? {}).filter(
    (job) => job.status === "running" && job.notifyOnExit && job.waitOnExit
  )
  return running.length > 0
    ? `${running.length === 1 ? "a job" : `${running.length} jobs`} (${running.map((job) => job.name).join(", ")})`
    : undefined
}

const AGENT_JOBS_LIMIT = 10

export function agentJobs(
  state: JobsState | undefined,
  turnStartedAt?: number
): AgentJob[] | undefined {
  const result: AgentJob[] = []
  const items = Object.values(state?.items ?? {}).sort(
    (left, right) => left.startedAt - right.startedAt
  )
  for (const job of items) {
    if (job.shell) continue
    if (job.status === "running") {
      result.push({
        id: job.id,
        name: job.name,
        state: job.focus || job.waiting ? "input" : "running",
      })
    } else if (
      !job.notifyOnExit &&
      (job.status === "failed" ||
        job.status === "lost" ||
        (job.status === "exited" &&
          (job.exitCode !== 0 || job.signal !== undefined))) &&
      (turnStartedAt === undefined || (job.endedAt ?? 0) > turnStartedAt)
    ) {
      result.push({
        id: job.id,
        name: job.name,
        state: "failed",
        ...(job.endedAt ? { endedAt: job.endedAt } : {}),
      })
    }
  }
  return result.length ? result.slice(-AGENT_JOBS_LIMIT) : undefined
}

export type JobsState = { items: Record<string, Job> }

export const JobsDoc = defineDoc<JobsState>({
  kind: "smith.jobs",
  checkpointWhen: () => false,
  version: 1,
  scope: "conversation",
  history: "latest",
  fork: "initial",
  initial: () => ({ items: {} }),
})

export const jobsAgentFeature: SmithAgentFeature = {
  id: "jobs",
  order: 20,
  kinds: ["smith.jobs"],
  read: (reader, conversationId, context) =>
    reader.snapshot(JobsDoc, conversationId, context),
  waiting: (state) => jobWaiting(state as JobsState | undefined),
  needsInput: (state) =>
    Boolean(jobNeedingUser(state as JobsState | undefined)),
  needsInputText: (state) => {
    const job = jobNeedingUser(state as JobsState | undefined)
    return job ? `${job.name}: ${job.prompt}` : undefined
  },
  needsInputJob: (state) => jobNeedingUser(state as JobsState | undefined),
  jobs: (state, turnStartedAt) =>
    agentJobs(state as JobsState | undefined, turnStartedAt),
}

export const JobIndexDoc = defineDoc<{ running: Record<string, number> }>({
  kind: "smith.jobs.index",
  checkpointWhen: () => false,
  version: 1,
  scope: "session",
  initial: () => ({ running: {} }),
})

const MAX_RUNNING_PER_AGENT = 8
const KEEP_FINISHED = 30
const OLD_LOG_MS = 7 * 24 * 60 * 60 * 1000

const EXIT_SETTLE_MS = 1000
const WAITING_MESSAGE_DELAY_MS = 8000

const MAX_TAIL_LINES = 1000

export async function readJobLog(
  dataDir: string,
  jobId: string,
  lines = MAX_TAIL_LINES
) {
  return (await readLogTailLines(jobLogParts(dataDir, jobId), lines)).join("\n")
}

function describeJob(job: Job, now = Date.now()) {
  const runtime = formatDuration((job.endedAt ?? now) - job.startedAt)
  const state =
    job.status === "running"
      ? `running for ${runtime}`
      : job.status === "exited"
        ? `exited with code ${job.exitCode} after ${runtime}`
        : `${job.status} after ${runtime}`
  const waiting =
    job.status === "running" && job.waiting
      ? `, waits for input${job.waiting.secret ? " (echo off)" : ""}: ${clip(job.waiting.prompt, 200)}`
      : ""
  return `${job.id} (${job.name}) ${state}${waiting}: ${job.command}`
}

export type JobAccess = "own" | "control" | "view"

type FoundJob = {
  job: Job
  conversationId: ConversationId
  owner: string
  access: JobAccess
}

function jobCallDetails(
  found: Pick<FoundJob, "job" | "owner">,
  caller: string
) {
  return {
    id: found.job.id,
    name: found.job.name,
    ...(found.owner !== caller ? { agentId: found.owner } : {}),
  }
}

type JobAgentLookup = Pick<
  SmithPluginServices["agents"],
  "current" | "has" | "meta"
>

function projectOf(services: { agents: JobAgentLookup }, id: string) {
  const meta = services.agents.meta(id)
  return projectOrOwnFolder(meta)
}

export function jobAccess(
  services: { agents: JobAgentLookup },
  caller: string,
  owner: string
): JobAccess | undefined {
  const { agents } = services
  const current = agents.current(owner) ?? owner
  if (current === caller || owner === caller) return "own"
  if (!agents.has(caller) || !agents.has(current)) return undefined
  let visibleAbove = false
  let parent = agents.meta(current).parent
  for (let hops = 0; parent && hops < 50; hops += 1) {
    const above = agents.current(parent) ?? parent
    if (above === caller) return "control"
    if (!agents.has(above)) break
    const meta = agents.meta(above)
    if (!meta.archived) visibleAbove = true
    parent = meta.parent
  }
  if (projectOf(services, current) !== projectOf(services, caller))
    return undefined
  return agents.meta(current).archived && !visibleAbove ? "control" : "view"
}

function agentLabel(services: { agents: JobAgentLookup }, id: string) {
  const current = services.agents.current(id) ?? id
  const name = services.agents.has(current)
    ? services.agents.meta(current).name
    : undefined
  return name ? `agent ${current} ("${name}")` : `agent ${current}`
}

const MAX_WAIT_MS = 300_000

function describeWait(job: Job, result: WaitResult) {
  switch (result.type) {
    case "match": {
      const found = result.earlier
        ? `Found in earlier output${result.number ? ` (line ${result.number})` : ""}: ${result.line}`
        : `Matched new output: ${result.line}`
      return result.exit
        ? `${found}\nThen the job exited with code ${result.exit.exitCode}.`
        : found
    }
    case "waiting":
      return `The job waits for input${result.secret ? " with echo off (a password or secret: only the user can type it)" : ""}. Last line: ${result.prompt || "(empty)"}\n${result.secret ? "Use the terminal tool's focus action to bring the user to it." : "Read it with the terminal tool: you may answer with send_text or send_keys, or use focus when the answer is the user's."}`
    case "exit":
      return `The job exited with code ${result.exitCode}${result.signal ? ` (signal ${result.signal})` : ""}.`
    case "ended":
      return job.status === "exited"
        ? `The job exited with code ${job.exitCode}.`
        : `The job does not run (${job.status}).`
    case "timeout":
      return job.waiting
        ? `Timed out. The job still waits for input: ${job.waiting.prompt || "(empty)"}`
        : job.notifyOnExit
          ? "Timed out. The job still runs. Do not wait again: end your turn, and its exit message starts a new turn."
          : "Timed out. The job still runs."
    case "aborted":
      return "The wait was stopped."
  }
}

async function changeJob(
  documents: SmithPluginServices["documents"],
  conversationId: ConversationId,
  jobId: string,
  change: Partial<Job>,
  context: Context,
  dataDir?: string
) {
  const pruned: string[] = []
  await documents.transaction(async (tx) => {
    pruned.length = 0
    const draft = (await tx.doc(
      JobsDoc,
      conversationId
    )) as unknown as JobsState
    const job = draft.items[jobId]
    if (job) Object.assign(job, json(change))
    if (job && change.status && change.status !== "running") {
      delete job.waiting
      delete job.focus
    }
    if (change.status && change.status !== "running") {
      const index = await tx.doc(JobIndexDoc)
      delete index.running[jobId]
      const finished = Object.values(draft.items)
        .filter((item) => item.status !== "running")
        .sort((left, right) => (left.endedAt ?? 0) - (right.endedAt ?? 0))
      for (const old of finished.slice(
        0,
        Math.max(0, finished.length - KEEP_FINISHED)
      )) {
        delete draft.items[old.id]
        pruned.push(old.id)
      }
    }
  }, context)
  if (dataDir) {
    for (const id of pruned) deleteJobLog(dataDir, id)
    if (change.status && change.status !== "running")
      touchJobLog(dataDir, jobId)
  }
}

async function editRunningJob(
  documents: SmithPluginServices["documents"],
  conversationId: ConversationId,
  jobId: string,
  edit: (job: Job) => void,
  context: Context
) {
  await documents.update(
    JobsDoc,
    conversationId,
    (state) => {
      const draft = state as unknown as JobsState
      const job = draft.items[jobId]
      if (job?.status === "running") edit(job)
    },
    context
  )
}

async function steerAgent(
  services: Pick<SmithPluginServices, "agents">,
  conversationId: ConversationId,
  text: string,
  requestId: string
) {
  await services.agents.notify(
    conversationId,
    text,
    requestId,
    BACKGROUND_CONTEXT
  )
}

function configText(
  services: Pick<SmithPluginServices, "config">,
  key: string
) {
  const value = services.config.get()[key]
  return typeof value === "string" && validSize(value) ? value : ""
}

function touchJobLog(dataDir: string, jobId: string) {
  const now = new Date()
  for (const path of jobLogParts(dataDir, jobId)) {
    try {
      utimesSync(path, now, now)
    } catch {}
  }
}

export async function deleteOldJobLogs(
  dataDir: string,
  running: ReadonlySet<string>,
  now = Date.now()
) {
  let names: string[]
  try {
    names = await readdir(join(dataDir, "jobs"))
  } catch {
    return 0
  }
  let deleted = 0
  for (const name of names) {
    const match = /^([a-z0-9]+)(?:\.1)?\.log$/i.exec(name)
    if (!match || running.has(match[1]!)) continue
    const path = join(dataDir, "jobs", name)
    try {
      if (now - (await stat(path)).mtimeMs < OLD_LOG_MS) continue
      await unlink(path)
      deleted += 1
    } catch {}
  }
  return deleted
}

type WaitEvent =
  | { type: "line"; line: string }
  | { type: "waiting"; prompt: string; secret: boolean }
  | { type: "exit"; exitCode: number; signal?: number }

type Waiter = (event: WaitEvent) => boolean

export type WaitResult =
  | {
      type: "match"
      line: string
      number?: number
      earlier?: boolean
      exit?: { exitCode: number }
    }
  | { type: "waiting"; prompt: string; secret: boolean }
  | { type: "exit"; exitCode: number; signal?: number }
  | { type: "ended" }
  | { type: "timeout" }
  | { type: "aborted" }

type LiveJob = {
  job: Job
  conversationId: ConversationId
  watcher?: InputWaitWatcher
  waiters: Set<Waiter>
  partial: string
  episode: number
  reported?: number
  device?: string
  outputListeners: Set<() => void>
  focused?: boolean
  devServer: DevServerScanner
}

class JobRunner {
  readonly #services: SmithPluginServices
  readonly #dataDir: string
  readonly #exits = new Map<
    string,
    Promise<{ exitCode: number; signal?: number }>
  >()
  readonly #live = new Map<string, LiveJob>()

  constructor(services: SmithPluginServices) {
    this.#services = services
    this.#dataDir = services.dataDir
  }

  async start(
    services: SmithPluginServices,
    conversationId: ConversationId,
    job: Job
  ) {
    const { live, handlers } = this.#prepare(services, conversationId, job)
    let spawned: Awaited<
      ReturnType<SmithPluginServices["terminals"]["spawnJob"]>
    >
    try {
      spawned = await services.terminals.spawnJob(
        job.id,
        job.command,
        job.cwd,
        handlers,
        {
          agentId: agentIdOf(conversationId),
          ...((await jobScopesAvailable())
            ? {
                scope: scopeLimits({
                  jobMemoryHigh: configText(services, "jobMemoryHigh"),
                  jobMemoryMax: configText(services, "jobMemoryMax"),
                }),
              }
            : {}),
        }
      )
    } catch (error) {
      this.#live.delete(job.id)
      this.#exits.delete(job.id)
      throw error
    }
    this.#watch(services, live, spawned.device)
    return spawned
  }

  #prepare(
    services: SmithPluginServices,
    conversationId: ConversationId,
    job: Job
  ) {
    let resolveExit!: (exit: { exitCode: number; signal?: number }) => void
    this.#exits.set(
      job.id,
      new Promise((resolve) => {
        resolveExit = resolve
      })
    )
    const live: LiveJob = {
      job,
      conversationId,
      waiters: new Set(),
      partial: "",
      episode: 0,
      outputListeners: new Set(),
      devServer: new DevServerScanner((url) => {
        void services.preview
          .announce(
            conversationId,
            job.cwd,
            url,
            { kind: "job", name: job.name },
            BACKGROUND_CONTEXT
          )
          .then(async (listening) => {
            if (!listening || job.devServer) return
            job.devServer = url
            await editRunningJob(
              services.documents,
              conversationId,
              job.id,
              (draft) => {
                draft.devServer ??= url
              },
              BACKGROUND_CONTEXT
            )
          })
          .catch(() => undefined)
      }),
    }
    this.#live.set(job.id, live)
    const handlers: JobHandlers = {
      label: job.name,
      onOutput: (data) => {
        live.watcher?.output(data)
        this.#matchOutput(live, data)
        live.devServer.output(data)
        for (const listener of live.outputListeners) listener()
      },
      onInput: (data) => {
        live.watcher?.input(data)
        if (/[\r\n]/.test(data) && live.focused) {
          live.focused = false
          void editRunningJob(
            services.documents,
            conversationId,
            job.id,
            (draft) => {
              delete draft.focus
            },
            BACKGROUND_CONTEXT
          ).catch(() => undefined)
        }
      },
      onExit: (exit) => {
        live.watcher?.stop()
        this.#live.delete(job.id)
        services.terminals.releaseJobOutput(job.id, (maxBytes) =>
          readLogTailRaw(jobLogParts(this.#dataDir, job.id), maxBytes)
        )
        let reported = false
        if (!exit.lost)
          for (const waiter of live.waiters)
            if (waiter({ type: "exit", ...exit })) reported = true
        resolveExit(exit)
        void this.#finished(services, conversationId, job, exit, reported)
      },
    }
    return { live, handlers }
  }

  #watch(
    services: SmithPluginServices,
    live: LiveJob,
    device: string | undefined
  ) {
    const { job, conversationId } = live
    if (device) live.device = device
    const options = job.shell ? { promptLines: false } : {}
    live.watcher = new InputWaitWatcher(
      device,
      {
        waiting: (prompt, secret) =>
          void this.#waiting(services, live, prompt, secret),
        resumed: () => {
          void editRunningJob(
            services.documents,
            conversationId,
            job.id,
            (draft) => {
              delete draft.waiting
            },
            BACKGROUND_CONTEXT
          ).catch(() => undefined)
        },
        ignored: (prompt, secret) => {
          if (!job.notifyOnExit) return
          void steerAgent(
            services,
            conversationId,
            [
              `[Job input not taken] The user pressed Enter in ${job.name} (job ${job.id}), but the job shows no new output after a few seconds and still waits for input${secret ? " (echo is off: a password or secret)" : ""}.`,
              `Last line: ${clip(prompt, 300) || "(empty)"}`,
            ].join("\n"),
            `job:${job.id}:ignored:${Date.now()}`
          ).catch(() => undefined)
        },
      },
      options
    )
  }

  async #waiting(
    services: SmithPluginServices,
    live: LiveJob,
    prompt: string,
    secret: boolean
  ) {
    const { job, conversationId } = live
    live.episode += 1
    const episode = live.episode
    let reported = false
    for (const waiter of live.waiters)
      if (waiter({ type: "waiting", prompt, secret })) reported = true
    if (reported) live.reported = episode
    try {
      await editRunningJob(
        services.documents,
        conversationId,
        job.id,
        (draft) => {
          draft.waiting = { since: Date.now(), prompt, secret }
        },
        BACKGROUND_CONTEXT
      )
      if (reported || !job.notifyOnExit) return
      await new Promise((resolve) =>
        setTimeout(resolve, WAITING_MESSAGE_DELAY_MS).unref()
      )
      if (
        live.reported === episode ||
        live.episode !== episode ||
        this.#live.get(job.id) !== live ||
        !live.watcher?.waiting
      )
        return
      live.reported = episode
      await steerAgent(
        services,
        conversationId,
        [
          `[Job waits for input] ${job.name} (job ${job.id}) waits for input${secret ? " with echo off: a password or secret, so only the user can type it" : ""}.`,
          `Last line: ${clip(prompt, 300) || "(empty)"}`,
          secret
            ? "Use the terminal tool: focus to bring the user to it, then wait for the result. Or stop it with the stop action."
            : "Read it with the terminal tool (read). Answer with send_text or send_keys, or use focus when the answer is the user's.",
        ].join("\n"),
        `job:${job.id}:waiting:${live.episode}`
      )
    } catch (error) {
      console.warn(`[smith] could not record that job ${job.id} waits:`, error)
    }
  }

  #matchOutput(live: LiveJob, data: string) {
    if (live.waiters.size === 0) {
      live.partial = ""
      return
    }
    const parts = (live.partial + data).split("\n")
    live.partial = (parts.pop() ?? "").slice(-4096)
    const lines = parts.map((line) => plainLine(line))
    const open = plainLine(live.partial)
    if (open.trim()) lines.push(open)
    for (const line of lines)
      for (const waiter of live.waiters) waiter({ type: "line", line })
  }

  async waitFor(
    jobId: string,
    options: {
      match?: (line: string) => boolean
      timeoutMs: number
      signal?: AbortSignal
      newOnly?: boolean
      claim?: boolean
    }
  ): Promise<WaitResult> {
    const live = this.#live.get(jobId)
    const claim = options.claim ?? true
    let resolveResult!: (result: WaitResult) => void
    const result = new Promise<WaitResult>((resolve) => {
      resolveResult = resolve
    })
    let done = false
    const finish = (value: WaitResult) => {
      if (done) return false
      done = true
      resolveResult(value)
      return true
    }
    const waiter: Waiter = (event) => {
      if (event.type === "line") {
        if (options.match?.(event.line))
          finish({ type: "match", line: event.line })
        return false
      }
      if (event.type === "waiting")
        return (
          finish({
            type: "waiting",
            prompt: event.prompt,
            secret: event.secret,
          }) && claim
        )
      return (
        finish({
          type: "exit",
          exitCode: event.exitCode,
          ...(event.signal ? { signal: event.signal } : {}),
        }) && claim
      )
    }
    live?.waiters.add(waiter)
    try {
      if (options.match && !options.newOnly) {
        let found: { line: string; number: number } | undefined
        await scanLogLines(
          jobLogParts(this.#dataDir, jobId),
          (line, number) => {
            if (!options.match!(line)) return
            found = { line, number }
            return false
          }
        )
        if (found) finish({ type: "match", ...found, earlier: true })
      }
      if (!live) return done ? await result : { type: "ended" }
      const waiting = live.watcher?.waiting
      const known = claim
        ? live.reported === live.episode && (options.match || live.focused)
        : Boolean(options.match)
      if (waiting && !known) {
        if (claim) live.reported = live.episode
        finish({ type: "waiting", ...waiting })
      }
      const timer = setTimeout(
        () => finish({ type: "timeout" }),
        options.timeoutMs
      )
      timer.unref()
      const onAbort = () => finish({ type: "aborted" })
      options.signal?.addEventListener("abort", onAbort, { once: true })
      try {
        const value = await result
        if (value.type !== "match" || !this.#live.has(jobId)) return value
        const exit = await new Promise<WaitResult | undefined>((resolve) => {
          const settle = setTimeout(() => {
            live.waiters.delete(onExit)
            resolve(undefined)
          }, EXIT_SETTLE_MS)
          const onExit: Waiter = (event) => {
            if (event.type !== "exit") return false
            clearTimeout(settle)
            live.waiters.delete(onExit)
            resolve(event)
            return claim
          }
          live.waiters.add(onExit)
        })
        return exit?.type === "exit"
          ? { ...value, exit: { exitCode: exit.exitCode } }
          : value
      } finally {
        clearTimeout(timer)
        options.signal?.removeEventListener("abort", onAbort)
      }
    } finally {
      live?.waiters.delete(waiter)
    }
  }

  settle(jobId: string, claim = true, quietMs = 300, maxMs = 3000) {
    const live = this.#live.get(jobId)
    if (!live) return Promise.resolve()
    return new Promise<void>((resolve) => {
      let quiet: NodeJS.Timeout
      const done = () => {
        clearTimeout(quiet)
        clearTimeout(limit)
        live.outputListeners.delete(onOutput)
        live.waiters.delete(onExit)
        resolve()
      }
      const onExit: Waiter = (event) => {
        if (event.type !== "exit") return false
        done()
        return claim
      }
      live.waiters.add(onExit)
      quiet = setTimeout(done, quietMs * 2)
      const limit = setTimeout(done, maxMs)
      const onOutput = () => {
        clearTimeout(quiet)
        quiet = setTimeout(done, quietMs)
      }
      live.outputListeners.add(onOutput)
    })
  }

  device(jobId: string) {
    return this.#live.get(jobId)?.device
  }

  liveJobs() {
    return [...this.#live.values()].map((live) => ({
      id: live.job.id,
      name: live.job.name,
      command: live.job.command,
      startedAt: live.job.startedAt,
      agentId: agentIdOf(live.conversationId),
    }))
  }

  async job(conversationId: ConversationId, jobId: string, context: Context) {
    const services = await this.#services.ready(context)
    const jobs = await services.documents.read(JobsDoc, conversationId, context)
    return jobs?.items[jobId]
  }

  async stopJob(
    conversationId: ConversationId,
    jobId: string,
    context: Context
  ) {
    const services = await this.#services.ready(context)
    const jobs = await services.documents.read(JobsDoc, conversationId, context)
    const job = jobs?.items[jobId]
    if (!job) return { ok: false as const, error: `No job with id ${jobId}` }
    if (job.status !== "running")
      return { ok: false as const, error: `Job ${jobId} is ${job.status}` }
    if (!this.stop(jobId)) {
      await changeJob(
        services.documents,
        conversationId,
        jobId,
        { status: "lost", endedAt: Date.now() },
        context
      )
    }
    return { ok: true as const }
  }

  live(jobId: string) {
    const live = this.#live.get(jobId)
    return live
      ? { job: live.job, conversationId: live.conversationId }
      : undefined
  }

  running(jobId: string) {
    return this.#live.has(jobId)
  }

  release(jobId: string) {
    const live = this.#live.get(jobId)
    if (!live) return
    live.focused = false
    live.job.notifyOnExit = true
  }

  markFocused(jobId: string) {
    const live = this.#live.get(jobId)
    if (live) live.focused = true
  }

  async waitForExit(jobId: string, ms: number, signal?: AbortSignal) {
    const exit = this.#exits.get(jobId)
    if (!exit) return undefined
    const live = this.#live.get(jobId)
    const claim: Waiter = (event) => event.type === "exit"
    live?.waiters.add(claim)
    let timer: NodeJS.Timeout | undefined
    let onAbort: (() => void) | undefined
    try {
      return await Promise.race([
        exit,
        new Promise<undefined>((resolve) => {
          timer = setTimeout(() => resolve(undefined), ms)
          timer.unref()
          onAbort = () => resolve(undefined)
          signal?.addEventListener("abort", onAbort, { once: true })
        }),
      ])
    } finally {
      live?.waiters.delete(claim)
      clearTimeout(timer)
      if (onAbort) signal?.removeEventListener("abort", onAbort)
    }
  }

  async #finished(
    services: SmithPluginServices,
    conversationId: ConversationId,
    job: Job,
    exit: PtyEnd,
    reported = false,
    whileDown = false
  ) {
    this.#exits.delete(job.id)
    if (this.#services.stopping) return
    if (exit.lost) {
      await this.#lost(
        services,
        conversationId,
        job.id,
        job,
        "the pty-host stopped"
      )
      return
    }
    const stopped = this.#stopping.has(job.id)
    this.#stopping.delete(job.id)
    try {
      await changeJob(
        services.documents,
        conversationId,
        job.id,
        {
          status: stopped ? "stopped" : "exited",
          exitCode: exit.exitCode,
          ...(exit.signal ? { signal: exit.signal } : {}),
          endedAt: Date.now(),
        },
        BACKGROUND_CONTEXT,
        this.#dataDir
      )
      services.terminals.forgetJob(job.id)
      if (job.notifyOnExit && !stopped && !reported) {
        const output = await readJobLog(this.#dataDir, job.id, 40)
        await steerAgent(
          services,
          conversationId,
          [
            `[Job ${exit.exitCode === 0 ? "finished" : "failed"}] ${job.name} exited with code ${exit.exitCode} after ${formatDuration(Date.now() - job.startedAt)}${whileDown ? ", while the Smith server restarted" : ""}.`,
            `(job ${job.id}: ${job.command})`,
            "Last output:",
            clip(output, 4000) || "(no output)",
          ].join("\n"),
          `job:${job.id}:exit`
        )
      }
    } catch (error) {
      console.warn(`[smith] could not record the end of job ${job.id}:`, error)
    }
  }

  readonly #stopping = new Set<string>()

  log(jobId: string, lines?: number) {
    return readJobLog(this.#dataDir, jobId, lines)
  }

  stop(jobId: string) {
    this.#stopping.add(jobId)
    const stopped = this.#services.terminals.stopJob(jobId)
    if (!stopped) this.#stopping.delete(jobId)
    return stopped
  }

  async recover() {
    const services = await this.#services.ready(BACKGROUND_CONTEXT)
    const index = await services.documents.readSession(
      JobIndexDoc,
      BACKGROUND_CONTEXT
    )
    await deleteOldJobLogs(
      this.#dataDir,
      new Set(Object.keys(index?.running ?? {}))
    ).catch((error: unknown) =>
      console.warn("[smith] could not delete old job logs:", error)
    )
    for (const [jobId, conversationNumber] of Object.entries(
      index?.running ?? {}
    )) {
      if (this.#live.has(jobId)) continue
      const conversationId = conversationNumber as unknown as ConversationId
      const jobs = await services.documents.read(
        JobsDoc,
        conversationId,
        BACKGROUND_CONTEXT
      )
      const job = jobs?.items[jobId]
      if (job) {
        const { live, handlers } = this.#prepare(services, conversationId, job)
        const adopted = services.terminals.adoptJob(jobId, handlers)
        if (adopted && !adopted.exited) {
          this.#watch(services, live, adopted.device)
          if (job.focus?.inline) {
            job.notifyOnExit = true
            await editRunningJob(
              services.documents,
              conversationId,
              jobId,
              (draft) => {
                delete draft.focus
                draft.notifyOnExit = true
              },
              BACKGROUND_CONTEXT
            ).catch(() => undefined)
          }
          continue
        }
        this.#live.delete(jobId)
        this.#exits.delete(jobId)
        if (adopted?.exited) {
          services.terminals.releaseJobOutput(jobId, (maxBytes) =>
            readLogTailRaw(jobLogParts(this.#dataDir, jobId), maxBytes)
          )
          await this.#finished(
            services,
            conversationId,
            job,
            adopted.exited,
            false,
            true
          )
          continue
        }
      }
      await this.#lost(
        services,
        conversationId,
        jobId,
        job,
        "the Smith server restarted"
      )
    }
    const dropped = services.terminals.dropUnadoptedJobs()
    if (dropped)
      console.log(`[smith] stopped ${dropped} job(s) without a record`)
  }

  async #lost(
    services: SmithPluginServices,
    conversationId: ConversationId,
    jobId: string,
    job: Job | undefined,
    reason: string
  ) {
    await changeJob(
      services.documents,
      conversationId,
      jobId,
      { status: "lost", endedAt: Date.now() },
      BACKGROUND_CONTEXT,
      this.#dataDir
    ).catch((error: unknown) =>
      console.warn(`[smith] could not record that job ${jobId} is lost:`, error)
    )
    services.terminals.forgetJob(jobId)
    void stopScope(jobId)
    if (job?.notifyOnExit) {
      await steerAgent(
        services,
        conversationId,
        [
          `[Job lost] ${job.name} stopped because ${reason}. Read its output with terminal output (id ${jobId}).`,
          `(job ${jobId}: ${job.command})`,
        ].join("\n"),
        `job:${jobId}:lost`
      ).catch(() => undefined)
    }
  }
}

export type JobsPluginService = Pick<JobRunner, "liveJobs" | "job">

export const jobsStateProvider = {
  kinds: ["smith.jobs"],
  async read(
    reader: DocumentReader,
    conversationId: ConversationId,
    context: Context
  ) {
    const state = await reader.snapshot(JobsDoc, conversationId, context)
    const items = Object.values(state?.items ?? {}).sort(
      (left, right) => right.startedAt - left.startedAt
    )
    return items.length > 0 ? json(items.slice(0, 20)) : undefined
  },
}

export type JobsExtension = ReturnType<typeof createJobsExtension>

export function createJobsExtension(smith: SmithPluginServices) {
  const dataDir = smith.dataDir
  const runner = new JobRunner(smith)
  smith.onReady(() => runner.recover())

  const jobFor = async (
    api: {
      snapshot: DocumentReader["snapshot"]
      conversationId: ConversationId
    },
    id: string,
    context: Context
  ) => {
    const jobs = await api.snapshot(JobsDoc, api.conversationId, context)
    return jobs?.items[id.trim()]
  }

  const findJob = async (
    api: {
      snapshot: DocumentReader["snapshot"]
      conversationId: ConversationId
    },
    id: string,
    context: Context
  ): Promise<FoundJob | undefined> => {
    const jobId = id.trim()
    const caller = agentIdOf(api.conversationId)
    const own = await jobFor(api, jobId, context)
    if (own)
      return {
        job: own,
        conversationId: api.conversationId,
        owner: caller,
        access: "own",
      }
    const services = await smith.ready(context)
    if (!services.agents.has(caller)) return undefined
    const candidates = new Set<ConversationId>()
    const live = runner.live(jobId)
    if (live) candidates.add(live.conversationId)
    else {
      const project = projectOf(services, caller)
      const ids = [
        ...services.agents.list({ project }).map((agent) => agent.id),
        ...services.agents
          .archivedAgents()
          .map((agent) => agent.id)
          .filter((agentId) => projectOf(services, agentId) === project),
        ...services.agents.subagents(caller),
      ]
      for (const agentId of ids)
        if (agentId !== caller) candidates.add(conversationOf(agentId))
    }
    for (const conversationId of candidates) {
      const jobs = await api.snapshot(JobsDoc, conversationId, context)
      const job = jobs?.items[jobId]
      if (!job) continue
      const owner = agentIdOf(conversationId)
      const access = jobAccess(services, caller, owner)
      return access ? { job, conversationId, owner, access } : undefined
    }
    return undefined
  }

  const viewOnly = (services: SmithPluginServices, found: FoundJob) =>
    errorResult(
      `${found.job.name} (${found.job.id}) belongs to ${agentLabel(services, found.owner)}. You can list, read, and wait on it, and read its output. Only that agent and the agents above it can stop it, type into it, or close it.`
    )

  const tellOwner = async (
    services: SmithPluginServices,
    found: FoundJob,
    caller: string,
    what: string
  ) => {
    if (found.access === "own") return
    const owner = services.agents.current(found.owner) ?? found.owner
    if (!services.agents.has(owner) || !services.agents.isBusy(owner)) return
    await steerAgent(
      services,
      found.conversationId,
      `[Job changed] ${agentLabel(services, caller)} ${what} ${found.job.name} (job ${found.job.id}).`,
      `job:${found.job.id}:changed:${Date.now()}`
    ).catch(() => undefined)
  }

  const otherJobs = async (
    services: SmithPluginServices,
    api: { conversationId: ConversationId },
    context: Context,
    reader?: Pick<DocumentReader, "snapshot">
  ) => {
    const caller = agentIdOf(api.conversationId)
    if (!services.agents.has(caller)) return []
    const found: FoundJob[] = []
    for (const item of runner.liveJobs()) {
      const live = runner.live(item.id)
      if (!live || live.conversationId === api.conversationId) continue
      const access = jobAccess(services, caller, item.agentId)
      if (!access || access === "own") continue
      const job = reader
        ? (await reader.snapshot(JobsDoc, live.conversationId, context))?.items[
            item.id
          ]
        : live.job
      if (job)
        found.push({
          job,
          conversationId: live.conversationId,
          owner: item.agentId,
          access,
        })
    }
    return found.sort((left, right) => left.job.startedAt - right.job.startedAt)
  }

  const describeOwner = (services: SmithPluginServices, found: FoundJob) =>
    `started by ${agentLabel(services, found.owner)}${found.access === "control" ? "; you control it" : "; read only for you"}`

  const subagentRefusal = (
    services: SmithPluginServices,
    conversationId: ConversationId
  ) => {
    const id = agentIdOf(conversationId)
    if (!services.agents.has(id)) return undefined
    const meta = services.agents.meta(id)
    if (!meta.parent || meta.limits?.add?.includes("ask_user")) return undefined
    return 'A subagent cannot call the user. Ask your parent agent: end your turn with a message that starts with "Question:".'
  }

  const startJob = async (
    api: ToolExecutionApi,
    context: Context,
    input: {
      command: string
      cwd?: string | undefined
      name?: string | undefined
      notifyOnExit: boolean
      waitOnExit?: boolean
      waitMs: number
      interactive?: { prompt: string } | undefined
      shell?: boolean
    }
  ) => {
    const services = await smith.ready(context)
    const startedBefore = await api.memo<string>("job", context)
    if (startedBefore) {
      const jobs = await api.snapshot(JobsDoc, api.conversationId, context)
      const earlier = jobs?.items[startedBefore]
      const output = await readJobLog(dataDir, startedBefore, 30)
      return {
        error: [
          earlier
            ? `Job ${startedBefore} (${earlier.name}) ${earlier.status === "exited" ? `exited with code ${earlier.exitCode}` : earlier.status === "running" ? "still runs" : `is ${earlier.status}`}. The call stopped when the Smith server restarted; it does not start the command again.`
            : `Job ${startedBefore} is gone. The call stopped when the Smith server restarted.`,
          output ? `Last output:\n${clip(output, 3000)}` : "",
        ]
          .filter(Boolean)
          .join("\n"),
      }
    }
    if (services.retiring)
      return {
        error:
          "Background jobs is disabled for the next start. Turn it back on in Settings before starting another job.",
      }
    if (input.interactive) {
      const refusal = subagentRefusal(services, api.conversationId)
      if (refusal) return { error: refusal }
    }
    const jobs = await api.snapshot(JobsDoc, api.conversationId, context)
    const running = Object.values(jobs?.items ?? {}).filter(
      (job) => job.status === "running"
    )
    if (running.length >= MAX_RUNNING_PER_AGENT)
      return {
        error: `This agent already runs ${running.length} jobs. Stop one first.`,
      }
    const cwd = input.cwd?.trim() || (await cwdOf(api, context))
    const refusal = await services.agents.commandRefusal(
      api.conversationId,
      input.command,
      cwd
    )
    if (refusal)
      return {
        error: `${refusal}. Ask your parent agent: end your turn with a message that starts with "Question:".`,
      }
    const id = `j${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
    const job: Job = {
      id,
      name: (input.name ?? input.command).trim().slice(0, 80),
      command: input.command,
      cwd,
      status: "running",
      startedAt: Date.now(),
      notifyOnExit: input.notifyOnExit,
      ...(input.notifyOnExit && input.waitOnExit ? { waitOnExit: true } : {}),
      callId: api.callId,
      ...(input.shell ? { shell: true } : {}),
      ...(input.interactive
        ? {
            focus: {
              prompt: input.interactive.prompt,
              at: Date.now(),
              inline: true,
            },
          }
        : {}),
    }
    await api.commit(async (tx) => {
      const draft = (await tx.doc(
        JobsDoc,
        api.conversationId
      )) as unknown as JobsState
      draft.items[id] = json(job)
      const index = await tx.doc(JobIndexDoc)
      index.running[id] = Number(api.conversationId)
    }, context)
    await api.memo("job", id, context)
    let pid: number
    try {
      pid = (await runner.start(services, api.conversationId, job)).pid
    } catch (error) {
      await changeJob(
        services.documents,
        api.conversationId,
        id,
        { status: "failed", endedAt: Date.now() },
        context,
        dataDir
      )
      return { error: error instanceof Error ? error.message : String(error) }
    }
    if (input.interactive) runner.markFocused(id)
    const exit = await runner.waitForExit(
      id,
      input.interactive ? 2_147_483_647 : input.waitMs,
      context.abortSignal
    )
    if (input.interactive && !exit && runner.running(id)) {
      await editRunningJob(
        services.documents,
        api.conversationId,
        id,
        (draft) => {
          delete draft.focus
          draft.notifyOnExit = true
        },
        BACKGROUND_CONTEXT
      ).catch(() => undefined)
      runner.release(id)
    }
    const output = await readJobLog(dataDir, id, input.interactive ? 40 : 30)
    const header = input.interactive
      ? exit
        ? `Job ${id} (${job.name}) exited with code ${exit.exitCode}.`
        : `The wait for job ${id} stopped. The job still runs.`
      : exit
        ? `Job ${id} exited at once with code ${exit.exitCode}.`
        : `Job ${id} is running (pid ${pid}).`
    return {
      id,
      job,
      pid,
      text: [
        header,
        output ? `Output${exit ? "" : " so far"}:\n${clip(output, 3000)}` : "",
      ]
        .filter(Boolean)
        .join("\n"),
    }
  }

  const startTool = defineTool({
    name: "job_start",
    executionMode: "sequential",
    description: [
      "Start a long command in the background and return at once: dev servers, watchers, long builds and tests. The user sees it live in the Terminal tab. Use the terminal tool to read, wait on, type into, or stop it.",
      "notify_on_exit (default true): when it ends, you get a message with the exit code and the last output. wait_on_exit: set it when you continue after the job ends (a build, tests); until then you show as waiting. Not for a server or a watcher.",
      "To wait for the job to end, end your turn, also when you have nothing else to do: the exit message starts a new turn. Use terminal wait only for output that comes soon (e.g. 'ready').",
      "interactive: the command shows as a live terminal in the chat, where the user types (a login, a password, the user's choice); the call returns when it exits.",
      "Do not send the output to a file (`> log 2>&1`): the user then sees an empty terminal, and the job keeps the output already. To keep a file too, use `2>&1 | tee log`.",
    ].join(" "),
    parameters: Type.Object({
      command: Type.String(),
      cwd: Type.Optional(Type.String()),
      name: Type.Optional(Type.String({ description: "Short label" })),
      notify_on_exit: Type.Optional(Type.Boolean()),
      wait_on_exit: Type.Optional(Type.Boolean()),
      wait_ms: Type.Optional(
        Type.Number({
          description:
            "Wait for early output or failure (default 2000, max 30000)",
        })
      ),
      interactive: Type.Optional(Type.Boolean()),
      prompt: Type.Optional(
        Type.String({
          description:
            'interactive: one short line for the user, e.g. "Log in to asahi"',
        })
      ),
    }),
    async execute(args, api, context) {
      const started = await startJob(api, context, {
        command: args.command,
        cwd: args.cwd,
        name: args.name,
        notifyOnExit: args.interactive
          ? false
          : Boolean(args.wait_on_exit) || (args.notify_on_exit ?? true),
        waitOnExit: !args.interactive && Boolean(args.wait_on_exit),
        waitMs: Math.min(30_000, Math.max(0, args.wait_ms ?? 2000)),
        ...(args.interactive
          ? {
              interactive: {
                prompt:
                  args.prompt?.trim().slice(0, 200) || "Type in this terminal",
              },
            }
          : {}),
      })
      if ("error" in started) return errorResult(started.error ?? "")
      return textResult(started.text, {
        details: {
          id: started.id,
          pid: started.pid,
          command: started.job.command,
          ...(args.interactive ? { interactive: true } : {}),
        },
      })
    },
  })

  const jobStatus = async (
    args: { id?: string | undefined },
    api: ToolExecutionApi,
    context: Context,
    shells: string[]
  ) => {
    {
      const services = await smith.ready(context)
      const usage = new Map(
        (
          await jobResources({
            terminals: services.terminals,
            jobs: () => runner.liveJobs(),
          }).catch(() => ({ jobs: [] }))
        ).jobs.map((item) => [item.id, item])
      )
      const describe = (job: Job) => {
        const item = usage.get(job.id)
        return item?.memory !== undefined
          ? `${describeJob(job)}\n  memory ${formatBytes(item.memory)} in ${item.processes} process(es)${item.scoped ? " (its own scope)" : ""}`
          : describeJob(job)
      }
      if (args.id) {
        const found = await findJob(api, args.id, context)
        if (!found) return errorResult(`No job with id ${args.id}`)
        const { job } = found
        const output = await readJobLog(dataDir, job.id, 20)
        const owner =
          found.access === "own" ? "" : `\n  ${describeOwner(services, found)}`
        return textResult(
          `${describe(job)}${owner}${output ? `\nLast output:\n${clip(output, 3000)}` : ""}`,
          {
            details: jobCallDetails(found, agentIdOf(api.conversationId)),
          }
        )
      }
      const jobs = await api.snapshot(JobsDoc, api.conversationId, context)
      const items = Object.values(jobs?.items ?? {})
        .sort((left, right) => right.startedAt - left.startedAt)
        .slice(0, 15)
      const others = (await otherJobs(services, api, context, api)).map(
        (found) => `${describe(found.job)}\n  ${describeOwner(services, found)}`
      )
      const lines = [
        ...items.map(describe),
        ...shells,
        ...(others.length > 0
          ? ["Running jobs of other agents in this project:", ...others]
          : []),
      ]
      return textResult(lines.length > 0 ? lines.join("\n") : "No terminals.")
    }
  }

  const jobOutput = async (
    args: {
      id: string
      tail?: number | undefined
      from_line?: number | undefined
      grep?: string | undefined
    },
    api: ToolExecutionApi,
    context: Context
  ) => {
    {
      const found = await findJob(api, args.id, context)
      if (!found) return errorResult(`No job with id ${args.id}`)
      const { job } = found
      const parts = jobLogParts(dataDir, job.id)
      let selected: string[]
      let note: string
      if (args.grep) {
        let pattern: RegExp
        try {
          pattern = new RegExp(args.grep, "i")
        } catch {
          return errorResult(`Invalid grep pattern: ${args.grep}`)
        }
        const matches: string[] = []
        let count = 0
        await scanLogLines(parts, (line, number) => {
          if (!pattern.test(line)) return
          count += 1
          matches.push(`${number}: ${line}`)
          if (matches.length > 200) matches.shift()
        })
        selected = matches
        note =
          count > matches.length
            ? `${count} matching lines, the last ${matches.length} shown`
            : `${count} matching line(s)`
      } else if (args.from_line !== undefined) {
        const start = Math.max(1, Math.floor(args.from_line))
        selected = []
        const total = await scanLogLines(parts, (line, number) => {
          if (number >= start && selected.length < 400) selected.push(line)
        })
        note = `lines ${start}-${start + selected.length - 1} of ${total}`
      } else {
        const count = Math.min(MAX_TAIL_LINES, Math.max(1, args.tail ?? 80))
        selected = await readLogTailLines(parts, count)
        note = `last ${selected.length} lines`
      }
      return textResult(
        `${describeJob(job)}\n(${note})\n${clip(selected.join("\n"), 30_000)}`,
        {
          details: jobCallDetails(found, agentIdOf(api.conversationId)),
        }
      )
    }
  }

  const waitJob = async (
    api: ToolExecutionApi,
    found: FoundJob,
    args: {
      pattern?: string | undefined
      regex?: boolean | undefined
      new_only?: boolean | undefined
      timeout_ms?: number | undefined
    },
    context: Context,
    claim: boolean
  ) => {
    const { job } = found
    let match: ((line: string) => boolean) | undefined
    if (args.pattern) {
      const pattern = args.pattern
      if (args.regex) {
        let expression: RegExp
        try {
          expression = new RegExp(pattern, "i")
        } catch {
          return errorResult(`Invalid pattern: ${pattern}`)
        }
        match = (line) => expression.test(line)
      } else match = (line) => line.includes(pattern)
    }
    const timeoutMs = Math.min(
      MAX_WAIT_MS,
      Math.max(0, args.timeout_ms ?? 60_000)
    )
    const details = {
      ...jobCallDetails(found, agentIdOf(api.conversationId)),
      ...(args.pattern ? { pattern: args.pattern } : {}),
      timeoutMs,
      waitStartedAt: Date.now(),
    }
    await api.details(details, context)
    const result = await runner.waitFor(job.id, {
      ...(match ? { match } : {}),
      timeoutMs,
      ...(context.abortSignal ? { signal: context.abortSignal } : {}),
      ...(args.new_only ? { newOnly: true } : {}),
      claim,
    })
    const output = await readJobLog(dataDir, job.id, 15)
    return textResult(
      [
        describeWait(job, result),
        output ? `Last output:\n${clip(output, 3000)}` : "",
      ]
        .filter(Boolean)
        .join("\n"),
      { details: { ...details, result: result.type } }
    )
  }

  const focusJob = async (
    api: ToolExecutionApi,
    job: Job,
    prompt: string,
    context: Context
  ) => {
    const services = await smith.ready(context)
    const refusal = subagentRefusal(services, api.conversationId)
    if (refusal) return { error: refusal }
    if (job.status !== "running" || !runner.running(job.id))
      return { error: `Job ${job.id} does not run (${job.status}).` }
    const text = prompt.trim().slice(0, 200) || "Type in the terminal"
    await editRunningJob(
      services.documents,
      api.conversationId,
      job.id,
      (draft) => {
        draft.focus = { prompt: text, at: Date.now() }
      },
      context
    )
    runner.markFocused(job.id)
    return {
      text: `Asked the user to type in the terminal of ${job.name}: "${text}". Smith shows the tab when the user opens this agent, and sends a notification. Use the wait action to see the result.`,
    }
  }

  const secretRefusal = async (job: Job) => {
    const mode = await readTerminalMode(runner.device(job.id))
    if ((mode && !mode.echo && mode.icanon) || job.waiting?.secret)
      return "The terminal hides what is typed (echo is off): it asks for a password or secret. Only the user may type it: use the focus action."
    return undefined
  }

  const describeScreen = (
    label: string,
    view: Awaited<ReturnType<SmithPluginServices["terminals"]["readText"]>>
  ) => {
    const lines = view.lines.join("\n")
    const notes = [
      view.exited ? `exited with code ${view.exited.exitCode}` : "",
      "alternate" in view && view.alternate ? "full-screen program" : "",
      "cursor" in view && view.cursor
        ? `cursor at row ${view.cursor.row + 1}, column ${view.cursor.col + 1}`
        : "",
    ].filter(Boolean)
    return `${label}${notes.length ? ` (${notes.join(", ")})` : ""}:\n${clip(lines, 20_000) || "(empty)"}`
  }

  const terminalTool = defineTool({
    name: "terminal",
    executionMode: "sequential",
    description: [
      "Use terminals: your jobs (from job_start or open), the running jobs of other agents in this project, and the user's terminal tabs of this agent. The jobs of other agents and the user's tabs are read only (list, output, read, wait); you can also stop, type into, and close the jobs of your subagents and of archived agents that no agent above controls.",
      "Actions: list (with id: one job and its last output); output (the log: last `tail` lines (default 80), from `from_line`, or lines that match `grep`); stop (SIGTERM, then SIGKILL); open (a shell or `command` in a new terminal job); read (source visible: the screen now; recent: last `lines` with scrollback); wait (until a line matches `pattern`, the job waits for input, or it exits; at most 5 minutes; to wait for the exit of a job, end your turn instead); send_text (`text`; `enter` presses Enter); send_keys (`keys`); focus (bring the user to the terminal with `prompt`, only for a password, a login, or the user's choice); close (remove a finished job and its log).",
      "send_text and send_keys refuse when the terminal hides input: a secret is for the user.",
    ].join(" "),
    parameters: Type.Object({
      action: StringEnum([
        "list",
        "output",
        "stop",
        "open",
        "read",
        "wait",
        "send_text",
        "send_keys",
        "focus",
        "close",
      ]),
      id: Type.Optional(
        Type.String({ description: "Job ID, or user terminal ID (u-…)" })
      ),
      label: Type.Optional(Type.String({ description: "open: short name" })),
      command: Type.Optional(
        Type.String({ description: "open: the command (default: a shell)" })
      ),
      cwd: Type.Optional(Type.String()),
      source: Type.Optional(StringEnum(["visible", "recent"])),
      lines: Type.Optional(
        Type.Number({ description: "read recent: lines (default 60)" })
      ),
      tail: Type.Optional(Type.Number()),
      from_line: Type.Optional(Type.Number()),
      grep: Type.Optional(Type.String()),
      pattern: Type.Optional(Type.String()),
      regex: Type.Optional(Type.Boolean()),
      new_only: Type.Optional(Type.Boolean()),
      timeout_ms: Type.Optional(
        Type.Number({ description: "wait: default 60000, max 300000" })
      ),
      text: Type.Optional(Type.String()),
      enter: Type.Optional(Type.Boolean()),
      keys: Type.Optional(
        Type.Array(Type.String(), { description: KEY_NAMES })
      ),
      prompt: Type.Optional(
        Type.String({
          description: "focus: one short line for the user",
        })
      ),
      focus: Type.Optional(
        Type.Boolean({
          description: "open: bring the user to it at once",
        })
      ),
    }),
    async execute(args, api, context) {
      const services = await smith.ready(context)
      const agentId = agentIdOf(api.conversationId)
      const shells = () => services.terminals.agentShells(agentId)
      const userShell = (id: string) =>
        id.startsWith("u-") && id.length >= 10
          ? shells().find((shell) => shell.id.startsWith(id.slice(2)))
          : undefined

      if (args.action === "list")
        return jobStatus(
          args,
          api,
          context,
          args.id
            ? []
            : shells().map(
                (shell) =>
                  `u-${shell.id.slice(0, 8)} (the user's ${shell.shell} tab in ${shell.cwd}) ${shell.exited ? `exited with code ${shell.exited.exitCode}` : "running"}; read only`
              )
        )

      if (args.action === "open") {
        const shell = !args.command?.trim()
        const label = args.label?.trim() || (shell ? "Shell" : undefined)
        const started = await startJob(api, context, {
          command: shell
            ? `exec '${loginShell().replace(/'/g, "'\\''")}' -l`
            : args.command!,
          cwd: args.cwd,
          name: label,
          notifyOnExit: !shell,
          waitMs: 1000,
          shell,
        })
        if ("error" in started) return errorResult(started.error ?? "")
        let text = started.text
        if (args.focus) {
          const focused = await focusJob(
            api,
            started.job,
            args.prompt ?? `Use the terminal "${started.job.name}"`,
            context
          )
          text += `\n${"error" in focused ? focused.error : focused.text}`
        }
        return textResult(text, {
          details: { id: started.id, pid: started.pid },
        })
      }

      const id = args.id?.trim()
      if (!id) return errorResult("Give the terminal id (see the list action).")
      const shell = userShell(id)

      if (args.action === "output" && !shell)
        return jobOutput({ ...args, id }, api, context)
      if (args.action === "stop" && !shell) {
        const denied = await services.agents.actionDenied(
          api.conversationId,
          "terminal.stop"
        )
        if (denied) return denied
        const found = await findJob(api, id, context)
        if (!found) return errorResult(`No job with id ${id}`)
        if (found.access === "view") return viewOnly(services, found)
        const result = await runner.stopJob(
          found.conversationId,
          found.job.id,
          context
        )
        if (result.ok) await tellOwner(services, found, agentId, "stopped")
        return result.ok
          ? textResult(`Stopping job ${found.job.id}.`, {
              details: jobCallDetails(found, agentId),
            })
          : errorResult(result.error)
      }

      if (args.action === "read") {
        const source = args.source ?? "visible"
        const lines = Math.min(1000, Math.max(1, args.lines ?? 60))
        if (shell) {
          const view = await services.terminals.readText(
            shell.id,
            source,
            lines
          )
          return textResult(
            describeScreen(`The user's terminal ${id}, ${source}`, view),
            {
              details: { id, name: `Your ${shell.shell} terminal` },
            }
          )
        }
        const found = await findJob(api, id, context)
        if (!found) return errorResult(`No terminal with id ${id}`)
        const { job } = found
        const details = jobCallDetails(found, agentId)
        const terminalId = services.terminals.jobTerminalId(job.id)
        if (!terminalId) {
          const output = await readJobLog(dataDir, job.id, lines)
          return textResult(
            `${describeJob(job)}\nThe end of its log:\n${clip(output, 20_000) || "(empty)"}`,
            { details }
          )
        }
        const view = await services.terminals.readText(
          terminalId,
          source,
          lines
        )
        return textResult(
          describeScreen(`${job.name} (${job.id}), ${source}`, view),
          { details }
        )
      }

      if (shell)
        return errorResult(
          "That is the user's terminal: you can read it, but not wait on it, type in it, or close it. Open your own with the open action."
        )
      const found = await findJob(api, id, context)
      if (!found) return errorResult(`No terminal with id ${id}`)
      const { job } = found
      const details = jobCallDetails(found, agentId)

      if (args.action === "wait")
        return waitJob(api, found, args, context, found.access === "own")
      if (found.access === "view") return viewOnly(services, found)
      if (args.action === "focus") {
        if (found.access !== "own")
          return errorResult(
            `Only the agent that started ${job.name} (${job.id}) can bring in the user. Stop it, or type into it with send_text or send_keys.`
          )
        const focused = await focusJob(
          api,
          job,
          args.prompt ?? `Use the terminal "${job.name}"`,
          context
        )
        return "error" in focused
          ? errorResult(focused.error ?? "")
          : textResult(focused.text, { details })
      }
      if (args.action === "close") {
        if (job.status === "running")
          return errorResult(
            `${job.name} (${job.id}) still runs. Stop it with the stop action first.`
          )
        await services.documents.update(
          JobsDoc,
          found.conversationId,
          (state) => {
            delete (state as unknown as JobsState).items[job.id]
          },
          context
        )
        deleteJobLog(dataDir, job.id)
        return textResult(
          `Closed ${job.name} (${job.id}) and deleted its log.`,
          { details }
        )
      }

      const terminalId = services.terminals.jobTerminalId(job.id)
      if (job.status !== "running" || !terminalId || !runner.running(job.id))
        return errorResult(`${job.name} (${job.id}) does not run.`)
      let data: string
      if (args.action === "send_text") {
        if (args.text === undefined) return errorResult("Give the text.")
        data = args.text + (args.enter ? "\r" : "")
      } else {
        const keys = args.keys ?? []
        if (keys.length === 0) return errorResult("Give the keys.")
        const bytes = keys.map((key) => keyBytes(key))
        const unknown = keys.filter((_, index) => bytes[index] === undefined)
        if (unknown.length > 0)
          return errorResult(
            `Unknown keys: ${unknown.join(", ")}. Known: ${KEY_NAMES}.`
          )
        data = bytes.join("")
      }
      const secret = await secretRefusal(job)
      if (secret) return errorResult(secret)
      const settled = runner.settle(job.id, found.access === "own")
      services.terminals.writeForAgent(terminalId, data)
      await settled
      await tellOwner(services, found, agentId, "typed into")
      const view = await services.terminals.readText(terminalId, "visible", 0)
      return textResult(
        describeScreen(`Sent. ${job.name} (${job.id}) now shows`, view),
        {
          details,
        }
      )
    },
  })

  return {
    runner,
    extension: defineExtension({
      name: "jobs",
      tools: [startTool, terminalTool],
      sections: [
        section("project_jobs", async (input, context) => {
          const services = await smith.ready(context)
          if (!services.agents.has(agentIdOf(input.conversationId)))
            return undefined
          const lines = (await otherJobs(services, input, context))
            .filter((found) => !found.job.shell)
            .map(
              (found) =>
                `- ${found.job.id} (${found.job.name}) in ${found.job.cwd}: ${clip(found.job.command, 200)}; ${describeOwner(services, found)}`
            )
          return lines.length > 0
            ? [
                "Background jobs of other agents run in this project. Use them (for example a dev server) before you start the same command again. Read them with the terminal tool.",
                ...lines,
              ].join("\n")
            : "No other agent runs a background job in this project."
        }),
      ],
    }),
  }
}

export const jobsPlugin: SmithPlugin = {
  manifest: {
    id: "jobs",
    title: "Background jobs",
    version: "1.0.0",
    features: ["background-jobs"],
    configuration: [
      {
        key: "jobMemoryHigh",
        title: "Job memory soft limit",
        description:
          'MemoryHigh of the systemd scope of each background job, on Linux. Leave empty for 60% of the memory. Type "off", or a size such as 8G or 50%.',
        type: "string",
        default: "",
        pattern: "(?:|off|[0-9]+(?:\\.[0-9]+)?[KMGTkmgt]?|[0-9]{1,3}%)",
        patternMessage:
          'Enter a size such as 8G or 50%, "off", or leave empty for 60%.',
      },
      {
        key: "jobMemoryMax",
        title: "Job memory hard limit",
        description:
          'MemoryMax of the systemd scope of each background job, on Linux. Leave empty for 85% of the memory. Type "off", or a size such as 12G or 90%.',
        type: "string",
        default: "",
        pattern: "(?:|off|[0-9]+(?:\\.[0-9]+)?[KMGTkmgt]?|[0-9]{1,3}%)",
        patternMessage:
          'Enter a size such as 12G or 90%, "off", or leave empty for 85%.',
      },
    ],
  },
  contribute(contributions) {
    const { runner, extension } = createJobsExtension(contributions.services)
    contributions.extension(extension)
    contributions.state(jobsStateProvider)
    contributions.agentFeature(jobsAgentFeature)
    contributions.service("jobs", runner)
    contributions.disableRefusal(() => {
      const running = runner.liveJobs().length
      if (running === 0) return undefined
      return `Stop ${running === 1 ? "the running background job" : `the ${running} running background jobs`} before turning off Background jobs.`
    })
    contributions.dispose(() => {
      if (!contributions.services.retiring) return
      for (const job of runner.liveJobs()) runner.stop(job.id)
    })
    contributions.command("stop", {
      async run(input, _services, context) {
        const jobId =
          typeof input.body.jobId === "string" ? input.body.jobId.trim() : ""
        if (!jobId) throw new PluginCommandError("jobId is required")
        const result = await runner.stopJob(
          input.conversationId,
          jobId,
          context
        )
        if (!result.ok) throw new PluginCommandError(result.error)
        return { ok: true }
      },
    })
    contributions.command("log", {
      readOnly: true,
      async run(input) {
        const jobId =
          typeof input.body.jobId === "string" ? input.body.jobId.trim() : ""
        if (!jobId) throw new PluginCommandError("jobId is required")
        const value = input.body.tail
        const parsed =
          typeof value === "number"
            ? value
            : typeof value === "string"
              ? Number(value)
              : 500
        const lines = Math.min(
          5000,
          Math.max(1, Number.isFinite(parsed) ? parsed : 500)
        )
        try {
          const text = await runner.log(jobId, lines)
          return { ok: true, jobId, text }
        } catch {
          throw new PluginCommandError("Invalid job id")
        }
      },
    })
  },
}
