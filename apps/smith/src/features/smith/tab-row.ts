import {
  isPluginRightSidebarTab,
  type RightSidebarTabValue,
  type SidebarDocument,
} from "@/features/smith/right-sidebar-types"

/**
 * The tabs of the right sidebar's strip and of the one tab row of the
 * mobile layout.
 *
 * The mobile layout has two states: the view of the page (`currentTab` of
 * the app shell) and the tab of the right sidebar, with its active file and
 * document. The row shows one selection made from both. This module maps
 * the two states to the selected item, and a tap on an item back to them.
 * No state lives here.
 */

/** The top-level views of the mobile layout (`currentTab`). */
export type MobileView = "conversation" | "git" | "browser" | "terminal"

/** A pane of the right sidebar that has a tab of its own. */
export type SidebarPane = Exclude<RightSidebarTabValue, "document">

/**
 * An item of the row. A pane has the name of its sidebar tab ("issues" is
 * GitHub, "plugin:…" is a tab of a plugin). The desktop strip has the same
 * items without "conversation".
 */
export type TabRowItem =
  | "conversation"
  | "terminal"
  | SidebarPane
  | `file:${string}`
  | `document:${string}`

/** A tab of the desktop sidebar: a tool, a file, or a document. */
export type SidebarTabItem = Exclude<TabRowItem, "conversation">

const TOOL_TABS = new Set<string>([
  "files",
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
    documentIdOfTabRowItem(value) !== ""
  )
}

export type SidebarSelection = {
  sidebarTab: RightSidebarTabValue
  activeFilePath: string
  activeDocumentId: string
}

/** What a tap on an item changes. An absent field stays as it is. */
export type TabRowChange = {
  view?: MobileView
  sidebarTab?: RightSidebarTabValue
  activeFilePath?: string
  activeDocumentId?: string
}

export type TabRowActions = {
  setView?: (view: MobileView) => void
  setSidebarTab: (tab: RightSidebarTabValue) => void
  setActiveFile?: (path: string) => void
  setActiveDocument?: (id: string) => void
}

export function fileTabRowItem(path: string): SidebarTabItem {
  return `file:${path}`
}

/** The name of a document among all kinds. */
export function sidebarDocumentId({
  kind,
  key,
}: Pick<SidebarDocument, "kind" | "key">) {
  return `${kind}:${key}`
}

export function documentTabRowItem(id: string): SidebarTabItem {
  return `document:${id}`
}

/** The path of a file item, or "" for another item. */
export function filePathOfTabRowItem(item: string) {
  return item.startsWith("file:") ? item.slice("file:".length) : ""
}

/** The ID of a document item, or "" for another item. */
export function documentIdOfTabRowItem(item: string) {
  return item.startsWith("document:") ? item.slice("document:".length) : ""
}

/** The selected item of the sidebar's strip (the desktop layout). */
export function selectedSidebarItem({
  sidebarTab,
  activeFilePath,
  activeDocumentId,
}: SidebarSelection): TabRowItem {
  if (sidebarTab === "files") {
    return activeFilePath ? fileTabRowItem(activeFilePath) : "files"
  }
  if (sidebarTab === "document") return documentTabRowItem(activeDocumentId)
  return sidebarTab
}

/** The selected item of the mobile row. */
export function selectedTabRowItem({
  view,
  ...sidebar
}: SidebarSelection & { view: string }): TabRowItem {
  if (view === "git") return selectedSidebarItem(sidebar)
  return view === "browser" || view === "terminal" ? view : "conversation"
}

/** What a tap on an item of the sidebar's strip changes (the desktop layout). */
export function sidebarItemChange(item: TabRowItem): TabRowChange {
  const filePath = filePathOfTabRowItem(item)
  if (filePath) return { sidebarTab: "files", activeFilePath: filePath }
  const documentId = documentIdOfTabRowItem(item)
  if (documentId)
    return { sidebarTab: "document", activeDocumentId: documentId }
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
  if (change.activeDocumentId !== undefined) {
    actions.setActiveDocument?.(change.activeDocumentId)
  }
  if (change.sidebarTab !== undefined) actions.setSidebarTab(change.sidebarTab)
  if (change.view !== undefined) actions.setView?.(change.view)
}

/** A tap on an item of the mobile row. */
export function selectTabRowItem(item: TabRowItem, actions: TabRowActions) {
  applyTabRowChange(tabRowItemChange(item), actions)
}
