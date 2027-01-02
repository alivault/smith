import {
  isPluginRightSidebarTab,
  type RightSidebarTabValue,
  type SidebarDocument,
} from "@/features/smith/right-sidebar-types"

export type MobileView = "conversation" | "git" | "browser" | "terminal"

export type SidebarPane = Exclude<RightSidebarTabValue, "document">

export type TabRowItem =
  | "conversation"
  | "terminal"
  | SidebarPane
  | `file:${string}`
  | `document:${string}`

export type SidebarTabItem = Exclude<TabRowItem, "conversation">

const TOOL_TABS = new Set<string>([
  "files",
  "browser",
  "terminal",
  "issues",
  "linear",
])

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

export function sidebarDocumentId({
  kind,
  key,
}: Pick<SidebarDocument, "kind" | "key">) {
  return `${kind}:${key}`
}

export function documentTabRowItem(id: string): SidebarTabItem {
  return `document:${id}`
}

export function filePathOfTabRowItem(item: string) {
  return item.startsWith("file:") ? item.slice("file:".length) : ""
}

export function documentIdOfTabRowItem(item: string) {
  return item.startsWith("document:") ? item.slice("document:".length) : ""
}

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

export function selectedTabRowItem({
  view,
  ...sidebar
}: SidebarSelection & { view: string }): TabRowItem {
  if (view === "git") return selectedSidebarItem(sidebar)
  return view === "browser" || view === "terminal" ? view : "conversation"
}

export function sidebarItemChange(item: TabRowItem): TabRowChange {
  const filePath = filePathOfTabRowItem(item)
  if (filePath) return { sidebarTab: "files", activeFilePath: filePath }
  const documentId = documentIdOfTabRowItem(item)
  if (documentId)
    return { sidebarTab: "document", activeDocumentId: documentId }
  if (item === "files") return { sidebarTab: "files", activeFilePath: "" }
  if (item === "conversation" || item === "terminal") return {}
  return { sidebarTab: item as SidebarPane }
}

export function tabRowItemChange(item: TabRowItem): TabRowChange {
  if (item === "conversation" || item === "terminal" || item === "browser") {
    return { view: item }
  }
  return { view: "git", ...sidebarItemChange(item) }
}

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

export function selectTabRowItem(item: TabRowItem, actions: TabRowActions) {
  applyTabRowChange(tabRowItemChange(item), actions)
}
