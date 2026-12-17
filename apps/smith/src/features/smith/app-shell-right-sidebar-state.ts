import type { RightSidebarTabValue } from "@/features/smith/right-sidebar-types"
import {
  setStoreField,
  setStoreState,
  type SmithStore,
} from "@/features/smith/tanstack-store-utils"
import {
  paneOfTab,
  readLastRightSidebarChoice,
} from "@/features/smith/right-sidebar-agent-state"
import { followFile, type FileTreeHistory } from "@/lib/smith/file-tree-nav"

export type OpenFileViewTabOptions = { pin?: boolean }

export type AppShellRightSidebarState = {
  activeTab: RightSidebarTabValue
  /** The shown commit diff tab (the tabs are in the right sidebar). */
  activeCommitDiffKey: string
  fileActivePath: string
  filePreviewPath: string
  fileTabs: Array<string>
  fileTreeCollapsed: boolean
  /** The folders of the file tree; null while it shows the agent's folder. */
  fileTreeHistory: FileTreeHistory | null
  /** Goes up by one when the tree must scroll to the open file. */
  fileTreeReveal: number
}

export function setRightSidebarActiveTab(
  store: SmithStore<AppShellRightSidebarState>,
  tab: RightSidebarTabValue
) {
  setStoreField(store, "activeTab", tab)
}

/**
 * The sidebar of the last choice. On the desktop, the agent's choice
 * replaces it before the first paint (use-right-sidebar-agent-state.ts).
 */
export function createInitialRightSidebarState(): AppShellRightSidebarState {
  const pane = paneOfTab(readLastRightSidebarChoice().tab)
  return {
    // A commit diff tab does not last after a reload.
    activeTab: pane === "commit-diff" ? "review" : pane,
    activeCommitDiffKey: "",
    fileActivePath: "",
    filePreviewPath: "",
    fileTabs: [],
    fileTreeCollapsed: false,
    fileTreeHistory: null,
    fileTreeReveal: 0,
  }
}

/** Set the folder history of the file tree. */
export function setRightSidebarFileTreeHistory(
  store: SmithStore<AppShellRightSidebarState>,
  history: FileTreeHistory | null
) {
  setStoreField(store, "fileTreeHistory", history)
}

/**
 * Show a file in the tree: the tree moves to the file's folder when the
 * file is not in the tree's folder, shows, and scrolls to the file.
 */
export function revealRightSidebarFileInTree(
  store: SmithStore<AppShellRightSidebarState>,
  cwd: string,
  path: string
) {
  if (!path) return
  setStoreState(store, (state) => ({
    ...state,
    fileTreeHistory: followFile(state.fileTreeHistory, cwd, path),
    fileTreeCollapsed: false,
    fileTreeReveal: state.fileTreeReveal + 1,
  }))
}

export function selectRightSidebarVisibleFileTabs(
  state: AppShellRightSidebarState
) {
  return state.filePreviewPath &&
    !state.fileTabs.includes(state.filePreviewPath)
    ? [...state.fileTabs, state.filePreviewPath]
    : state.fileTabs
}

export function selectRightSidebarHasVisibleFiles(
  state: AppShellRightSidebarState
) {
  return selectRightSidebarVisibleFileTabs(state).length > 0
}

export function openRightSidebarFile(
  store: SmithStore<AppShellRightSidebarState>,
  path: string,
  options?: OpenFileViewTabOptions
) {
  if (!path) return

  setStoreState(store, (state) => {
    // Only an explicit pin (a double-click, as in VS Code) keeps a
    // preview tab. Opening the preview file again does not pin it.
    const shouldPin = Boolean(options?.pin) || state.fileTabs.includes(path)
    const fileTabs = shouldPin
      ? state.fileTabs.includes(path)
        ? state.fileTabs
        : [...state.fileTabs, path]
      : state.fileTabs
    const filePreviewPath = shouldPin
      ? state.filePreviewPath === path
        ? ""
        : state.filePreviewPath
      : path

    return {
      ...state,
      activeTab: "files" as RightSidebarTabValue,
      fileActivePath: path,
      filePreviewPath,
      fileTabs,
      // The file tree stays open next to the file when the first file
      // opens. After that, keep the user's choice.
      fileTreeCollapsed: selectRightSidebarHasVisibleFiles(state)
        ? state.fileTreeCollapsed
        : false,
    }
  })
}

