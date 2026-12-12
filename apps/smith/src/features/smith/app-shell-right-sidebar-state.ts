import type {
  GitCommitDiffTab,
  RightSidebarTabValue,
} from "@/features/smith/right-sidebar-types"
import {
  setStoreField,
  setStoreState,
  type SmithStore,
} from "@/features/smith/tanstack-store-utils"
import {
  RIGHT_SIDEBAR_ACTIVE_TAB_STORAGE_KEY,
  safeLocalStorageGetItem,
  safeLocalStorageSetItem,
} from "@/lib/smith"
import { followFile, type FileTreeHistory } from "@/lib/smith/file-tree-nav"

export type OpenFileViewTabOptions = {
  pin?: boolean
  /**
   * Do not change the tab of the right sidebar: the file shows in the file
   * column, not in the sidebar.
   */
  keepTab?: boolean
}

/** The kind of tab that the file viewer shows: a file or a commit diff. */
export type FileViewerKind = "file" | "commit-diff"

export type AppShellRightSidebarState = {
  activeTab: RightSidebarTabValue
  /** The open commit diffs. They share the tab strip with the file tabs. */
  commitDiffTabs: Array<GitCommitDiffTab>
  activeCommitDiffKey: string
  /** What the file column shows: the active file or the active commit diff. */
  viewerKind: FileViewerKind
  fileActivePath: string
  filePreviewPath: string
  fileTabs: Array<string>
  fileTreeCollapsed: boolean
  /** The folders of the file tree; null while it shows the agent's folder. */
  fileTreeHistory: FileTreeHistory | null
  /** Goes up by one when the tree must scroll to the open file. */
  fileTreeReveal: number
}

function readStoredRightSidebarActiveTab(): RightSidebarTabValue {
  const stored = safeLocalStorageGetItem(RIGHT_SIDEBAR_ACTIVE_TAB_STORAGE_KEY)
  return stored === "files" ||
    stored === "review" ||
    stored === "agent" ||
    stored === "browser" ||
    stored === "issues"
    ? stored
    : "review"
}

function storeRightSidebarActiveTab(tab: RightSidebarTabValue) {
  if (tab === "commit-diff" || tab === "history") return
  safeLocalStorageSetItem(RIGHT_SIDEBAR_ACTIVE_TAB_STORAGE_KEY, tab)
}

export function setRightSidebarActiveTab(
  store: SmithStore<AppShellRightSidebarState>,
  tab: RightSidebarTabValue
) {
  setStoreField(store, "activeTab", tab)
  storeRightSidebarActiveTab(tab)
}

