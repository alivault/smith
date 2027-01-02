import type { GitCommitDiffMode, GitStatusSummary } from "@/lib/smith/api"

export type GitStatusValue = GitStatusSummary | null
export type GitRemoteAction = "push" | "force-push" | "pull"
export type OpenProjectFileOptions = {
  pin?: boolean
  paneId?: string
}

export type SidebarDocument = {
  kind: string
  key: string
  title: string
  data: Readonly<Record<string, unknown>>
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
  | "document"
  | "browser"
  | "issues"
  | "linear"
  | RightSidebarPluginTabId

export type RightSidebarProps = {
  viewerContextId: string
  cwd?: string
  agentId?: string
  draftModel?: string
  active: boolean
  onOpenFile?: (path: string, options?: OpenProjectFileOptions) => void
}

export type GitScopedProps = RightSidebarProps

export type GitCommitDialogControllerHandle = {
  open: () => void
  close: () => void
  isOpen: () => boolean
}
