import {
  isPluginRightSidebarTab,
  type RightSidebarTabValue,
} from "@/features/smith/right-sidebar-types"

/**
 * The tabs of the right sidebar's strip and of the one tab row of the
 * mobile layout.
 *
 * The mobile layout has two states: the view of the page (`currentTab` of
 * the app shell) and the tab of the right sidebar, with its active file and
 * commit diff. The row shows one selection made from both. This module maps
 * the two states to the selected item, and a tap on an item back to them.
 * No state lives here.
 */

/** The top-level views of the mobile layout (`currentTab`). */
export type MobileView = "conversation" | "git" | "browser" | "terminal"

/** A pane of the right sidebar that has a tab of its own. */
export type SidebarPane = Exclude<RightSidebarTabValue, "commit-diff">

/**
 * An item of the row. A pane has the name of its sidebar tab ("review" is
 * Changes, "issues" is GitHub). The desktop strip has the same items
 * without "conversation" and "terminal".
 */
export type TabRowItem =
  | "conversation"
  | "terminal"
  | SidebarPane
  | `file:${string}`
  | `commit-diff:${string}`

/** A tab of the desktop sidebar: a tool, a file, or a commit diff. */
export type SidebarTabItem = Exclude<TabRowItem, "conversation">

const TOOL_TABS = new Set<string>([
  "files",
  "review",
  "history",
  "browser",
  "terminal",
  "issues",
  "linear",
])

/** Whether a stored value names a tab of the sidebar. */
export function isSidebarTabItem(value: unknown): value is SidebarTabItem {
  if (typeof value !== "string") return false
  return (
    TOOL_TABS.has(value) ||
    isPluginRightSidebarTab(value) ||
    filePathOfTabRowItem(value) !== "" ||
    commitDiffKeyOfTabRowItem(value) !== ""
  )
}

export type SidebarSelection = {
  sidebarTab: RightSidebarTabValue
  activeFilePath: string
  activeCommitDiffKey: string
}

/** What a tap on an item changes. An absent field stays as it is. */
export type TabRowChange = {
  view?: MobileView
  sidebarTab?: RightSidebarTabValue
  activeFilePath?: string
  activeCommitDiffKey?: string
}

export type TabRowActions = {
  setView?: (view: MobileView) => void
  setSidebarTab: (tab: RightSidebarTabValue) => void
  setActiveFile?: (path: string) => void
  setActiveCommitDiff?: (key: string) => void
}

export function fileTabRowItem(path: string): SidebarTabItem {
  return `file:${path}`
}

export function commitDiffTabRowItem(key: string): SidebarTabItem {
  return `commit-diff:${key}`
}

/** The path of a file item, or "" for another item. */
export function filePathOfTabRowItem(item: string) {
  return item.startsWith("file:") ? item.slice("file:".length) : ""
}

/** The key of a commit diff item, or "" for another item. */
export function commitDiffKeyOfTabRowItem(item: string) {
  return item.startsWith("commit-diff:")
    ? item.slice("commit-diff:".length)
    : ""
}

/**
 * The sidebar tab that the git view of the mobile layout shows. There the
 * browser is a view of its own, so a stored "browser" tab (from the desktop
 * layout) shows Changes.
 */
export function mobileSidebarTab(
  tab: RightSidebarTabValue
): RightSidebarTabValue {
  return tab === "browser" ? "review" : tab
}

/** The selected item of the sidebar's strip (the desktop layout). */
export function selectedSidebarItem({
  sidebarTab,
  activeFilePath,
  activeCommitDiffKey,
}: SidebarSelection): TabRowItem {
  if (sidebarTab === "files") {
    return activeFilePath ? fileTabRowItem(activeFilePath) : "files"
  }
  if (sidebarTab === "commit-diff") {
    return commitDiffTabRowItem(activeCommitDiffKey)
  }
  return sidebarTab
}

/** The selected item of the mobile row. */
export function selectedTabRowItem({
  view,
  ...sidebar
}: SidebarSelection & { view: string }): TabRowItem {
  if (view === "git") {
    return selectedSidebarItem({
      ...sidebar,
      sidebarTab: mobileSidebarTab(sidebar.sidebarTab),
    })
  }
  return view === "browser" || view === "terminal" ? view : "conversation"
}

/** What a tap on an item of the sidebar's strip changes (the desktop layout). */
export function sidebarItemChange(item: TabRowItem): TabRowChange {
  const filePath = filePathOfTabRowItem(item)
  if (filePath) return { sidebarTab: "files", activeFilePath: filePath }
  if (item.startsWith("commit-diff:")) {
    return {
      sidebarTab: "commit-diff",
      activeCommitDiffKey: commitDiffKeyOfTabRowItem(item),
    }
  }
  // The Files tab is the file tree: no file is active.
  if (item === "files") return { sidebarTab: "files", activeFilePath: "" }
  if (item === "conversation" || item === "terminal") return {}
  return { sidebarTab: item as SidebarPane }
}

/** What a tap on an item of the mobile row changes. */
export function tabRowItemChange(item: TabRowItem): TabRowChange {
  // These are views of their own. The sidebar keeps its tab.
  if (item === "conversation" || item === "terminal" || item === "browser") {
    return { view: item }
  }
  return { view: "git", ...sidebarItemChange(item) }
}

/** Write a change to the stores. */
export function applyTabRowChange(
  change: TabRowChange,
  actions: TabRowActions
) {
  if (change.activeFilePath !== undefined) {
    actions.setActiveFile?.(change.activeFilePath)
  }
  if (change.activeCommitDiffKey !== undefined) {
    actions.setActiveCommitDiff?.(change.activeCommitDiffKey)
  }
  if (change.sidebarTab !== undefined) actions.setSidebarTab(change.sidebarTab)
  if (change.view !== undefined) actions.setView?.(change.view)
}

/** A tap on an item of the mobile row. */
export function selectTabRowItem(item: TabRowItem, actions: TabRowActions) {
  applyTabRowChange(tabRowItemChange(item), actions)
}