export function createInitialRightSidebarState(): AppShellRightSidebarState {
  return {
    activeTab: readStoredRightSidebarActiveTab(),
    commitDiffTabs: [],
    activeCommitDiffKey: "",
    viewerKind: "file",
    fileActivePath: "",
    filePreviewPath: "",
    fileTabs: [],
    fileTreeCollapsed: true,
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
  setStoreState(store, (state): AppShellRightSidebarState => ({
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

/** Whether a file tab or a commit diff tab is open. */
export function selectRightSidebarHasViewerTabs(
  state: AppShellRightSidebarState
) {
  return (
    selectRightSidebarHasVisibleFiles(state) || state.commitDiffTabs.length > 0
  )
}

/**
 * What the file viewer shows. The chosen kind when it has a tab, else the
 * other kind.
 */
export function selectRightSidebarViewerKind(
  state: AppShellRightSidebarState
): FileViewerKind {
  const hasFiles = selectRightSidebarHasVisibleFiles(state)
  const hasDiffs = state.commitDiffTabs.length > 0
  if (state.viewerKind === "commit-diff")
    return hasDiffs || !hasFiles ? "commit-diff" : "file"
  return hasFiles || !hasDiffs ? "file" : "commit-diff"
}

/** Show a file tab or a commit diff tab in the file viewer. */
export function setRightSidebarViewerKind(
  store: SmithStore<AppShellRightSidebarState>,
  kind: FileViewerKind
) {
  setStoreField(store, "viewerKind", kind)
}

/** Open a commit diff tab, or show it again when it is open. */
export function openRightSidebarCommitDiff(
  store: SmithStore<AppShellRightSidebarState>,
  tab: GitCommitDiffTab,
  options?: { keepTab?: boolean }
) {
  setStoreState(store, (state): AppShellRightSidebarState => ({
    ...state,
    commitDiffTabs: state.commitDiffTabs.some(
      (existing) => existing.key === tab.key
    )
      ? state.commitDiffTabs.map((existing) =>
          existing.key === tab.key ? tab : existing
        )
      : [...state.commitDiffTabs, tab],
    activeCommitDiffKey: tab.key,
    viewerKind: "commit-diff",
    activeTab: options?.keepTab ? state.activeTab : "commit-diff",
  }))
}

/** Show an open commit diff tab. */
export function setRightSidebarActiveCommitDiff(
  store: SmithStore<AppShellRightSidebarState>,
  key: string
) {
  setStoreState(store, (state): AppShellRightSidebarState => ({
    ...state,
    activeCommitDiffKey: key,
    viewerKind: "commit-diff",
  }))
}

export function closeRightSidebarCommitDiffs(
  store: SmithStore<AppShellRightSidebarState>,
  keys: Array<string>
) {
  const keySet = new Set(keys)
  setStoreState(store, (state) => {
    const firstClosedIndex = state.commitDiffTabs.findIndex((tab) =>
      keySet.has(tab.key)
    )
    if (firstClosedIndex < 0) return state
    const commitDiffTabs = state.commitDiffTabs.filter(
      (tab) => !keySet.has(tab.key)
    )
    const closingActive = keySet.has(state.activeCommitDiffKey)
    const nextActive = closingActive
      ? commitDiffTabs[Math.max(0, firstClosedIndex - 1)] || commitDiffTabs[0]
      : undefined
    return {
      ...state,
      commitDiffTabs,
      activeCommitDiffKey: closingActive
        ? nextActive?.key || ""
        : state.activeCommitDiffKey,
      // A closed commit diff cannot stay the active tab.
      activeTab:
        commitDiffTabs.length === 0 && state.activeTab === "commit-diff"
          ? "review"
          : state.activeTab,
    }
  })
}

export function closeOtherRightSidebarCommitDiffs(
  store: SmithStore<AppShellRightSidebarState>,
  key: string,
  options?: { keepTab?: boolean }
) {
  setStoreState(store, (state): AppShellRightSidebarState => ({
    ...state,
    commitDiffTabs: state.commitDiffTabs.filter((tab) => tab.key === key),
    activeCommitDiffKey: key,
    viewerKind: "commit-diff",
    activeTab: options?.keepTab ? state.activeTab : "commit-diff",
  }))
}

export function reorderRightSidebarCommitDiffs(
  store: SmithStore<AppShellRightSidebarState>,
  keys: Array<string>
) {
  setStoreState(store, (state) => {
    const byKey = new Map(state.commitDiffTabs.map((tab) => [tab.key, tab]))
    const ordered = keys.flatMap((key) => {
      const tab = byKey.get(key)
      return tab ? [tab] : []
    })
    const keySet = new Set(keys)
    const missing = state.commitDiffTabs.filter((tab) => !keySet.has(tab.key))
    return { ...state, commitDiffTabs: [...ordered, ...missing] }
  })
}

export function openRightSidebarFile(
  store: SmithStore<AppShellRightSidebarState>,
  path: string,
  options?: OpenFileViewTabOptions
) {
  if (!path) return

  if (!options?.keepTab) storeRightSidebarActiveTab("files")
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
      activeTab: options?.keepTab
        ? state.activeTab
        : ("files" as RightSidebarTabValue),
      viewerKind: "file" as FileViewerKind,
      fileActivePath: path,
      filePreviewPath,
      fileTabs,
      // The file tree starts collapsed when the first file opens. After
      // that, keep the user's choice.
      fileTreeCollapsed: selectRightSidebarHasVisibleFiles(state)
        ? state.fileTreeCollapsed
        : true,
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
  setStoreState(store, (state): AppShellRightSidebarState => ({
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

  setStoreState(store, (state): AppShellRightSidebarState => ({
    ...state,
    fileActivePath: uniquePaths.includes(state.fileActivePath)
      ? state.fileActivePath
      : uniquePaths[0] || "",
    filePreviewPath: "",
    fileTabs: uniquePaths,
  }))
}
