import type { GitCommitDiffMode, GitStatusSummary } from "@/lib/smith/api"

export type GitStatusValue = GitStatusSummary | null
export type GitRemoteAction = "push" | "force-push" | "pull"
export type OpenProjectFileOptions = {
  /** Keep the tab when another file opens. */
  pin?: boolean
  /** The pane of the desktop sidebar for a new tab. */
  paneId?: string
}

export type GitCommitDiffTab = {
  key: string
  commit: string
  shortHash: string
  title: string
  mode: GitCommitDiffMode
  path?: string
  previousPath?: string
  leftRevisionLabel?: string
  rightRevisionLabel?: string
}

export type GitCommitDiffTabRequest = {
  commit: string
  shortHash: string
  subject: string
  mode: GitCommitDiffMode
  path?: string
  previousPath?: string
  leftRevisionLabel?: string
  rightRevisionLabel?: string
}

/** A right-sidebar tab contributed by a web plugin. */
export type RightSidebarPluginTabId = `plugin:${string}`

export function isPluginRightSidebarTab(
  value: unknown
): value is RightSidebarPluginTabId {
  return (
    typeof value === "string" && /^plugin:[a-z0-9][a-z0-9._:-]*$/i.test(value)
  )
}

export type RightSidebarTabValue =
  | "files"
  | "review"
  | "history"
  | "commit-diff"
  | "browser"
  | "issues"
  | "linear"
  | RightSidebarPluginTabId

/** What each tab of the sidebar gets. */
export type RightSidebarProps = {
  viewerContextId: string
  cwd?: string
  /** The selected agent; absent for a draft. */
  agentId?: string
  /** The model of the draft, as `provider/id`, for the system prompt preview. */
  draftModel?: string
  /** The tab shows: its pane shows it, and the sidebar is open. */
  active: boolean
  onOpenFile?: (path: string, options?: OpenProjectFileOptions) => void
}

export type GitScopedProps = RightSidebarProps

export type GitCommitDialogControllerHandle = {
  open: () => void
  close: () => void
  isOpen: () => boolean
}
