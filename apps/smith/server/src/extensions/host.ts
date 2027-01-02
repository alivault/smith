import type { PrivateFolders } from "../core/no-project.ts"
import type { Harness } from "@earendil-works/pi-durable"

import type { AgentSearch } from "../core/agent-search.ts"
import type { LinearIssueLink } from "../control/agent-route.ts"
import type { ToolLimits } from "../core/profiles.ts"
import type { PendingEdit } from "../core/agents.ts"
import type { QueuedItem } from "../core/queue.ts"
import type { SmithSettingsData } from "../core/settings.ts"
import type { MachineManager } from "../machines/manager.ts"
import type { AgentMessages } from "../services/agent-messages.ts"
import type { BrowserManager } from "../services/browser.ts"
import type { Notifier } from "../services/notify.ts"
import type { OriginalImages } from "../services/original-images.ts"
import type { QuestionImages } from "../services/question-images.ts"
import type { SidebarService } from "../services/sidebar.ts"
import type { LivePlugins } from "../plugins/external/live.ts"
import type { ThemeFiles } from "../services/themes.ts"
import type { Terminals } from "../services/terminal.ts"
import type { UserTabs } from "../services/user-tab.ts"
import type { WindowTabs } from "../services/window-tabs.ts"
import type { AgentJob } from "../core/agent-features.ts"

export type HostAgents = {
  has(id: string | undefined): id is string
  current(id: string | undefined): string | undefined
  meta(id: string): HostAgentMeta
  familyIds(id: string): string[]
  isBusy(id: string): boolean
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
      from?: string
      fromAgent?: boolean
      answersQuestion?: boolean
    }
  ): Promise<{ queued: boolean; answered?: boolean }>
  abort(id: string): Promise<void>
  followUp(
    id: string,
    message: string,
    requestId: string,
    from?: string
  ): Promise<void>
  withdrawReports(
    id: string,
    matches: (requestId: string) => boolean
  ): Promise<void>
  queue(id: string): Promise<QueuedItem[]>
  unqueue(id: string, itemId: string): Promise<QueuedItem>
  requeue(id: string, edits?: PendingEdit[]): Promise<{ missed: number }>
  changeLimits(
    id: string,
    change: { add?: string[]; remove?: string[] }
  ): Promise<ToolLimits>
  subagents(id: string): string[]
  descendants(id: string): Array<{ id: string; title: string }>
  list(filter: { parent?: string; project?: string }): HostAgentSummary[]
  rename(id: string, name: string): string
  setRead(id: string, read: boolean): void
  archive(id: string): void
  restore(id: string): void
  archivedAgents(): Array<{
    id: string
    title: string
    cwd: string
    archivedAt?: string
  }>
  availableModels(): Array<{ id: string; provider?: string }>
  publishStateIfWatched(id: string): Promise<void>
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
  waiting?: string
  jobs?: AgentJob[]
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
  limits?: ToolLimits
  name?: string
  group?: string
  worktree?: { repoRoot: string; path: string; branch: string }
  linearIssue?: LinearIssueLink
  main?: boolean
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

export type HostPlugins = Pick<LivePlugins, "dir" | "list" | "caughtUp">

export type HostServices = {
  agents: HostAgents
  events: HostEvents
  messages?: Pick<AgentMessages, "note">
  terminals: HostTerminals
  harness: Harness
  settings: () => Readonly<SmithSettingsData>
  dataDir: string
  privateFolders?: Pick<PrivateFolders, "owns">
  notifier?: Notifier
  browser?: BrowserManager
  userTabs?: UserTabs
  originals?: OriginalImages
  questionImages?: Pick<QuestionImages, "keep">
  machines?: Pick<MachineManager, "find" | "list">
  search?: Pick<AgentSearch, "search" | "around">
  sidebar?: Pick<SidebarService, "run">
  plugins?: HostPlugins
  themes?: Pick<ThemeFiles, "dir" | "list" | "read" | "save" | "remove">
  tabs?: Pick<WindowTabs, "run">
}

export class HostBridge {
  stopping = false
  #services: HostServices | undefined
  #waiters: Array<(services: HostServices) => void> = []
  #onReady: Array<(services: HostServices) => void | Promise<void>> = []

  bind(services: HostServices) {
    this.#services = services
    for (const waiter of this.#waiters.splice(0)) waiter(services)
  }

  onReady(listener: (services: HostServices) => void | Promise<void>) {
    this.#onReady.push(listener)
  }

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
