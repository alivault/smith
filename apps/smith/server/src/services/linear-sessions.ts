/**
 * The bridge between Linear agent sessions and Smith agents. One Linear
 * agent session is one Smith agent; the map is in
 * `<data>/linear-sessions.json` on the hub, so it survives a restart.
 *
 * - `created` (Smith was delegated an issue, or mentioned): a `thought`
 *   activity at once (Linear wants one within 10 s), then a new agent in the
 *   Smith project of the issue's mapping, on the issue's branch, and the
 *   agent's URL in the session's `externalUrls`. Without a mapping, an
 *   `elicitation` says to set one up; a reply then starts the agent.
 * - `prompted` (a reply in Linear): it answers the agent's open question,
 *   or goes to the agent as a follow-up. With the `stop` signal, the agent
 *   stops, and a `response` says so.
 *
 * A watch per session follows the agent: its `ask_user` questions become
 * `elicitation` activities, its final answer a `response`, a failure an
 * `error`. A pull request URL in the agent's work is added to the
 * session's `externalUrls`. Smith never changes the state of an issue.
 */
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
  /** The Linear agent session. */
  id: string
  issueId: string
  identifier: string
  machineId?: string
  agentId?: string
  state: SessionState
  /** The request ID of the last message to the agent. */
  request?: string
  /** The question that went to Linear last. */
  lastQuestion?: string
  /** The answer that went to Linear last. */
  lastAnswerId?: number
  prUrls: string[]
  /** The request text of the session (a comment that mentioned Smith). */
  request_text?: string
  createdAt: number
  updatedAt: number
}

type SessionsFile = {
  sessions: Record<string, SessionRecord>
  /** Events that were handled, so that a repeated delivery is ignored. */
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
  /** How often to look at an agent that waits for an answer. */
  pollMs?: number
  /** The wait after a failure (an offline machine) before a new try. */
  retryMs?: number
  /** The longest single wait for an agent. */
  waitMs?: number
}

const MAX_SEEN = 500
const MAX_SESSIONS = 300
const PR_PATTERN = /https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+/g
/** Give up on a session after this many failures in a row. */
const MAX_FAILURES = 60

type Payload = Record<string, unknown>

function text(value: unknown) {
  return typeof value === "string" ? value : ""
}

function record(value: unknown) {
  return value && typeof value === "object" ? (value as Payload) : undefined
}

/** The parts of an agent session event that the bridge uses. */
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

/** The text of an elicitation for an agent's question. */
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
  /** The watch of each session; a new one replaces the old one. */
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
      // Forget the oldest finished sessions.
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

  /**
   * Take a webhook event. It returns at once; the work runs after, one
   * event at a time for each session. The promise is for tests.
   */
  handle(payload: Payload): Promise<void> | undefined {
    const event = parseSessionEvent(payload)
    if (!event || this.#closed) return undefined
    const config = this.#options.config()
    // Events of another app or workspace are not ours.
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
    // First, within 10 s of the event: tell Linear that Smith is on it.
    await this.#activity(event.sessionId, {
      type: "thought",
      body: "Starting a Smith agent…",
    })
    if (existing?.agentId) return this.#watch(event.sessionId)
    await this.#start(event.sessionId)
  }

  /** Make the agent of a session. */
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
      // Smith did not see the start of this session (for example, before
      // the webhook worked): start it now.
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
        // A steer answers the open question; a follow-up waits for the turn.
        mode: now.needsInput ? "steer" : "followUp",
      })
      this.#update(event.sessionId, {
        state: "working",
        // The answer of a question ends the run of the first message.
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

  /** Watch the agent of a session until its run ends; replaces an old watch. */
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
          // Wait until the question is answered, here or in Smith.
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
          // Still working (a long run): wait again.
          continue
      }
    }
  }

  /** Add new pull request URLs of the agent's work to the session. */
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
    } catch {
      // The answer may still have one.
    }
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

  /** Watch the sessions that were active before a restart. */
  resume() {
    for (const session of Object.values(this.#data.sessions))
      if (
        session.agentId &&
        (session.state === "working" || session.state === "waiting")
      )
        this.#watch(session.id)
  }

  /** The work of the events so far, for tests. */
  async idle() {
    await Promise.all(this.#chains.values())
  }

  close() {
    this.#closed = true
    for (const controller of this.#watches.values()) controller.abort()
    this.#watches.clear()
  }
}
