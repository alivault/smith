/**
 * The state of the sidebar in the phone (compact) layout: one shown tab, and
 * the file tabs of the folder. The desktop layout has its own state
 * (right-sidebar-layout-state.ts).
 */
import {
  isPluginRightSidebarTab,
  type RightSidebarTabValue,
} from "@/features/smith/right-sidebar-types"
import {
  setStoreField,
  setStoreState,
  type SmithStore,
} from "@/features/smith/tanstack-store-utils"
import {
  phoneHomeTab,
  requestedPluginTabIds,
} from "@/features/smith/plugins/registry"
import { readOpenedPluginTabs } from "@/features/smith/right-sidebar-layout-storage"
import { currentTabItem } from "@/features/smith/right-sidebar-layout-migration"
import {
  documentIdOfTabRowItem,
  isSidebarTabItem,
  selectedSidebarItem,
} from "@/features/smith/tab-row"
import {
  RIGHT_SIDEBAR_ACTIVE_TAB_STORAGE_KEY,
  safeLocalStorageGetItem,
  safeLocalStorageSetItem,
} from "@/lib/smith/storage"
import type { FileTreeHistory } from "@/lib/smith/file-tree-nav"

export type OpenFileViewTabOptions = { pin?: boolean }

export type PhoneSidebarState = {
  activeTab: RightSidebarTabValue
  /** The shown document tab (the tabs are in the phone sidebar). */
  activeDocumentId: string
  fileActivePath: string
  filePreviewPath: string
  fileTabs: Array<string>
  /** The folders of the file tree; null while it shows the agent's folder. */
  fileTreeHistory: FileTreeHistory | null
}

export function setRightSidebarActiveTab(
  store: SmithStore<PhoneSidebarState>,
  tab: RightSidebarTabValue
) {
  setStoreField(store, "activeTab", tab)
}

/** The sidebar of the phone layout starts on its last tab. */
function readLastTab(): RightSidebarTabValue {
  const item = currentTabItem(
    safeLocalStorageGetItem(RIGHT_SIDEBAR_ACTIVE_TAB_STORAGE_KEY)
  )
  if (!isSidebarTabItem(item)) return phoneHomeTab()
  if (item.startsWith("file:")) return "files"
  // The browser and the terminal are views of the page here, and a document
  // tab does not last after a reload.
  if (item === "browser" || item === "terminal" || documentIdOfTabRowItem(item))
    return phoneHomeTab()
  if (
    isPluginRightSidebarTab(item) &&
    requestedPluginTabIds().includes(item) &&
    !readOpenedPluginTabs().includes(item)
  )
    return phoneHomeTab()
  return item as RightSidebarTabValue
}

/** Keep the shown tab for the next start of the phone layout. */
export function rememberLastTab(state: PhoneSidebarState) {
  safeLocalStorageSetItem(
    RIGHT_SIDEBAR_ACTIVE_TAB_STORAGE_KEY,
    selectedSidebarItem({
      sidebarTab: state.activeTab,
      activeFilePath: state.fileActivePath,
      activeDocumentId: state.activeDocumentId,
    })
  )
}

export function createPhoneSidebarState(): PhoneSidebarState {
  return {
    activeTab: readLastTab(),
    activeDocumentId: "",
    fileActivePath: "",
    filePreviewPath: "",
    fileTabs: [],
    fileTreeHistory: null,
  }
}

/** Set the folder history of the file tree. */
export function setRightSidebarFileTreeHistory(
  store: SmithStore<PhoneSidebarState>,
  history: FileTreeHistory | null
) {
  setStoreField(store, "fileTreeHistory", history)
}

export function selectRightSidebarVisibleFileTabs(state: PhoneSidebarState) {
  return state.filePreviewPath &&
    !state.fileTabs.includes(state.filePreviewPath)
    ? [...state.fileTabs, state.filePreviewPath]
    : state.fileTabs
}

export function openRightSidebarFile(
  store: SmithStore<PhoneSidebarState>,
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
    }
  })
}

/** Make the preview tab of `path` a pinned tab. Do not change the shown tab. */
export function pinRightSidebarFile(
  store: SmithStore<PhoneSidebarState>,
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
  store: SmithStore<PhoneSidebarState>,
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
  store: SmithStore<PhoneSidebarState>,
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
  store: SmithStore<PhoneSidebarState>,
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
  store: SmithStore<PhoneSidebarState>
) {
  setStoreState(store, (state) => ({
    ...state,
    fileActivePath: "",
    filePreviewPath: "",
    fileTabs: [],
  }))
}
