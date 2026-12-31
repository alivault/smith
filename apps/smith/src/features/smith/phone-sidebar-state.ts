import type { RightSidebarTabValue } from "@/features/smith/right-sidebar-types"
import {
  setStoreField,
  setStoreState,
  type SmithStore,
} from "@/features/smith/tanstack-store-utils"
import { phoneHomeTab } from "@/features/smith/plugins/registry"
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
  activeDocumentId: string
  fileActivePath: string
  filePreviewPath: string
  fileTabs: Array<string>
  fileTreeHistory: FileTreeHistory | null
}

export function setRightSidebarActiveTab(
  store: SmithStore<PhoneSidebarState>,
  tab: RightSidebarTabValue
) {
  setStoreField(store, "activeTab", tab)
}

function readLastTab(): RightSidebarTabValue {
  const item = currentTabItem(
    safeLocalStorageGetItem(RIGHT_SIDEBAR_ACTIVE_TAB_STORAGE_KEY)
  )
  if (!isSidebarTabItem(item)) return phoneHomeTab()
  if (item.startsWith("file:")) return "files"
  if (item === "browser" || item === "terminal" || documentIdOfTabRowItem(item))
    return phoneHomeTab()
  return item as RightSidebarTabValue
}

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

export function moveRightSidebarFiles(
  store: SmithStore<PhoneSidebarState>,
  moved: (path: string) => string
) {
  setStoreState(store, (state) => ({
    ...state,
    fileTabs: [...new Set(state.fileTabs.map(moved))],
    fileActivePath: state.fileActivePath && moved(state.fileActivePath),
    filePreviewPath: state.filePreviewPath && moved(state.filePreviewPath),
  }))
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
