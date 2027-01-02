import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { dirname } from "node:path"

import {
  sleep,
  waitUntilSettled,
  type AgentBackend,
  type WaitResult,
} from "../control/agent-route.ts"
import type { LinearIssue, LinearService } from "./linear.ts"
import { issuePrompt } from "./linear.ts"
import { mappingFor, type LinearConfig } from "./linear-store.ts"

export type SessionState =
  | "starting"
  | "working"
  | "waiting"
  | "unmapped"
  | "done"
  | "stopped"
  | "error"

export type SessionRecord = {
  id: string
  issueId: string
  identifier: string
  machineId?: string
  agentId?: string
  state: SessionState
  request?: string
  lastQuestion?: string
  lastAnswerId?: number
  prUrls: string[]
  request_text?: string
  createdAt: number
  updatedAt: number
}

type SessionsFile = {
  sessions: Record<string, SessionRecord>
  seen: string[]
}

export type BridgeService = Pick<
  LinearService,
  "activity" | "addSessionUrls" | "issue"
>

export type BridgeOptions = {
  file: string
  service: BridgeService
  config: () => Readonly<LinearConfig>
  backendFor: (machineId: string) => AgentBackend
  agentUrl: (machineId: string, agentId: string) => string
  pollMs?: number
  retryMs?: number
  waitMs?: number
}

const MAX_SEEN = 500
const MAX_SESSIONS = 300
const PR_PATTERN = /https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+/g
const MAX_FAILURES = 60

type Payload = Record<string, unknown>

function text(value: unknown) {
  return typeof value === "string" ? value : ""
}

function record(value: unknown) {
  return value && typeof value === "object" ? (value as Payload) : undefined
}

export function parseSessionEvent(payload: Payload) {
  if (payload.type !== "AgentSessionEvent") return undefined
  const action = text(payload.action)
  const session = record(payload.agentSession)
  const id = text(session?.id)
  if (!id || (action !== "created" && action !== "prompted")) return undefined
  const issue = record(session?.issue)
  const activity = record(payload.agentActivity)
  const content = record(activity?.content)
  const comment = record(session?.comment)
  return {
    action: action as "created" | "prompted",
    sessionId: id,
    appUserId: text(payload.appUserId) || text(session?.appUserId),
    organizationId:
      text(payload.organizationId) || text(session?.organizationId),
    issueId: text(session?.issueId) || text(issue?.id),
    identifier: text(issue?.identifier),
    activityId: text(activity?.id),
    body: text(content?.body) || text(activity?.body),
    signal: text(activity?.signal),
    comment: text(comment?.body),
  }
}

export type SessionEvent = NonNullable<ReturnType<typeof parseSessionEvent>>

export function questionText(result: WaitResult) {
  const question = result.question
  if (!question)
    return "The agent waits for you in Smith. Open the agent to answer it, or reply here."
  const lines = [question.prompt.trim()]
  if (question.options?.length)
    lines.push("", ...question.options.map((option) => `- ${option}`))
  lines.push("", "Reply here to answer.")
  return lines.join("\n")
}

export class LinearSessions {
  readonly #options: BridgeOptions
  #data: SessionsFile
  readonly #chains = new Map<string, Promise<void>>()
  readonly #watches = new Map<string, AbortController>()
  #closed = false

  constructor(options: BridgeOptions) {
    this.#options = options
    this.#data = this.#read()
  }

  #read(): SessionsFile {
    try {
      const raw = JSON.parse(
        readFileSync(this.#options.file, "utf8")
      ) as SessionsFile
      return { sessions: raw.sessions ?? {}, seen: raw.seen ?? [] }
    } catch {
      return { sessions: {}, seen: [] }
    }
  }

