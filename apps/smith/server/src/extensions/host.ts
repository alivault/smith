/**
 * The host bridge: Smith services that extensions use.
 *
 * The runtime and its extensions open before the services that need the
 * runtime (agents, terminals, the event hub). Extensions get this bridge at
 * creation and wait for `bind()` when they first need a service. A tool that
 * restart recovery runs early waits here until the server is ready.
 */
import type { Harness } from "@earendil-works/pi-durable"

import type { AgentSearch } from "../core/agent-search.ts"
import type { LinearIssueLink } from "../control/agent-route.ts"
import type { ToolLimits } from "../core/profiles.ts"
import type { PendingEdit } from "../core/agents.ts"
import type { QueuedItem } from "../core/queue.ts"
import type { SmithSettingsData } from "../core/settings.ts"
import type { MachineManager } from "../machines/manager.ts"
import type { BrowserManager } from "../services/browser.ts"
import type { Notifier } from "../services/notify.ts"
import type { OriginalImages } from "../services/original-images.ts"
import type { QuestionImages } from "../services/question-images.ts"
import type { SidebarService } from "../services/sidebar.ts"
import type { ThemeFiles } from "../services/themes.ts"
import type { Terminals } from "../services/terminal.ts"
import type { UserTabs } from "../services/user-tab.ts"
import type { WindowTabs } from "../services/window-tabs.ts"
import type { AgentJob } from "../core/agent-features.ts"

/** Agent operations that extensions use. `Agents` implements it. */
export type HostAgents = {
  has(id: string | undefined): id is string
  /** The visible agent for an ID, after tree navigation replacements. */
  current(id: string | undefined): string | undefined
  meta(id: string): HostAgentMeta
  isBusy(id: string): boolean
  /** The tool calls that run now in an agent, oldest first. */
  runningTools(
    id: string
  ): Array<{ callId: string; name: string; startedAt: number }>
  create(cwd: string, options?: HostCreateOptions): Promise<string>
  prompt(
    id: string,
    input: {
      message: string
      images: Array<{ mimeType?: string; data?: string }>
      streamingBehavior?: "steer" | "followUp"
      requestId?: string
      /** The agent that sends it, for the queue; default the user. */
      from?: string
      /** From another agent: it answers an open `ask_user` question. */
      fromAgent?: boolean
    }
  ): Promise<{ queued: boolean; answered?: boolean }>
  abort(id: string): Promise<void>
  /**
   * Put a message in the follow-up queue of an agent, after the queued
   * prompts of the user. It never steers: the agent gets it when its turn
   * answers, and an idle agent starts a turn. A paused queue keeps it.
   * `from`: the agent that sends it, for the queue; default Smith.
   */
  followUp(
    id: string,
    message: string,
    requestId: string,
    from?: string
  ): Promise<void>
  /** Withdraw matching automatic reports, never user prompts or direct messages. */
  withdrawReports(
    id: string,
    matches: (requestId: string) => boolean
  ): Promise<void>
  /** The prompts that wait in an agent's queue, in order, with their senders. */
  queue(id: string): Promise<QueuedItem[]>
  /**
   * Take one prompt out of an agent's queue. Returns it; throws when it is
   * not in the queue now.
   */
  unqueue(id: string, itemId: string): Promise<QueuedItem>
  /**
   * Put an agent's queue in a new order, with changed text or lanes (the
   * composer's queue edit). Returns how many named items were sent already.
   */
  requeue(id: string, edits?: PendingEdit[]): Promise<{ missed: number }>
  /** Give tools to an agent or take them away, and apply its profile again. */
  changeLimits(
    id: string,
    change: { add?: string[]; remove?: string[] }
  ): Promise<ToolLimits>
  /** Subagents that `spawn_subagent` made for an agent. */
  subagents(id: string): string[]
  /** The agents below an agent at any depth, also archived ones. */
  descendants(id: string): Array<{ id: string; title: string }>
  /** Agents for tools, newest activity first. */
  list(filter: { parent?: string; project?: string }): HostAgentSummary[]
  rename(id: string, name: string): string
  /** Mark an agent read or unread for every client. */
  setRead(id: string, read: boolean): void
  /** Hide an agent. It stays on disk and `restore` shows it again. */
  archive(id: string): void
  restore(id: string): void
  /** Archived agents, most recently archived first. */
  archivedAgents(): Array<{
    id: string
    title: string
    cwd: string
    archivedAt?: string
  }>
  availableModels(): Array<{ id: string; provider?: string }>
  publishStateIfWatched(id: string): Promise<void>
  /** Tell clients that an agent's extension state changed. */
  extensionStateChanged(id: string, kind: string): void
}

