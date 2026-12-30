export {
  AUTO_SCROLL_ENABLED_STORAGE_KEY,
  CENTER_MESSAGES_STORAGE_KEY,
  COLLAPSED_PROJECTS_STORAGE_KEY,
  DRAFT_PROJECT_STORAGE_KEY,
  HIDE_TOOL_BLOCKS_STORAGE_KEY,
  PINNED_AGENTS_STORAGE_KEY,
  PIN_ORDER_STORAGE_KEY,
  readStoredPinOrder,
  RECENT_PROJECTS_LIMIT,
  RECENT_PROJECTS_STORAGE_KEY,
  RIGHT_SIDEBAR_ACTIVE_TAB_STORAGE_KEY,
  RIGHT_SIDEBAR_CLOSED_PLUGIN_TABS_STORAGE_KEY,
  RIGHT_SIDEBAR_FILE_TREE_WIDTH_STORAGE_KEY,
  RIGHT_SIDEBAR_FILES_TAB_STORAGE_KEY,
  MOBILE_BROWSER_TAB_STORAGE_KEY,
  MOBILE_TERMINAL_TAB_STORAGE_KEY,
  RIGHT_SIDEBAR_GITHUB_TAB_STORAGE_KEY,
  RIGHT_SIDEBAR_LINEAR_TAB_STORAGE_KEY,
  RIGHT_SIDEBAR_OPEN_STORAGE_KEY,
  RIGHT_SIDEBAR_WIDTHS_STORAGE_KEY,
  TERMINAL_TABS_STORAGE_KEY,
  AGENT_DONE_DESKTOP_NOTIFICATIONS_ENABLED_STORAGE_KEY,
  AGENT_DONE_SOUND_ENABLED_STORAGE_KEY,
  SIDEBAR_PROJECTS_STORAGE_KEY,
  APPLIED_THEME_COLOR_STORAGE_KEY,
  APPLIED_THEME_CSS_STORAGE_KEY,
  APPLIED_THEME_STORAGE_KEY,
  THEME_COLOR_MODE_STORAGE_KEY,
  THEME_STORAGE_KEY,
  VIEWER_CONTEXT_STORAGE_KEY,
  createContextId,
  normalizeAgentSelectionKeys,
  normalizeStoredProjectList,
  promptDraftKey,
  promptDraftKeyMatchesOwner,
  readStoredAutoScrollEnabled,
  readStoredCenterMessages,
  readStoredCollapsedProjects,
  readStoredDraftProject,
  readStoredHideToolBlocks,
  readStoredPinnedAgentKeys,
  readStoredPromptDraft,
  readStoredRecentProjects,
  readStoredTerminalTabs,
  readStoredAgentDoneDesktopNotificationsEnabled,
  readStoredAgentDoneSoundEnabled,
  readStoredSidebarProjects,
  readStoredTheme,
  readStoredThemeColorMode,
  rememberStoredPromptDraft,
  rememberStoredTerminalTabs,
  safeLocalStorageGetItem,
  safeLocalStorageSetItem,
  machineLocalStorageGetItem,
  machineLocalStorageSetItem,
  agentListEntryKey,
} from "@/lib/smith/storage"
export type { StoredTerminalTabsState } from "@/lib/smith/storage"
export {
  APPLIED_THEME_CLASSES,
  SMITH_CODE_SHIKI_THEME,
  SMITH_DIFF_SHIKI_THEMES,
  SMITH_SHIKI_VARIABLE_DEFAULTS,
  THEME_COLOR_MODES,
  THEME_DEFINITIONS,
  THEME_FAMILIES,
  appliedThemeClass,
  appliedThemeClassColorMode,
  normalizeThemeColorMode,
  normalizeThemeFamily,
  customThemeFamilyCss,
  readCustomThemes,
  subscribeCustomThemes,
  themeColorModeLabel,
  themeColorScheme,
  themeFamilyDescription,
  themeFamilyFixedMode,
  themeFamilyKeywords,
  themeFamilyLabel,
  themeFamilySupportsColorMode,
} from "@/lib/smith/themes"
export type {
  ResolvedThemeMode,
  ThemeColorMode,
  ThemeFamily,
} from "@/lib/smith/themes"
export {
  buildItemsFromSync,
  createCompactionSummaryItem,
  createInitialAgentState,
  normalizePromptImage,
  previewUrlForImage,
  sameContextUsage,
} from "@/lib/smith/sync"
export { buildTree, flattenTree } from "@/lib/smith/tree"

export type StreamingBehavior = "followUp" | "steer"

export type PromptImage = {
  type?: "image"
  mimeType: string
  data: string
  previewUrl: string
}

export type AgentSummary = {
  path?: string
  id?: string
  cwd?: string
  name?: string
  title: string
  modified?: string
  streaming?: boolean
  unread?: boolean
}