  #save() {
    const sessions = Object.values(this.#data.sessions)
    if (sessions.length > MAX_SESSIONS) {
      for (const old of sessions
        .filter(
          (session) =>
            !["working", "waiting", "starting"].includes(session.state)
        )
        .sort((a, b) => a.updatedAt - b.updatedAt)
        .slice(0, sessions.length - MAX_SESSIONS))
        delete this.#data.sessions[old.id]
    }
    this.#data.seen = this.#data.seen.slice(-MAX_SEEN)
    mkdirSync(dirname(this.#options.file), { recursive: true })
    const temporary = `${this.#options.file}.tmp`
    writeFileSync(temporary, JSON.stringify(this.#data, null, 2), {
      mode: 0o600,
    })
    renameSync(temporary, this.#options.file)
  }

  get(id: string): Readonly<SessionRecord> | undefined {
    return this.#data.sessions[id]
  }

  list() {
    return Object.values(this.#data.sessions).sort(
      (a, b) => b.updatedAt - a.updatedAt
    )
  }

  #update(id: string, patch: Partial<SessionRecord>) {
    const current = this.#data.sessions[id]
    if (!current) return
    this.#data.sessions[id] = { ...current, ...patch, updatedAt: Date.now() }
    this.#save()
  }

  handle(payload: Payload): Promise<void> | undefined {
    const event = parseSessionEvent(payload)
    if (!event || this.#closed) return undefined
    const config = this.#options.config()
    if (
      config.appUser &&
      event.appUserId &&
      event.appUserId !== config.appUser.id
    )
      return undefined
    if (
      config.workspace &&
      event.organizationId &&
      event.organizationId !== config.workspace.id
    )
      return undefined
    const key = `${event.action}:${event.sessionId}:${event.activityId}`
    if (this.#data.seen.includes(key)) return undefined
    this.#data.seen.push(key)
    const previous = this.#chains.get(event.sessionId) ?? Promise.resolve()
    const next = previous
      .then(() => this.#run(event))
      .catch((error: unknown) => {
        console.error(
          `[smith] Linear session ${event.sessionId} failed:`,
          error
        )
      })
    this.#chains.set(event.sessionId, next)
    void next.finally(() => {
      if (this.#chains.get(event.sessionId) === next)
        this.#chains.delete(event.sessionId)
    })
    return next
  }

  async #run(event: SessionEvent) {
    if (event.action === "created") return this.#created(event)
    if (event.signal === "stop") return this.#stop(event)
    return this.#prompted(event)
  }

  async #activity(id: string, content: Record<string, unknown>) {
    try {
      await this.#options.service.activity(id, content)
    } catch (error) {
      console.error(`[smith] Linear activity for ${id} failed:`, error)
    }
  }

  async #created(event: SessionEvent) {
    const now = Date.now()
    const existing = this.#data.sessions[event.sessionId]
    this.#data.sessions[event.sessionId] = {
      ...(existing ?? {
        id: event.sessionId,
        issueId: event.issueId,
        identifier: event.identifier,
        state: "starting" as const,
        prUrls: [],
      }),
      ...(event.comment ? { request_text: event.comment } : {}),
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    }
    this.#save()
    await this.#activity(event.sessionId, {
      type: "thought",
      body: "Starting a Smith agent…",
    })
    if (existing?.agentId) return this.#watch(event.sessionId)
    await this.#start(event.sessionId)
  }