export type HostAgentMeta = {
  cwd: string
  name?: string
  parent?: string
  spawnedByCall?: string
  depth?: number
  profile?: string
  limits?: ToolLimits
  group?: string
  worktree?: { repoRoot: string; path: string; branch: string }
  archived?: boolean
  firstMessage: string
  lastMessagePreview?: string
  messageCount: number
}

export type HostAgentSummary = {
  id: string
  title: string
  cwd: string
  busy: boolean
  needsInput: boolean
  /** What the agent waits on: timers, watches, or jobs. */
  waiting?: string
  /** The agent's jobs that the sidebar shows as dots. */
  jobs?: AgentJob[]
  /** Nobody has read the last turn yet. */
  unread: boolean
  parent?: string
  worktreeBranch?: string
  messageCount: number
  lastMessagePreview?: string
  lastMessageAt?: number
}

export type HostCreateOptions = {
  model?: { provider: string; modelId: string }
  thinkingLevel?: string
  parent?: string
  spawnedByCall?: string
  profile?: string
  /** Tool limits of a subagent: added and removed tools, denied commands. */
  limits?: ToolLimits
  name?: string
  /** Show the agent under this project in the sidebar. */
  group?: string
  worktree?: { repoRoot: string; path: string; branch: string }
  /** The Linear issue that the agent works on. */
  linearIssue?: LinearIssueLink
}

export type HostEvents = {
  push(
    payload: { type: string; [key: string]: unknown },
    target?: { contextId?: string; agentId?: string }
  ): unknown
}

export type HostTerminals = Pick<
  Terminals,
  | "spawnJob"
  | "releaseJobOutput"
  | "jobRunning"
  | "stopJob"
  | "jobTerminalId"
  | "readText"
  | "writeForAgent"
  | "device"
  | "agentShells"
  | "adoptJob"
  | "forgetJob"
  | "stats"
  | "jobPid"
  | "dropUnadoptedJobs"
>

export type HostServices = {
  agents: HostAgents
  events: HostEvents
  terminals: HostTerminals
  harness: Harness
  settings: () => Readonly<SmithSettingsData>
  dataDir: string
  notifier?: Notifier
  browser?: BrowserManager
  /** Tabs of the user's own Chrome, shared with the Smith extension. */
  userTabs?: UserTabs
  /** Full-size versions of the images that the model gets smaller. */
  originals?: OriginalImages
  /** The images of `ask_user` questions. */
  questionImages?: Pick<QuestionImages, "keep">
  /** The remote machines of a hub, for the agent tools. */
  machines?: Pick<MachineManager, "find" | "list">
  /** Search across agents. */
  search?: Pick<AgentSearch, "search" | "around">
  /** The sidebar operations of the `sidebar` tool. */
  sidebar?: Pick<SidebarService, "run">
  /** The user's own themes, for the `theme` tool. */
  themes?: Pick<ThemeFiles, "dir" | "list" | "read" | "save" | "remove">
  /** The tabs of the user's Smith window, for the `tabs` tool. */
  tabs?: Pick<WindowTabs, "run">
}

export class HostBridge {
  /**
   * The server is shutting down. Processes it stops are not finished work:
   * a job killed now is reported as lost after the restart.
   */
  stopping = false
  #services: HostServices | undefined
  #waiters: Array<(services: HostServices) => void> = []
  #onReady: Array<(services: HostServices) => void | Promise<void>> = []

  bind(services: HostServices) {
    this.#services = services
    for (const waiter of this.#waiters.splice(0)) waiter(services)
  }

  /** Run startup work once the server is ready, for example after agents load. */
  onReady(listener: (services: HostServices) => void | Promise<void>) {
    this.#onReady.push(listener)
  }

  /** Called by the server after agents load. */
  async started() {
    const services = this.#services
    if (!services) return
    for (const listener of this.#onReady) {
      try {
        await listener(services)
      } catch (error) {
        console.warn("[smith] extension startup failed:", error)
      }
    }
  }

  /** The services, when the server is ready. */
  get current(): HostServices | undefined {
    return this.#services
  }

  ready(signal?: AbortSignal): Promise<HostServices> {
    if (this.#services) return Promise.resolve(this.#services)
    return new Promise((resolve, reject) => {
      const waiter = (services: HostServices) => {
        signal?.removeEventListener("abort", abort)
        resolve(services)
      }
      const abort = () => {
        this.#waiters = this.#waiters.filter((entry) => entry !== waiter)
        reject(signal?.reason ?? new Error("Aborted"))
      }
      signal?.addEventListener("abort", abort, { once: true })
      this.#waiters.push(waiter)
    })
  }
}

export { agentIdOf, conversationOf } from "../core/agent-id.ts"
