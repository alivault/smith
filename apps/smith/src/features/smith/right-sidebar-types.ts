import type { ComposerDiffLineComment } from "@/features/smith/app-shell-composer-state"
import type { GitCommitDiffMode, GitStatusSummary } from "@/lib/smith/api"
import type { FileTreeHistory } from "@/lib/smith/file-tree-nav"
import type { MobileView } from "@/features/smith/tab-row"

export type GitStatusValue = GitStatusSummary | null
export type GitRemoteAction = "push" | "force-push" | "pull"
export type OpenProjectFileOptions = { pin?: boolean }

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
  | "agent"
  | "browser"
  | "issues"
  | "linear"
  | RightSidebarPluginTabId

export type RightSidebarProps = {
  viewerContextId: string
  cwd?: string
  /** The selected agent; absent for a draft. */
  agentId?: string
  /** The model of the draft, as `provider/id`, for the system prompt preview. */
  draftModel?: string
  active: boolean
  activeFilePath?: string
  activeTab?: RightSidebarTabValue
  /** The shown commit diff tab. */
  activeCommitDiffKey?: string
  diffLineComments?: Array<ComposerDiffLineComment>
  fileTabs?: Array<string>
  filePreviewPath?: string
  fileTreeCollapsed?: boolean
  /** The folders of the file tree; null shows the agent's folder. */
  fileTreeHistory?: FileTreeHistory | null
  /** Goes up by one to scroll the file tree to the open file. */
  fileTreeReveal?: number
  onActiveFileChange?: (path: string) => void
  onActiveTabChange?: (tab: RightSidebarTabValue) => void
  onActiveCommitDiffChange?: (key: string) => void
  onAddDiffLineComment?: (
    comment: Omit<ComposerDiffLineComment, "cwd" | "id">
  ) => void
  onCloseAllFiles?: () => void
  onCloseFile?: (path: string) => void
  onCloseFilesToRight?: (path: string) => void
  onCloseOtherFiles?: (path: string) => void
  onFileTreeCollapsedChange?: (collapsed: boolean) => void
  onFileTreeHistoryChange?: (history: FileTreeHistory | null) => void
  /** Show a file in the file tree (Reveal in Tree). */
  onRevealFileInTree?: (path: string) => void
  onOpenFile?: (path: string, options?: OpenProjectFileOptions) => void
  onReorderFiles?: (paths: Array<string>) => void
  showToolbar?: boolean
  /**
   * The mobile layout has one tab row for the page. The strip of the sidebar
   * draws its tabs into `slot`, an element of that row. `view` is the view
   * that the page shows; the sidebar is the "git" view.
   */
  tabRow?: {
    slot: HTMLElement | null
    view: string
    onViewChange: (view: MobileView) => void
  }
}

export type GitScopedProps = RightSidebarProps

export type GitCommitDialogControllerHandle = {
  open: () => void
  close: () => void
  isOpen: () => boolean
}