  async #start(id: string, reply?: string) {
    const session = this.#data.sessions[id]
    if (!session) return
    let issue: LinearIssue
    try {
      issue = await this.#options.service.issue(session.issueId)
    } catch (error) {
      this.#update(id, { state: "error" })
      await this.#activity(id, {
        type: "error",
        body: `Smith could not read the issue: ${error instanceof Error ? error.message : String(error)}`,
      })
      return
    }
    const mapping = mappingFor(this.#options.config().mappings, issue)
    if (!mapping) {
      this.#update(id, { state: "unmapped", identifier: issue.identifier })
      await this.#activity(id, {
        type: "elicitation",
        body: `Smith has no project for ${issue.project ? `the project **${issue.project.name}** or ` : ""}the team **${issue.team?.name ?? "of this issue"}**. Open Smith → Settings → Linear and set a Smith project for it. Then reply here, and Smith starts.`,
      })
      return
    }
    const extra = [
      session.request_text
        ? `The request in Linear:\n\n${session.request_text}`
        : "",
      reply ? `The user wrote in Linear:\n\n${reply}` : "",
      "You work for a Linear agent session. Ask the user with ask_user when you need an answer: the question goes to Linear. Your last answer goes to Linear as the result. Do not change the status of the issue.",
    ]
      .filter(Boolean)
      .join("\n\n")
    try {
      const run = await this.#options.backendFor(mapping.machineId).spawn({
        goal: issuePrompt(issue, extra),
        requestId: `linear:${id}`,
        cwd: mapping.cwd,
        name: `${issue.identifier} ${issue.title}`.slice(0, 48),
        worktree: issue.branchName ? { branch: issue.branchName } : true,
        linearIssue: {
          id: issue.id,
          identifier: issue.identifier,
          title: issue.title,
          url: issue.url,
        },
      })
      this.#update(id, {
        state: "working",
        identifier: issue.identifier,
        machineId: mapping.machineId,
        agentId: run.agentId,
        ...(run.request ? { request: run.request } : {}),
      })
      await this.#options.service
        .addSessionUrls(id, [
          {
            label: "Smith agent",
            url: this.#options.agentUrl(mapping.machineId, run.agentId),
          },
        ])
        .catch((error: unknown) =>
          console.error(`[smith] Linear session URL for ${id} failed:`, error)
        )
      this.#watch(id)
    } catch (error) {
      this.#update(id, { state: "error" })
      await this.#activity(id, {
        type: "error",
        body: `Smith could not start the agent: ${error instanceof Error ? error.message : String(error)}`,
      })
    }
  }

  async #prompted(event: SessionEvent) {
    const session = this.#data.sessions[event.sessionId]
    const body = event.body.trim()
    if (!session) {
      this.#data.sessions[event.sessionId] = {
        id: event.sessionId,
        issueId: event.issueId,
        identifier: event.identifier,
        state: "starting",
        prUrls: [],
        createdAt: Date.now(),
        updatedAt: Date.now(),
      }
      this.#save()
      await this.#activity(event.sessionId, {
        type: "thought",
        body: "Starting a Smith agent…",
      })
      return this.#start(event.sessionId, body)
    }
    if (!session.agentId || !session.machineId)
      return this.#start(event.sessionId, body)
    if (!body) return
    try {
      const backend = this.#options.backendFor(session.machineId)
      const now = await backend.wait({ id: session.agentId, timeoutMs: 0 })
      const run = await backend.prompt({
        id: session.agentId,
        message: body,
        requestId: `linear:${event.sessionId}:${event.activityId || Date.now()}`,
        mode: now.needsInput ? "steer" : "followUp",
      })
      this.#update(event.sessionId, {
        state: "working",
        ...(run.request && !now.needsInput ? { request: run.request } : {}),
      })
      this.#watch(event.sessionId)
    } catch (error) {
      await this.#activity(event.sessionId, {
        type: "error",
        body: `Smith could not give your message to the agent: ${error instanceof Error ? error.message : String(error)}`,
      })
    }
  }

  async #stop(event: SessionEvent) {
    const session = this.#data.sessions[event.sessionId]
    this.#watches.get(event.sessionId)?.abort()
    this.#watches.delete(event.sessionId)
    if (session?.agentId && session.machineId) {
      try {
        await this.#options.backendFor(session.machineId).stop(session.agentId)
      } catch (error) {
        this.#update(event.sessionId, { state: "error" })
        await this.#activity(event.sessionId, {
          type: "error",
          body: `Smith could not stop the agent: ${error instanceof Error ? error.message : String(error)}`,
        })
        return
      }
    }
    this.#update(event.sessionId, { state: "stopped" })
    await this.#activity(event.sessionId, {
      type: "response",
      body: "Stopped. The Smith agent does no more work on this.",
    })
  }

  #watch(id: string) {
    this.#watches.get(id)?.abort()
    const controller = new AbortController()
    this.#watches.set(id, controller)
    void this.#follow(id, controller.signal)
      .catch((error: unknown) =>
        console.error(`[smith] Linear session watch ${id} failed:`, error)
      )
      .finally(() => {
        if (this.#watches.get(id) === controller) this.#watches.delete(id)
      })
  }

  async #follow(id: string, signal: AbortSignal) {
    const pollMs = this.#options.pollMs ?? 5000
    const retryMs = this.#options.retryMs ?? 30_000
    let failures = 0
    while (!signal.aborted && !this.#closed) {
      const session = this.#data.sessions[id]
      if (!session?.agentId || !session.machineId) return
      let result: WaitResult & { state: string }
      let backend: AgentBackend
      try {
        backend = this.#options.backendFor(session.machineId)
        result = await waitUntilSettled(backend, {
          id: session.agentId,
          timeoutMs: this.#options.waitMs ?? 10 * 60_000,
          signal,
          ...(session.request ? { request: session.request } : {}),
        })
        failures = 0
      } catch (error) {
        failures += 1
        if (failures >= MAX_FAILURES) {
          this.#update(id, { state: "error" })
          await this.#activity(id, {
            type: "error",
            body: `Smith lost the agent: ${error instanceof Error ? error.message : String(error)}`,
          })
          return
        }
        await sleep(retryMs, signal)
        continue
      }
      if (signal.aborted) return
      await this.#findPullRequests(id, backend, result)
      const current = this.#data.sessions[id]!
      switch (result.state) {
        case "needs_input": {
          const key = result.question?.id ?? `input:${result.answerId ?? "job"}`
          if (key !== current.lastQuestion) {
            this.#update(id, { state: "waiting", lastQuestion: key })
            await this.#activity(id, {
              type: "elicitation",
              body: questionText(result),
            })
          }
          await sleep(pollMs, signal)
          continue
        }
        case "done": {
          if (
            result.answerId === undefined ||
            result.answerId !== current.lastAnswerId
          ) {
            this.#update(id, {
              state: "done",
              ...(result.answerId !== undefined
                ? { lastAnswerId: result.answerId }
                : {}),
            })
            await this.#activity(id, {
              type: "response",
              body: result.answer?.trim() || "Done.",
            })
          } else this.#update(id, { state: "done" })
          return
        }
        case "stopped": {
          if (current.state !== "stopped") {
            this.#update(id, { state: "stopped" })
            await this.#activity(id, {
              type: "response",
              body: "The agent was stopped in Smith.",
            })
          }
          return
        }
        case "failed": {
          this.#update(id, { state: "error" })
          await this.#activity(id, {
            type: "error",
            body: result.answer?.trim() || "The agent's turn failed.",
          })
          return
        }
        default:
          continue
      }
    }
  }

  async #findPullRequests(
    id: string,
    backend: AgentBackend,
    result: WaitResult
  ) {
    const session = this.#data.sessions[id]
    if (!session?.agentId) return
    let transcript = ""
    try {
      transcript = (
        await backend.read({
          id: session.agentId,
          last: 10,
          includeTools: true,
        })
      ).text
    } catch {}
    const found = new Set(
      `${result.answer ?? ""}\n${transcript}`.match(PR_PATTERN) ?? []
    )
    const added = [...found].filter((url) => !session.prUrls.includes(url))
    if (added.length === 0) return
    this.#update(id, { prUrls: [...session.prUrls, ...added] })
    try {
      await this.#options.service.addSessionUrls(
        id,
        added.map((url) => ({
          label: `Pull request #${url.split("/").at(-1)}`,
          url,
        }))
      )
    } catch (error) {
      console.error(`[smith] Linear session PR URL for ${id} failed:`, error)
    }
  }

  resume() {
    for (const session of Object.values(this.#data.sessions))
      if (
        session.agentId &&
        (session.state === "working" || session.state === "waiting")
      )
        this.#watch(session.id)
  }

  async idle() {
    await Promise.all(this.#chains.values())
  }

  close() {
    this.#closed = true
    for (const controller of this.#watches.values()) controller.abort()
    this.#watches.clear()
  }
}
