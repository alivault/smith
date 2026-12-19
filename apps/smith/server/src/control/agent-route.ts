/**
 * The agent operations of a Smith server through its routes, for the
 * `smith agent` command, the MCP server, and the hub: `RouteAgentBackend`,
 * and `waitUntilSettled`, which waits on any backend until a run settles.
 *
 * It has no server code, so that the CLI loads fast (see build.mjs).
 * `agent-ops.ts` exports it all again, with `LocalAgentOps`.
 */
import type {
  AgentSearchInput,
  AgentSearchResult,
  AroundResult,
} from "../core/agent-search.ts"
import type { QuestionView } from "../core/question-text.ts"

/**
 * The state of a run:
 * - `working`: the agent works.
 * - `waiting`: its turn ended on a job, and it goes on when the job ends.
 * - `needs_input`: it waits for the user (`ask_user`, or a job that needs
 *   input).
 * - `done`, `stopped`, `failed`: the run ended.
 */
export type RunState =
  | "working"
  | "waiting"
  | "needs_input"
  | "done"
  | "stopped"
  | "failed"

export type AgentInfo = {
  agentId: string
  title: string
  cwd: string
  busy: boolean
  needsInput: boolean
  /** The tool calls that run now. */
  running?: string[]
  worktree?: { path: string; branch: string }
}

export type AgentListItem = {
  id: string
  title: string
  cwd: string
  busy: boolean
  needsInput: boolean
  waiting?: string
  unread?: boolean
  parent?: string
  worktreeBranch?: string
  lastMessageAt?: number
  running?: string[]
}

/** The Linear issue of an agent; the agent header links to it. */
export type LinearIssueLink = {
  id: string
  identifier: string
  title: string
  url: string
}

export type SpawnInput = {
  goal: string
  requestId: string
  name?: string
  cwd?: string
  model?: string
  thinking?: string
  profile?: string
  worktree?: boolean | { branch?: string; base?: string }
  linearIssue?: LinearIssueLink
}

export type PromptInput = {
  id: string
  message: string
  requestId: string
  mode?: "followUp" | "steer"
  /** From an agent (`agents send`): it answers an open question. */
  fromAgent?: boolean
}

/**
 * A started run: the agent, and the request ID of its message. `answered`:
 * the message answered an open `ask_user` question.
 */
export type RunInfo = AgentInfo & { request?: string; answered?: boolean }

/** The open `ask_user` question of an agent that needs input. */
export type OpenQuestion = {
  id: string
  prompt: string
  /** The labels of the options, or of the form fields. */
  options?: string[]
  /** All of the question, for another agent (see `core/question-text.ts`). */
  view?: QuestionView
}

export type WaitResult = AgentInfo & {
  idle: boolean
  /** With state `needs_input`: the question, when the agent asks one. */
  question?: OpenQuestion
  state?: RunState
  answer?: string
  answerId?: number
  waiting?: string
}

/** The operations; `RouteAgentBackend` and `LocalAgentOps` have them. */
export interface AgentBackend {
  list(filter: { project?: string }): Promise<AgentListItem[]>
  spawn(input: SpawnInput): Promise<RunInfo>
  prompt(input: PromptInput): Promise<RunInfo>
  read(input: {
    id: string
    last?: number
    includeTools?: boolean
  }): Promise<AgentInfo & { text: string; question?: OpenQuestion }>
  /**
   * One wait of at most `timeoutMs` (a long poll). With `request`, the run
   * of that message; else the agent's newest run.
   */
  wait(input: {
    id: string
    timeoutMs: number
    request?: string
    signal?: AbortSignal
  }): Promise<WaitResult>
  stop(id: string): Promise<AgentInfo>
  /** Search the messages of all agents; the best agents first. */
  search(input: AgentSearchInput): Promise<AgentSearchResult>
  /** The messages around an entry of a search hit. */
  around(input: { entry: number; count?: number }): Promise<AroundResult>
}

/** The answer of a turn that was stopped before it answered. */
export const STOPPED_ANSWER = "(stopped before it answered)"

/** The text that `lastAnswerEntry` gives for a turn that failed. */
const FAILED_PREFIX = "(the turn failed"

/**
 * The state of a wait result. Older servers send no `state`: then it comes
 * from the other fields.
 */
export function stateOf(result: WaitResult): RunState {
  if (result.state) return result.state
  if (result.needsInput) return "needs_input"
  if (!result.idle) return "working"
  if (result.waiting) return "waiting"
  if (result.answer === STOPPED_ANSWER) return "stopped"
  if (result.answer?.startsWith(FAILED_PREFIX)) return "failed"
  return "done"
}

