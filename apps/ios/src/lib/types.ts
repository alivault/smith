/**
 * The parts of the Smith API that the app uses. They follow the web client
 * (`apps/smith/src/lib/smith/index.ts`) and the server
 * (`apps/smith/server/src/core/items.ts`).
 */

export type AgentJob = {
  id?: string
  name?: string
  label?: string
  state?: string
}

export type AgentSummary = {
  path: string
  id: string
  cwd?: string
  name?: string
  title: string
  modified?: string
  lastUserMessageAt?: string
  lastMessageAt?: string
  lastMessagePreview?: string
  messageCount?: number
  streaming?: boolean
  turnStartedAt?: string
  unread?: boolean
  parent?: string
  worktreeBranch?: string
  needsInput?: boolean
  waiting?: string
  jobs?: AgentJob[]
}

export type ProjectIndex = {
  project: string
  totalCount: number
  revision: string
  agents: AgentSummary[]
}

export type ProjectState = {
  path: string
  totalCount: number
  revision: string
  archivedJobAgents?: number
}

export type AgentsEvent = {
  type: "agents"
  projects?: string[]
  projectStates?: ProjectState[]
  projectIndexes?: Record<string, ProjectIndex>
}

export type ModelOption = {
  id: string
  provider?: string
  name?: string
  reasoning?: boolean
}

export type SkillOption = {
  name: string
  description?: string
  scope?: string
  source?: string
}

export type ConversationImage = { mimeType: string; url: string }

export type TextBlock = {
  type: "text"
  blockKey?: string
  text: string
  isError?: boolean
}

export type ThinkingBlock = {
  type: "thinking"
  blockKey?: string
  text: string
  summaryLabel?: string
}

export type ToolBlock = {
  type: "tool"
  blockKey?: string
  callId?: string
  name?: string
  args?: unknown
  output: string
  details?: unknown
  images?: ConversationImage[]
  isError: boolean
  running: boolean
}

export type CompactionBlock = {
  type: "compaction"
  blockKey?: string
  summary: string
  tokensBefore: number
  estimatedTokensAfter?: number
}

export type AssistantBlock =
  | TextBlock
  | ThinkingBlock
  | ToolBlock
  | CompactionBlock

export type UserItem = {
  kind: "user"
  itemKey?: string
  renderKey?: string
  forkEntryId?: string
  text: string
  images: ConversationImage[]
  queued?: boolean
}

export type AssistantItem = {
  kind: "assistant"
  itemKey?: string
  renderKey?: string
  branchEntryId?: string
  blocks: AssistantBlock[]
  streaming?: boolean
  done?: boolean
  model?: ModelOption
  startedAt?: number
  endedAt?: number
}

export type ConversationItem = UserItem | AssistantItem

export type ItemsPatch = {
  previousLength: number
  start: number
  deleteCount: number
  items: ConversationItem[]
}

export type DeltaOperation =
  | { op: "replaceItem"; item: AssistantItem }
  | {
      op: "appendBlock"
      contentIndex: number
      blockKey: string
      blockType: "text" | "thinking"
      delta: string
    }
  | { op: "replaceBlock"; contentIndex: number; block: AssistantBlock }
  | {
      op: "updateTool"
      callId: string
      output?: string
      details?: unknown
      isError?: boolean
      running: boolean
    }

export type PendingUserMessage = {
  pendingId?: string
  text?: string
  images?: Array<{ mimeType?: string; data?: string; url?: string }>
  queued?: boolean
  streamingBehavior?: "steer" | "followUp"
}

export type ContextUsage = {
  tokens?: number | null
  contextWindow?: number
  percent?: number | null
  compactAt?: number
  compactions?: number
}

export type StateSync = {
  type: "state_sync"
  agentKey?: string
  agentId?: string
  agentFile?: string
  agentName?: string
  parentAgent?: { id: string; title: string }
  worktree?: { branch?: string; path?: string; repoRoot?: string }
  archived?: boolean
  firstMessage?: string
  cwd?: string
  project?: string
  draft?: boolean
  streaming?: boolean
  compacting?: boolean
  items?: ConversationItem[]
  itemsPatch?: ItemsPatch
  historyOffset?: number
  historyTotalCount?: number
  pendingUserMessages?: PendingUserMessage[]
  model?: ModelOption
  thinkingLevel?: string
  availableThinkingLevels?: string[]
  availableModels?: ModelOption[]
  availableSkills?: SkillOption[]
  hideThinkingBlock?: boolean
  contextUsage?: ContextUsage
  uiState?: { title?: string; workingMessage?: string; editorText?: string }
}

export type ConversationDelta = {
  type: "conversation_delta"
  agentId?: string
  operations: DeltaOperation[]
}

/** A dialog that the server or an extension asks the app to show. */
export type UiRequest = {
  type: "extension_ui_request"
  id: string
  method:
    | "auth"
    | "auth_input"
    | "auth_select"
    | "confirm"
    | "editor"
    | "input"
    | "notify"
    | "select"
  title?: string
  message?: string
  placeholder?: string
  prefill?: string
  authUrl?: string
  notifyType?: "info" | "success" | "warning" | "error"
  options?: Array<{ value: string; label?: string } | string>
}

export type ServerEvent =
  | StateSync
  | ConversationDelta
  | AgentsEvent
  | UiRequest
  | { type: string; [key: string]: unknown }

export type Health = {
  ok: boolean
  version: string
  phase?: string
  serverProtocolVersion?: number
  apiContractVersion?: number
}

/** An image to send with a prompt: base64 data without the data: prefix. */
export type PromptImage = {
  mimeType: string
  data: string
  /** A local URI for the thumbnail. */
  uri: string
}
