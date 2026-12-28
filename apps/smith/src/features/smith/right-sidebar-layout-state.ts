/**
 * The live state of the desktop panes: the layout of the shown agent (the
 * conversation, the tools, and their sizes), and
 * short-lived requests to the tabs. The layout is the only truth of which
 * tab is where and which tab a pane shows. The phone layout has its own
 * state (phone-sidebar-state.ts), so neither changes the other.
 */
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
  /** Goes up by one when the file tree must scroll to the active file. */
  treeReveal: number
  /** The user asked for the terminal: it takes the keyboard focus. */
  terminalFocusRequested: boolean
  /**
   * What the screen showed before the shortcut of the terminal brought back
   * hidden panes. The shortcut then hides them again, not only the terminal.
   */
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

/**
 * Change the layout. When another file becomes the active file, the file
 * tree goes to a folder that has it.
 */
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

/**
 * Show a pane or a tab that the user asked for. The panes get their space
 * before the left sidebar.
 */
export function showPanes(
  store: DesktopSidebarStore,
  change: (layout: SidebarLayout) => SidebarLayout
) {
  batch(() => {
    focusShellSide("right")
    changeLayout(store, change)
    // Now it is not the terminal's shortcut that brought back the panes.
    setStoreField(store, "terminalReturn", null)
  })
}

/** Show a tab. What goes to the conversation calls this first. */
export function showTab(store: DesktopSidebarStore, item: TabRowItem) {
  changeLayout(store, (layout) => selectTab(layout, item))
}

/** The panes on the screen now. */
export function panesOnScreen(layout: SidebarLayout) {
  return shownPanes(layout, getShellLayout().rightShown)
}

export function isItemOnScreen(layout: SidebarLayout, item: string) {
  return panesOnScreen(layout).some((pane) => pane.shown === item)
}

/** Hide the panes beside the conversation. */
export function hideSidePanes(store: DesktopSidebarStore) {
  showPanes(store, showConversationAlone)
}

/**
 * Show a file in the file tree: in the Files tab when a pane shows it, or
 * when the tree does not fit next to the file; else next to the file.
 */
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

/** Show the Terminal tab and give it the keyboard focus. */
export function showTerminalTab(store: DesktopSidebarStore) {
  showPanes(store, showTerminal)
  setStoreField(store, "terminalFocusRequested", true)
}

/** Show or hide the terminal, for its shortcut. */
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

/** Whether the screen shows a file or the file tree. */
export function isFileOnScreen(layout: SidebarLayout) {
  return panesOnScreen(layout).some(
    ({ shown }) => shown === "files" || shown.startsWith("file:")
  )
}
