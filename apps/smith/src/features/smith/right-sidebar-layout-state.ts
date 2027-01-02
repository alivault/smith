import {
  activeFileOf,
  createLayout,
  expandPane,
  focusPane,
  hideTerminal,
  isItemShown,
  layoutPanes,
  openTab,
  paneOfItem,
  selectTab,
  setPaneTree,
  showConversationAlone,
  shownPanes,
  showTerminal,
  type SidebarLayout,
} from "@/features/smith/right-sidebar-layout"
import { fileTabRowItem, type TabRowItem } from "@/features/smith/tab-row"
import {
  batch,
  setStoreField,
  setStoreState,
  type SmithStore,
} from "@/features/smith/tanstack-store-utils"
import { focusShellSide, getShellLayout } from "@/hooks/use-shell-layout"
import { followFile } from "@/lib/smith/file-tree-nav"

export type DesktopSidebarState = {
  layout: SidebarLayout
  treeReveal: number
  terminalFocusRequested: boolean
  terminalReturn: { expanded?: string; focus: string } | null
}

export type DesktopSidebarStore = SmithStore<DesktopSidebarState>

export function createDesktopSidebarState(): DesktopSidebarState {
  return {
    layout: createLayout(),
    treeReveal: 0,
    terminalFocusRequested: false,
    terminalReturn: null,
  }
}

export function changeLayout(
  store: DesktopSidebarStore,
  change: (layout: SidebarLayout) => SidebarLayout
) {
  setStoreState(store, (state) => {
    const next = change(state.layout)
    if (next === state.layout) return state
    const file = activeFileOf(next)
    const follows = file && next.cwd && file !== activeFileOf(state.layout)
    const treeHistory = follows
      ? followFile(next.treeHistory, next.cwd, file)
      : next.treeHistory
    return {
      ...state,
      layout:
        treeHistory === next.treeHistory ? next : { ...next, treeHistory },
    }
  })
}

export function showPanes(
  store: DesktopSidebarStore,
  change: (layout: SidebarLayout) => SidebarLayout
) {
  batch(() => {
    focusShellSide("right")
    changeLayout(store, change)
    setStoreField(store, "terminalReturn", null)
  })
}

export function showTab(store: DesktopSidebarStore, item: TabRowItem) {
  changeLayout(store, (layout) => selectTab(layout, item))
}

export function panesOnScreen(layout: SidebarLayout) {
  return shownPanes(layout, getShellLayout().rightShown)
}

export function isItemOnScreen(layout: SidebarLayout, item: string) {
  return panesOnScreen(layout).some((pane) => pane.shown === item)
}

export function hideSidePanes(store: DesktopSidebarStore) {
  showPanes(store, showConversationAlone)
}

export function revealFileInTree(
  store: DesktopSidebarStore,
  path: string,
  treeFitsNextToFile: boolean
) {
  const item = fileTabRowItem(path)
  changeLayout(store, (layout) => {
    const selected = selectTab(layout, item)
    const pane = paneOfItem(selected, item)
    const next = isItemShown(selected, "files")
      ? selected
      : pane && treeFitsNextToFile
        ? setPaneTree(selected, pane.id, true)
        : openTab(selected, "files", { paneId: pane?.id })
    return {
      ...next,
      treeHistory: followFile(next.treeHistory, next.cwd, path),
    }
  })
  setStoreState(store, (state) => ({
    ...state,
    treeReveal: state.treeReveal + 1,
  }))
}

export function showTerminalTab(store: DesktopSidebarStore) {
  showPanes(store, showTerminal)
  setStoreField(store, "terminalFocusRequested", true)
}

export function toggleTerminalTab(store: DesktopSidebarStore) {
  const { layout, terminalReturn } = store.state
  if (!isItemOnScreen(layout, "terminal")) {
    const hidden =
      panesOnScreen(layout).length < layoutPanes(layout.root).length
    showTerminalTab(store)
    if (hidden)
      setStoreField(store, "terminalReturn", {
        expanded: layout.expanded,
        focus: layout.focus[0],
      })
    return
  }
  changeLayout(store, (current) => {
    if (!terminalReturn) return hideTerminal(current)
    const { expanded, focus } = terminalReturn
    const next = focusPane(current, focus)
    return expanded ? expandPane(next, expanded) : next
  })
  setStoreField(store, "terminalReturn", null)
}

export function isFileOnScreen(layout: SidebarLayout) {
  return panesOnScreen(layout).some(
    ({ shown }) => shown === "files" || shown.startsWith("file:")
  )
}