/** True when the run settled: it will not go on without a new message. */
export function settled(state: RunState) {
  return state !== "working" && state !== "waiting"
}

export function sleep(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve) => {
    const timer = setTimeout(done, ms)
    function done() {
      clearTimeout(timer)
      signal?.removeEventListener("abort", done)
      resolve()
    }
    signal?.addEventListener("abort", done, { once: true })
  })
}

/**
 * Wait until a run settles or `timeoutMs` passes (no limit without it).
 * Returns the last result; its state tells which one happened.
 */
export async function waitUntilSettled(
  backend: AgentBackend,
  input: {
    id: string
    request?: string
    timeoutMs?: number
    signal?: AbortSignal
    /** The longest single wait; long polls over HTTP stay below proxy limits. */
    pollMs?: number
  }
): Promise<WaitResult & { state: RunState }> {
  const deadline =
    input.timeoutMs === undefined ? undefined : Date.now() + input.timeoutMs
  const poll = input.pollMs ?? 25_000
  for (;;) {
    const left = deadline === undefined ? poll : deadline - Date.now()
    const result = await backend.wait({
      id: input.id,
      timeoutMs: Math.max(0, Math.min(poll, left)),
      ...(input.request ? { request: input.request } : {}),
      ...(input.signal ? { signal: input.signal } : {}),
    })
    const state = stateOf(result)
    if (
      settled(state) ||
      input.signal?.aborted ||
      (deadline !== undefined && Date.now() >= deadline)
    )
      return { ...result, state }
    // An older server answers at once for an agent that waits on a job.
    if (state === "waiting" && !result.state) await sleep(3000, input.signal)
  }
}

/** The options of a JSON request to a Smith server. */
export type RouteRequest = (
  method: "GET" | "POST",
  path: string,
  options?: { body?: unknown; timeoutMs?: number; signal?: AbortSignal }
) => Promise<unknown>

/** The operations of another Smith server, through its routes. */
export class RouteAgentBackend implements AgentBackend {
  readonly #request: RouteRequest

  constructor(request: RouteRequest) {
    this.#request = request
  }

  async list(filter: { project?: string }) {
    const query = filter.project
      ? `?project=${encodeURIComponent(filter.project)}`
      : ""
    const result = (await this.#request(
      "GET",
      `/api/machine/agents${query}`
    )) as { agents: AgentListItem[] }
    return result.agents
  }

  async spawn(input: SpawnInput) {
    return (await this.#request("POST", "/api/machine/agent/spawn", {
      body: input,
    })) as RunInfo
  }

  async prompt(input: PromptInput) {
    return (await this.#request("POST", "/api/machine/agent/prompt", {
      body: input,
    })) as RunInfo
  }

  async read(input: { id: string; last?: number; includeTools?: boolean }) {
    const query = new URLSearchParams({ id: input.id })
    if (input.last) query.set("last", String(input.last))
    if (input.includeTools) query.set("includeTools", "1")
    return (await this.#request(
      "GET",
      `/api/machine/agent/read?${query.toString()}`
    )) as AgentInfo & { text: string; question?: OpenQuestion }
  }

  async wait(input: {
    id: string
    timeoutMs: number
    request?: string
    signal?: AbortSignal
  }) {
    const query = new URLSearchParams({
      id: input.id,
      timeoutMs: String(input.timeoutMs),
      settle: "1",
    })
    if (input.request) query.set("request", input.request)
    return (await this.#request(
      "GET",
      `/api/machine/agent/wait?${query.toString()}`,
      {
        timeoutMs: input.timeoutMs + 20_000,
        ...(input.signal ? { signal: input.signal } : {}),
      }
    )) as WaitResult
  }

  async stop(id: string) {
    return (await this.#request("POST", "/api/machine/agent/stop", {
      body: { id },
    })) as AgentInfo
  }

  async search(input: AgentSearchInput) {
    const query = new URLSearchParams({ q: input.query })
    if (input.project) query.set("project", input.project)
    if (input.exclude) query.set("exclude", input.exclude)
    if (input.limit) query.set("limit", String(input.limit))
    if (input.prefix) query.set("prefix", "1")
    return (await this.#request(
      "GET",
      `/api/machine/agent/search?${query.toString()}`
    )) as AgentSearchResult
  }

  async around(input: { entry: number; count?: number }) {
    const query = new URLSearchParams({ entry: String(input.entry) })
    if (input.count) query.set("count", String(input.count))
    return (await this.#request(
      "GET",
      `/api/machine/agent/around?${query.toString()}`
    )) as AroundResult
  }
}