export type ProjectState = {
  path: string
  totalCount: number
  revision: string
  /** Archived agents of the project with a running job. */
  archivedJobAgents?: number
}

export type PromptDraftTarget = {
  agentId?: string
  agentFile?: string
  cwd?: string
}

export type AgentEntryIdentity = {
  path?: string
  id?: string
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

export type UiRequest = {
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
  authDeviceCode?: string
  authManualAllowed?: boolean
  allowEmpty?: boolean
  notifyType?: "info" | "success" | "warning" | "error"
  /** Notify toasts with the same ID replace each other. */
  toastId?: string
  options?: Array<{ value: string; label?: string } | string>
  timeout?: number
}

type TextBlock = {
  type: "text"
  blockKey?: string
  renderKey?: string
  text: string
  isError?: boolean
  /**
   * The model wrote this text between tool calls, and the API sent it as a
   * thinking block with a summary of the text ("narration"). It shows as
   * text with a faint "summarized" label.
   */
  narration?: boolean
}

type ThinkingBlock = {
  type: "thinking"
  blockKey?: string
  renderKey?: string
  text: string
  summaryLabel?: string
  /** Wall-clock milliseconds when the thinking started to stream. */
  startedAt?: number
  /** When it ended. Absent while it streams. */
  endedAt?: number
}

export type ToolBlock = {
  type: "tool"
  blockKey?: string
  renderKey?: string
  callId?: string
  name?: string
  args?: unknown
  output: string
  details?: unknown
  /** Images in the tool result, for example from reading an image file. */
  images?: ConversationImage[]
  isError: boolean
  running: boolean
  /**
   * Wall-clock milliseconds when the model started to write the call. The
   * whole call, arguments and run, goes from here to `endedAt`.
   */
  callStartedAt?: number
  /** Wall-clock milliseconds when the call started to run. */
  startedAt?: number
  /** Wall-clock milliseconds when the result arrived. Absent while it runs. */
  endedAt?: number
}

/**
 * An image in the conversation. `url` is a server path on the machine of the
 * agent (give it to `machineApiUrl`), or a `data:` URL for a prompt that the
 * server has not saved yet.
 */
export type ConversationImage = {
  mimeType: string
  url: string
  /** Its size in pixels, so its space is there before it loads. */
  width?: number
  height?: number
}

type CompactionBlock = {
  type: "compaction"
  blockKey?: string
  renderKey?: string
  summary: string
  tokensBefore: number
  estimatedTokensAfter?: number
  /** Wall-clock milliseconds when the compaction started. */
  startedAt?: number
  /** When its summary was written. */
  endedAt?: number
}

export type AssistantBlock =
  | TextBlock
  | ThinkingBlock
  | ToolBlock
  | CompactionBlock

type UserItem = {
  kind: "user"
  itemKey?: string
  renderKey?: string
  pendingId?: string
  forkEntryId?: string
  text: string
  images: Array<ConversationImage>
  queued?: boolean
  streamingBehavior?: StreamingBehavior
  /**
   * Wall-clock milliseconds when the agent got the message. Older servers do
   * not send it.
   */
  receivedAt?: number
  /** When the work that this message reports on began; older servers: absent. */
  workStartedAt?: number
}

export type AssistantItem = {
  kind: "assistant"
  itemKey?: string
  renderKey?: string
  branchEntryId?: string
  blocks: Array<AssistantBlock>
  streaming?: boolean
  done?: boolean
  model?: ModelOption
  /** Wall-clock milliseconds when the response request started. */
  startedAt?: number
  /** Wall-clock milliseconds when the response and its tool calls ended. */
  endedAt?: number
}

export type ConversationItem = UserItem | AssistantItem

export type ConversationItemsPatch = {
  previousLength: number
  start: number
  deleteCount: number
  items: Array<ConversationItem>
}

export type ConversationDeltaOperation =
  | {
      op: "replaceItem"
      item: AssistantItem
    }
  | {
      op: "appendBlock"
      contentIndex: number
      blockKey: string
      blockType: "text" | "thinking"
      delta: string
    }
  | {
      op: "replaceBlock"
      contentIndex: number
      block: AssistantBlock
    }
  | {
      op: "updateTool"
      callId: string
      output?: string
      details?: unknown
      isError?: boolean
      running: boolean
    }

export type ConversationDeltaEvent = {
  type: "conversation_delta"
  agentId: string
  operations: Array<ConversationDeltaOperation>
}

export type AgentUiState = {
  statuses: Record<string, string>
  title?: string
  editorText?: string
  workingMessage?: string
}

export type AgentState = {
  connected: boolean
  replaying: boolean
  streaming: boolean
  compacting: boolean
  /** While it compacts: when the compaction started, if the server knows. */
  compactionStartedAt?: number
  draft: boolean
  messages: Array<MessagePayload>
  items: Array<ConversationItem>
  historyOffset: number
  historyTotalCount: number
  /**
   * Items [0, headItems.length) when the reader jumped to the first message
   * of a long conversation. `items` stays the live tail from
   * `historyOffset`; see `conversation-history-window.ts`.
   */
  headItems: Array<ConversationItem>
  /**
   * The page's key of the conversation view, when it is not the agent's:
   * the replacement of an edit keeps the view of the agent that it replaces
   * (see `user-message-edit.ts`). Not from the server.
   */
  scrollScope?: string
  agentId?: string
  agentKey?: string
  agentName?: string
  /** The agent is archived: it is not in the sidebar and takes no prompts. */
  archived?: boolean
  firstMessage: string
  agentFile?: string
  cwd?: string
  /** The sidebar project, when it is not `cwd` (worktree agents). */
  project?: string
  modified?: string
  model?: ModelOption
  thinkingLevel: string
  availableThinkingLevels: Array<string>
  availableModels: Array<ModelOption>
  availableSkills: Array<SkillOption>
  hideThinkingBlock: boolean
  contextUsage?: {
    tokens?: number | null
    contextWindow?: number
    percent?: number | null
    /** Tokens where a compaction starts that the turn waits for. */
    compactAt?: number
    /** Tokens where a compaction starts in the background. */
    backgroundAt?: number
    /** How many times the agent was compacted. */
    compactions?: number
    [key: string]: unknown
  }
  uiState: AgentUiState
  uiRequest?: UiRequest
}

type UnknownRecord = Record<string, unknown>

export type MessagePayload = UnknownRecord & {
  role?: unknown
  content?: unknown
  stopReason?: unknown
  errorMessage?: unknown
  queued?: unknown
  metadata?: UnknownRecord
  provider?: unknown
  model?: unknown
  streamingBehavior?: unknown
  deliverAs?: unknown
  summary?: unknown
  tokensBefore?: unknown
  estimatedTokensAfter?: unknown
  toolCallId?: unknown
  details?: unknown
  isError?: unknown
}

type PendingUserMessagePayload = UnknownRecord & {
  pendingId?: unknown
  text?: unknown
  images?: unknown
  queued?: unknown
  streamingBehavior?: unknown
}

export type StateSyncPayload = {
  type: "state_sync"
  activationRevision?: number
  agentKey?: string
  items?: Array<ConversationItem>
  itemsPatch?: ConversationItemsPatch
  messages?: Array<MessagePayload>
  pendingUserMessages?: Array<PendingUserMessagePayload>
  draft?: boolean
  streaming?: boolean
  compacting?: boolean
  compactionStartedAt?: number
  streamingMessage?: MessagePayload
  historyOffset?: number
  historyTotalCount?: number
  contextUsage?: AgentState["contextUsage"]
  hideThinkingBlock?: boolean
  model?: ModelOption
  thinkingLevel?: string
  availableThinkingLevels?: Array<string>
  availableModels?: Array<ModelOption>
  availableSkills?: Array<SkillOption>
  agentId?: string
  /** The agent that this agent replaces, after a tree move (an edit). */
  replaces?: string
  agentFile?: string
  agentName?: string
  /** Set only when the agent is archived. */
  archived?: boolean
  firstMessage?: string
  cwd?: string
  /**
   * The path that the tab sent for a new draft, when the server's real
   * path (`cwd`) is different, for example because of a symlink.
   */
  requestedCwd?: string
  project?: string
  modified?: string
  uiState?: AgentUiState & {
    /** Images to put in the composer, sent one time, for example after a fork. */
    editorImages?: Array<{ mimeType: string; data: string }>
  }
}

export type AgentsPayload = {
  type: "agents"
  projects?: Array<string>
  projectStates?: Array<ProjectState>
}

export type TreeNode = {
  streaming?: boolean
  entry: {
    id: string
    parentId?: string | null
    timestamp?: string
    type: string
    message?: {
      role?: string
      text?: string
      toolCalls?: Array<{ id?: string; name?: string; preview?: string }>
      stopReason?: string
      errorMessage?: string
      toolCallId?: string
      toolName?: string
      command?: string
    }
    customType?: string
    text?: string
    tokensBefore?: number
    summary?: string
    modelId?: string
    thinkingLevel?: string
    name?: string
    label?: string
  }
  label?: string
  labelTimestamp?: string
  children: Array<TreeNode>
}

export type FlatTreeNode = {
  id: string
  streaming?: boolean
  parentId?: string | null
  depth: number
  label?: string
  labelTimestamp?: string
  timestamp?: string
  type: string
  text: string
  role?: string
  node: TreeNode
}

export function getAgentTitle(summary?: Pick<AgentSummary, "title" | "name">) {
  if (summary?.title?.trim()) return summary.title.trim()
  if (summary?.name?.trim()) return summary.name.trim()
  return "New agent"
}