/** Make the preview tab of `path` a pinned tab. Do not change the shown tab. */
export function pinRightSidebarFile(
  store: SmithStore<AppShellRightSidebarState>,
  path: string
) {
  setStoreState(store, (state) =>
    state.filePreviewPath !== path
      ? state
      : {
          ...state,
          filePreviewPath: "",
          fileTabs: state.fileTabs.includes(path)
            ? state.fileTabs
            : [...state.fileTabs, path],
        }
  )
}

export function closeRightSidebarFile(
  store: SmithStore<AppShellRightSidebarState>,
  path: string
) {
  setStoreState(store, (state) => {
    const visibleTabs = selectRightSidebarVisibleFileTabs(state)
    const index = visibleTabs.indexOf(path)
    const fileTabs = state.fileTabs.filter((tab) => tab !== path)
    const filePreviewPath =
      state.filePreviewPath === path ? "" : state.filePreviewPath
    const nextVisibleTabs =
      filePreviewPath && !fileTabs.includes(filePreviewPath)
        ? [...fileTabs, filePreviewPath]
        : fileTabs
    const fileActivePath =
      state.fileActivePath === path
        ? nextVisibleTabs[Math.max(0, index - 1)] || nextVisibleTabs[0] || ""
        : state.fileActivePath

    return {
      ...state,
      fileActivePath,
      filePreviewPath,
      fileTabs,
    }
  })
}

export function closeOtherRightSidebarFiles(
  store: SmithStore<AppShellRightSidebarState>,
  path: string
) {
  setStoreState(store, (state) => {
    const pinned = state.fileTabs.includes(path) ? [path] : []
    return {
      ...state,
      fileActivePath: path,
      filePreviewPath: pinned.length === 0 ? path : "",
      fileTabs: pinned,
    }
  })
}

export function closeRightSidebarFilesToRight(
  store: SmithStore<AppShellRightSidebarState>,
  path: string
) {
  setStoreState(store, (state) => {
    const visibleTabs = selectRightSidebarVisibleFileTabs(state)
    const index = visibleTabs.indexOf(path)
    if (index < 0) return state

    const keep = new Set(visibleTabs.slice(0, index + 1))
    const fileTabs = state.fileTabs.filter((tab) => keep.has(tab))
    const filePreviewPath = keep.has(state.filePreviewPath)
      ? state.filePreviewPath
      : ""
    const nextVisibleTabs =
      filePreviewPath && !fileTabs.includes(filePreviewPath)
        ? [...fileTabs, filePreviewPath]
        : fileTabs

    return {
      ...state,
      fileActivePath: nextVisibleTabs.includes(state.fileActivePath)
        ? state.fileActivePath
        : path,
      filePreviewPath,
      fileTabs,
    }
  })
}

export function closeAllRightSidebarFiles(
  store: SmithStore<AppShellRightSidebarState>
) {
  setStoreState(store, (state) => ({
    ...state,
    fileActivePath: "",
    filePreviewPath: "",
    fileTabs: [],
  }))
}

export function reorderRightSidebarFiles(
  store: SmithStore<AppShellRightSidebarState>,
  paths: Array<string>
) {
  const uniquePaths = paths.filter(
    (path, index) => path && paths.indexOf(path) === index
  )
  if (uniquePaths.length === 0) return

  setStoreState(store, (state) => ({
    ...state,
    fileActivePath: uniquePaths.includes(state.fileActivePath)
      ? state.fileActivePath
      : uniquePaths[0] || "",
    filePreviewPath: "",
    fileTabs: uniquePaths,
  }))
}
