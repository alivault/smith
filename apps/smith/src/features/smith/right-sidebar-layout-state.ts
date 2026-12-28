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
  hideTerminal,
  isItemShown,
  layoutPanes,
  openTab,
  paneOfItem,
  selectTab,
  setPaneTree,
  showTerminal,
  type SidebarLayout,
} from "@/features/smith/right-sidebar-layout"
import { fileTabRowItem } from "@/features/smith/tab-row"
import {
  setStoreState,
  type SmithStore,
} from "@/features/smith/tanstack-store-utils"
import { followFile } from "@/lib/smith/file-tree-nav"

export type DesktopSidebarState = {
  layout: SidebarLayout
  /** Goes up by one when the file tree must scroll to the active file. */
  treeReveal: number
  /** The user asked for the terminal: it takes the keyboard focus. */
  terminalFocusRequested: boolean
  /** The shortcut of the terminal opened the sidebar, so it closes it too. */
  terminalOpenedSidebar: boolean
}

export type DesktopSidebarStore = SmithStore<DesktopSidebarState>

export function createDesktopSidebarState(): DesktopSidebarState {
  return {
    layout: createLayout(),
    treeReveal: 0,
    terminalFocusRequested: false,
    terminalOpenedSidebar: false,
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
export function showTerminalTab(
  store: DesktopSidebarStore,
  { openedSidebar = false } = {}
) {
  changeLayout(store, showTerminal)
  setStoreState(store, (state) => ({
    ...state,
    terminalFocusRequested: true,
    terminalOpenedSidebar: openedSidebar,
  }))
}

/**
 * Show or hide the terminal, for its shortcut. The caller opens and closes
 * the sidebar.
 */
export function toggleTerminalTab(
  store: DesktopSidebarStore,
  {
    sidebarShown,
    setSidebarOpen,
  }: { sidebarShown: boolean; setSidebarOpen: (open: boolean) => void }
) {
  const { layout, terminalOpenedSidebar } = store.state
  if (!sidebarShown || !isItemShown(layout, "terminal")) {
    if (!sidebarShown) setSidebarOpen(true)
    showTerminalTab(store, { openedSidebar: !sidebarShown })
  } else if (terminalOpenedSidebar) {
    setSidebarOpen(false)
  } else {
    changeLayout(store, hideTerminal)
  }
}

/** Whether a pane shows a file or the file tree. */
export function isFileShown(layout: SidebarLayout) {
  return layoutPanes(layout.root).some(
    ({ shown }) => shown === "files" || shown?.startsWith("file:")
  )
}
