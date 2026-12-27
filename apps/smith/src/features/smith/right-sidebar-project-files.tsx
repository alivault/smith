import * as React from "react"
import { preloadableLazy } from "@/lib/preloadable-lazy"
import { createPortal } from "react-dom"
import {
  type FileTreeDirectoryHandle,
  type FileTreeItemHandle,
  type FileTreeSortEntry,
  type GitStatusEntry,
} from "@pierre/trees"
import { FileTree as PierreFileTree, useFileTree } from "@pierre/trees/react"
import {
  closestCenter,
  DndContext,
  DragOverlay,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
  type Modifier,
} from "@dnd-kit/core"
import {
  arrayMove,
  horizontalListSortingStrategy,
  SortableContext,
  useSortable,
} from "@dnd-kit/sortable"
import { CSS } from "@dnd-kit/utilities"
import { copyTextToClipboard } from "@/lib/clipboard"
import { toast } from "@/lib/smith/toast"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import {
  ArrowLeftIcon,
  CheckIcon,
  CopyIcon,
  FileDiffIcon,
  FileIcon,
  FolderOutputIcon,
  FolderTreeIcon,
  BotIcon,
  DiffIcon,
  HistoryIcon,
  GlobeIcon,
  SquareTerminalIcon,
  LocateFixedIcon,
  PanelRightCloseIcon,
  PanelRightOpenIcon,
  PencilIcon,
  XIcon,
} from "lucide-react"

import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb"
import { Button } from "@/components/ui/button"
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command"
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer"
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { resizeRailPrimaryInteractiveClass } from "@/components/ui/resize-rail"
import { Spinner } from "@/components/ui/spinner"
import { TitleTooltip } from "@/components/ui/tooltip"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { useLatestRef } from "@/features/smith/app-shell-common"
import { buildRequestUrl, fetchJson } from "@/features/smith/app-shell-utils"
import {
  formatShortcutLabel,
  matchesShortcutEvent,
} from "@/features/smith/keyboard-shortcuts"
import { MarkdownBlock } from "@/features/smith/markdown-renderer"
import { useFileLineComments } from "@/features/smith/file-line-comments"
import { takeFileReveal, useFileReveal } from "@/features/smith/file-reveal"
import { useProjectFileEditing } from "@/features/smith/project-file-editing"
import {
  ProjectFileImage,
  isSvgFilePath,
} from "@/features/smith/project-file-image"
import { formatBytes } from "@/features/smith/resources-dialog"
import { useDirtyProjectFilePaths } from "@/features/smith/project-file-edits"
import { smithQueryKeys } from "@/features/smith/query-keys"
import {
  BrowserTabIcon,
  PaneTab,
  TAB_CLOSE_BUTTON_CLASS,
  TAB_TOUCH_CLOSE_CLASS,
  TAB_TOUCH_SELECT_CLASS,
  useRevealTabInRow,
} from "@/features/smith/pane-tab"
import {
  commitDiffKeyOfTabRowItem,
  commitDiffTabRowItem,
  filePathOfTabRowItem,
  fileTabRowItem,
  type TabRowItem,
} from "@/features/smith/tab-row"
import {
  ProjectFileIconSprite,
  ProjectFileTypeIcon,
} from "@/features/smith/right-sidebar-file-icons"
import { gitChangesQueryOptions } from "@/features/smith/right-sidebar-git-data"
import { GitSectionNote } from "@/features/smith/right-sidebar-section-note"
import type { RightSidebarPluginTab } from "@/features/smith/plugins/contract"
import {
  getErrorMessage,
  normalizeCwd,
} from "@/features/smith/right-sidebar-shared"
import type {
  GitCommitDiffTab,
  GitScopedProps,
  OpenProjectFileOptions,
  RightSidebarPluginTabId,
} from "@/features/smith/right-sidebar-types"
import {
  RIGHT_SIDEBAR_FILE_TREE_WIDTH_STORAGE_KEY,
  safeLocalStorageGetItem,
  safeLocalStorageSetItem,
} from "@/lib/smith"
import type {
  GitChangeFile,
  ProjectFileReadResponse,
  ProjectFileTreeResponse,
} from "@/lib/smith/api"
import { useIsMobile } from "@/hooks/use-mobile"
import { installGlobalResizeCursor } from "@/hooks/use-sidebar-resize"
import { cn } from "@/lib/utils"
import { useMachineId } from "@/lib/smith/machine-context"
import {
  displayFilePath,
  fileTabPath,
  isOutsideFilePath,
} from "@/lib/smith/file-paths"
import {
  absoluteFilePath,
  canGoBack,
  canGoForward,
  fileTreeRoot,
  folderInCwd,
  goBack,
  goForward,
  isInsideFolder,
  pushFileTreeRoot,
  trimFolder,
  type FileTreeHistory,
} from "@/lib/smith/file-tree-nav"
import { browseTreeRank } from "@/features/smith/file-tree-browse"
import {
  FILE_TREE_BACK_SHORTCUT,
  FILE_TREE_FORWARD_SHORTCUT,
  FileTreePathBar,
  folderListQueryOptions,
  joinTreeFolder,
  useBrowseTree,
} from "@/features/smith/right-sidebar-file-tree-nav"

type ProjectFileTreeData = Extract<ProjectFileTreeResponse, { ok: true }>
type ProjectFileReadData = Extract<ProjectFileReadResponse, { ok: true }>

const EMPTY_PROJECT_FILE_PATHS: Array<string> = []
const EMPTY_GIT_CHANGE_FILES: Array<GitChangeFile> = []
const EMPTY_GIT_STATUS: Array<GitStatusEntry> = []
const EMPTY_RIGHT_SIDEBAR_FILE_TABS: Array<string> = []
const EMPTY_COMMIT_DIFF_TABS: Array<GitCommitDiffTab> = []

const projectFileEditor = preloadableLazy(async () => {
  const module = await import("@/features/smith/project-file-editor")
  return module.default
})
const ProjectFileEditor = projectFileEditor.Component

/** Load the file editor's code (CodeMirror) before the first file opens. */
export function preloadProjectFileEditor() {
  return projectFileEditor.preload()
}
const SAVE_SHORTCUT_LABEL = formatShortcutLabel("Mod+S")

const PROJECT_FILE_QUERY_STALE_TIME_MS = 1000 * 30
const PROJECT_FILE_QUERY_GC_TIME_MS = 1000 * 60 * 10
const PROJECT_FILE_TREE_DEFAULT_WIDTH = 320
const PROJECT_FILE_TREE_MIN_WIDTH = 220
const PROJECT_FILE_TREE_MAX_WIDTH = 720

const restrictFileTabDragOverlayToHorizontalAxis: Modifier = ({
  transform,
}) => ({
  ...transform,
  y: 0,
})
const FILE_TAB_DRAG_OVERLAY_MODIFIERS = [
  restrictFileTabDragOverlayToHorizontalAxis,
]

type MarkdownFileViewMode = "preview" | "source"

function fileExtensionFromPath(path: string) {
  const cleanPath = path.split(/[?#]/)[0] || ""
  return cleanPath.match(/\.([A-Za-z0-9]+)$/)?.[1]?.toLowerCase()
}

function isMarkdownFilePath(path: string) {
  const extension = fileExtensionFromPath(path)
  return extension === "md" || extension === "markdown"
}

export function projectFileTreeQueryOptions({
  machineId,
  viewerContextId,
  cwd,
}: {
  machineId: string
  viewerContextId: string
  cwd: string
}) {
  return {
    queryKey: smithQueryKeys.projectFileTree(viewerContextId, cwd),
    queryFn: () =>
      fetchJson<ProjectFileTreeData>(
        buildRequestUrl(`/api/files/tree?cwd=${encodeURIComponent(cwd)}`, {
          machineId,
          contextId: viewerContextId,
        })
      ),
    staleTime: PROJECT_FILE_QUERY_STALE_TIME_MS,
    gcTime: PROJECT_FILE_QUERY_GC_TIME_MS,
  }
}

function projectFileReadQueryOptions({
  machineId,
  viewerContextId,
  cwd,
  path,
}: {
  machineId: string
  viewerContextId: string
  cwd: string
  path: string
}) {
  return {
    queryKey: smithQueryKeys.projectFileRead(viewerContextId, cwd, path),
    queryFn: () =>
      fetchJson<ProjectFileReadData>(
        buildRequestUrl(
          `/api/files/read?cwd=${encodeURIComponent(cwd)}&path=${encodeURIComponent(path)}`,
          { machineId, contextId: viewerContextId }
        )
      ),
    staleTime: PROJECT_FILE_QUERY_STALE_TIME_MS,
    gcTime: PROJECT_FILE_QUERY_GC_TIME_MS,
  }
}

const FOLLOW_FILE_INTERVAL_MS = 2000

/**
 * Keep an open file current while an agent (or anything else) changes it.
 * The git events do not cover it: they fire only when `git status` changes,
 * so a second edit of a changed file, or an ignored file, sends nothing.
 * Every two seconds while the page shows, ask the server with the version
 * that the viewer has; the answer has the content only when it changed. A
 * draft with unsaved changes keeps its own text: the editor shows that the
 * file changed on disk.
 */
function useFollowProjectFile({
  machineId,
  viewerContextId,
  cwd,
  path,
  version,
  enabled,
}: {
  machineId: string
  viewerContextId: string
  cwd: string
  path: string
  version: string | undefined
  enabled: boolean
}) {
  const queryClient = useQueryClient()
  const versionRef = useLatestRef(version)
  React.useEffect(() => {
    if (!enabled) return
    let stopped = false
    let busy = false
    const check = async () => {
      const known = versionRef.current
      if (busy || !known || document.visibilityState !== "visible") return
      busy = true
      try {
        const data = await fetchJson<
          ProjectFileReadData | { ok: true; version: string; unchanged: true }
        >(
          buildRequestUrl(
            `/api/files/read?cwd=${encodeURIComponent(cwd)}&path=${encodeURIComponent(path)}&version=${encodeURIComponent(known)}`,
            { machineId, contextId: viewerContextId }
          )
        )
        if (stopped || "unchanged" in data || data.version === known) return
        queryClient.setQueryData(
          smithQueryKeys.projectFileRead(viewerContextId, cwd, path),
          data
        )
      } catch {
        // A deleted or unreadable file: the next open shows the error.
      } finally {
        busy = false
      }
    }
    const timer = window.setInterval(
      () => void check(),
      FOLLOW_FILE_INTERVAL_MS
    )
    return () => {
      stopped = true
      window.clearInterval(timer)
    }
  }, [enabled, machineId, viewerContextId, cwd, path, queryClient, versionRef])
}

const GIT_FILE_TREE_UNSAFE_CSS = `
  :host {
    --trees-bg-override: var(--background);
    --trees-fg-override: var(--foreground);
    --trees-border-color-override: var(--border);
    --trees-fg-muted-override: var(--muted-foreground);
    --trees-selected-bg-override: var(--accent);
    --trees-selected-fg-override: var(--accent-foreground);
    --trees-padding-inline-override: 0px;
  }

  [data-file-tree-virtualized-scroll='true'] {
    padding-inline: 0 16px;
  }

  /* The end of the list: the container's bottom padding, and the home
     indicator area of a phone (safe-scroll-end in styles.css). It must be
     padding: the virtual list does not let the user scroll past its rows,
     except into this padding (patches/@pierre__trees*.patch). */
  [data-file-tree-virtualized-scroll='true'] {
    padding-bottom: calc(0.5rem + var(--pane-safe-bottom, 0px));
  }

  [data-file-tree-search-input] {
    font-size: 16px;
  }

  /* The tree clips its content, so the input's 3px focus outline needs room
     inside the container. */
  [data-file-tree-search-container] {
    padding: 3px;
  }
`

function isFileTreeDirectoryHandle(
  item: FileTreeItemHandle | null
): item is FileTreeDirectoryHandle {
  return item?.isDirectory() === true
}

function isProjectFileTreeItemEvent(event: React.SyntheticEvent) {
  const path = event.nativeEvent.composedPath()
  return path.some(
    (target) =>
      target instanceof Element && target.getAttribute("data-type") === "item"
  )
}

function getProjectFileTreeGitStatusFromPorcelain(
  status: string
): GitStatusEntry["status"] {
  const indexStatus = status[0] || " "
  const worktreeStatus = status[1] || " "

  if (status === "??") return "untracked"
  if (status === "!!") return "ignored"
  if (indexStatus === "R" || worktreeStatus === "R") return "renamed"
  if (indexStatus === "C" || worktreeStatus === "C") return "renamed"
  if (indexStatus === "D" || worktreeStatus === "D") return "deleted"
  if (indexStatus === "A" || worktreeStatus === "A") return "added"

  return "modified"
}

function getProjectFileTreeGitStatus(
  files: Array<GitChangeFile>
): Array<GitStatusEntry> {
  return files.map((file) => ({
    path: file.path,
    status: getProjectFileTreeGitStatusFromPorcelain(file.status),
  }))
}

// The path of the tree row that an event came from, or null.
function projectFileTreeItemPath(event: React.SyntheticEvent) {
  for (const target of event.nativeEvent.composedPath()) {
    if (!(target instanceof Element)) continue
    const path = target.getAttribute("data-item-path")
    if (path) return path
  }
  return null
}

function getProjectFileTreePaths(
  paths: Array<string>,
  files: Array<GitChangeFile>
) {
  if (files.length === 0) return paths

  const pathSet = new Set(paths)
  let addedPath = false

  for (const file of files) {
    if (getProjectFileTreeGitStatusFromPorcelain(file.status) !== "deleted") {
      continue
    }
    if (!file.path || pathSet.has(file.path)) continue

    pathSet.add(file.path)
    addedPath = true
  }

  if (!addedPath) return paths

  return [...pathSet]
}

function getProjectFileDirectoryPaths(paths: Array<string>) {
  const directoryPaths = new Set<string>()

  for (const path of paths) {
    // A path with a trailing slash is an empty folder.
    if (path.endsWith("/")) directoryPaths.add(path)
    const parts = path.split("/").filter(Boolean)
    for (let index = 1; index < parts.length; index += 1) {
      directoryPaths.add(`${parts.slice(0, index).join("/")}/`)
    }
  }

  return Array.from(directoryPaths).toSorted(
    (left, right) =>
      right.split("/").length - left.split("/").length ||
      right.length - left.length ||
      right.localeCompare(left)
  )
}

// The directories to expand so that the row of `path` shows, from the
// top level down. Only directories that are in `paths` are returned.
function getProjectFileAncestorDirectoryPaths(
  paths: Array<string>,
  path: string
) {
  if (!path) return []

  const directoryPaths = new Set(getProjectFileDirectoryPaths(paths))
  const parts = path.split("/").filter(Boolean)
  const ancestors: Array<string> = []
  for (let index = 1; index < parts.length; index += 1) {
    const directoryPath = `${parts.slice(0, index).join("/")}/`
    if (directoryPaths.has(directoryPath)) ancestors.push(directoryPath)
  }
  return ancestors
}

function getProjectFileExpandedDirectoryPaths(
  model: ReturnType<typeof useFileTree>["model"],
  previousPaths: Array<string>,
  nextPaths: Array<string>
) {
  const nextDirectoryPaths = new Set(getProjectFileDirectoryPaths(nextPaths))
  return getProjectFileDirectoryPaths(previousPaths).filter((directoryPath) => {
    if (!nextDirectoryPaths.has(directoryPath)) return false
    const item = model.getItem(directoryPath)
    return isFileTreeDirectoryHandle(item) && item.isExpanded()
  })
}

// Scroll the tree to `path` and give it keyboard focus. The tree only
// scrolls to the focused row when it has DOM focus, so focus a row first,
// then move the tree focus to `path` on the next frame.
function revealProjectFileTreePath(
  model: ReturnType<typeof useFileTree>["model"],
  path: string
) {
  const shadowRoot = model.getFileTreeContainer()?.shadowRoot
  const rowButton = shadowRoot?.querySelector<HTMLElement>(
    'button[data-item-path]:not([data-file-tree-sticky-row="true"])'
  )
  if (!rowButton) return () => {}

  rowButton.focus({ preventScroll: true })
  const frame = window.requestAnimationFrame(() => {
    model.focusPath(path)
  })
  return () => {
    window.cancelAnimationFrame(frame)
  }
}

// The order of the rows outside the agent's folder: folders, files, then
// hidden entries, then the rows that tell the state of a folder.
function browseTreeSort(left: FileTreeSortEntry, right: FileTreeSortEntry) {
  return (
    browseTreeRank(left.basename, left.isDirectory) -
      browseTreeRank(right.basename, right.isDirectory) ||
    left.basename.localeCompare(right.basename, undefined, {
      numeric: true,
      sensitivity: "base",
    })
  )
}

function ProjectFileTree({
  browse = false,
  gitStatus,
  onOpenFolders,
  paths,
  revealNonce = 0,
  revealSelectedPathOnMount = false,
  selectablePaths,
  selectedPath,
  unloadedFolders,
  onSelectFile,
}: {
  /** A folder outside the agent's folder: hidden entries last, no flattening. */
  browse?: boolean
  gitStatus: Array<GitStatusEntry>
  /** Folders in `unloadedFolders` that the user opened. */
  onOpenFolders?: (folders: Array<string>) => void
  paths: Array<string>
  /** Goes up by one to scroll to the selected file. */
  revealNonce?: number
  revealSelectedPathOnMount?: boolean
  /** The paths that open a file; all of `paths` when not given. */
  selectablePaths?: Set<string>
  selectedPath: string
  /** Folders that load when they open. */
  unloadedFolders?: Array<string>
  onSelectFile: (path: string, options?: OpenProjectFileOptions) => void
}) {
  const validPathsRef = useLatestRef(selectablePaths ?? new Set(paths))
  const onSelectFileRef = useLatestRef(onSelectFile)
  const onOpenFoldersRef = useLatestRef(onOpenFolders)
  const unloadedFoldersRef = useLatestRef(unloadedFolders)
  const pathsRef = React.useRef(paths)
  // The file to scroll to when its row exists.
  const revealPathRef = React.useRef(
    revealSelectedPathOnMount ? selectedPath : ""
  )
  // The selected file that the tree shows (expanded to and selected).
  const shownPathRef = React.useRef("")
  const revealNonceRef = React.useRef(revealNonce)
  const [initialExpandedPaths] = React.useState(() =>
    getProjectFileAncestorDirectoryPaths(paths, selectedPath)
  )

  const { model } = useFileTree({
    paths,
    flattenEmptyDirectories: !browse,
    gitStatus,
    initialExpansion: "closed",
    initialExpandedPaths,
    initialSelectedPaths: selectedPath ? [selectedPath] : [],
    onSelectionChange: (selectedPaths) => {
      const [path] = selectedPaths
      if (!path || !validPathsRef.current.has(path)) return
      onSelectFileRef.current(path)
    },
    search: true,
    ...(browse ? { sort: browseTreeSort } : {}),
    unsafeCSS: GIT_FILE_TREE_UNSAFE_CSS,
  })

  React.useEffect(() => {
    const previousPaths = pathsRef.current
    if (previousPaths === paths) return

    pathsRef.current = paths
    model.resetPaths(paths, {
      initialExpandedPaths: getProjectFileExpandedDirectoryPaths(
        model,
        previousPaths,
        paths
      ),
    })
  }, [model, paths])

  // A folder that has not loaded loads when the user opens it.
  React.useEffect(() => {
    const check = () => {
      const opened = (unloadedFoldersRef.current ?? []).filter((folder) => {
        const item = model.getItem(folder)
        return isFileTreeDirectoryHandle(item) && item.isExpanded()
      })
      if (opened.length > 0) onOpenFoldersRef.current?.(opened)
    }
    check()
    return model.subscribe(check)
  }, [model, onOpenFoldersRef, unloadedFoldersRef])

  React.useEffect(() => {
    model.setGitStatus(gitStatus)
  }, [gitStatus, model])

  // Show the selected file: open its folders and select it. Outside the
  // agent's folder, its folders load first, so this runs again when the
  // rows change. Reveal in Tree (`revealNonce`) also scrolls to it.
  React.useEffect(() => {
    if (revealNonceRef.current !== revealNonce) {
      revealNonceRef.current = revealNonce
      revealPathRef.current = selectedPath
      shownPathRef.current = ""
    }
    if (!selectedPath || shownPathRef.current === selectedPath) return
    for (const directoryPath of getProjectFileAncestorDirectoryPaths(
      paths,
      selectedPath
    )) {
      const directory = model.getItem(directoryPath)
      if (isFileTreeDirectoryHandle(directory) && !directory.isExpanded())
        directory.expand()
    }
    const item = model.getItem(selectedPath)
    if (!item) return
    shownPathRef.current = selectedPath
    for (const path of model.getSelectedPaths()) {
      if (path === selectedPath) continue
      model.getItem(path)?.deselect()
    }
    item.select()
    item.focus()
    if (revealPathRef.current !== selectedPath) return
    revealPathRef.current = ""
    let cancelReveal = () => {}
    const frame = window.requestAnimationFrame(() => {
      cancelReveal = revealProjectFileTreePath(model, selectedPath)
    })
    return () => {
      window.cancelAnimationFrame(frame)
      cancelReveal()
    }
  }, [model, paths, revealNonce, selectedPath])

  // An Option-click on a folder that it opens also opens all its
  // subfolders. An Option-click on a folder that it closes closes all
  // folders.
  const toggleAllFolders = (path: string) => {
    window.requestAnimationFrame(() => {
      const item = model.getItem(path)
      if (!isFileTreeDirectoryHandle(item)) return
      const open = item.isExpanded()
      const directories = getProjectFileDirectoryPaths(paths)
      if (open) {
        // Parents first, so that each folder has a row when it opens.
        for (const directoryPath of directories.toReversed()) {
          if (!directoryPath.startsWith(path)) continue
          const directory = model.getItem(directoryPath)
          if (isFileTreeDirectoryHandle(directory)) directory.expand()
        }
        return
      }
      for (const directoryPath of directories) {
        const directory = model.getItem(directoryPath)
        if (!isFileTreeDirectoryHandle(directory) || !directory.isExpanded())
          continue
        directory.collapse()
      }
      model.focusNearestPath(path)
    })
  }

  // A single click opens a preview tab. A double-click pins it.
  const openFocusedFile = (options?: OpenProjectFileOptions) => {
    window.requestAnimationFrame(() => {
      const path = model.getFocusedPath()
      if (!path || !validPathsRef.current.has(path)) return
      onSelectFileRef.current(path, options)
    })
  }

  return (
    <PierreFileTree
      model={model}
      className="block h-full min-h-0 w-full overflow-hidden"
      onClick={(event) => {
        if (!isProjectFileTreeItemEvent(event)) return
        const path = event.altKey ? projectFileTreeItemPath(event) : null
        if (path) toggleAllFolders(path)
        openFocusedFile(event.detail >= 2 ? { pin: true } : undefined)
      }}
      onKeyUp={(event) => {
        if (event.key !== "Enter" && event.key !== " ") return
        if (!isProjectFileTreeItemEvent(event)) return
        openFocusedFile()
      }}
    />
  )
}

export type ProjectFilesPreviewMode = "external" | "inline"

/**
 * The tree of a folder outside the agent's folder. Each folder loads when
 * it opens. Paths in the tree are from `root`; the viewer gets tab paths.
 */
function BrowseFolderTree({
  viewerContextId,
  cwd,
  root,
  active,
  activeFilePath,
  revealNonce,
  revealSelectedPathOnMount,
  onOpenFile,
}: {
  viewerContextId: string
  cwd: string
  root: string
  active: boolean
  activeFilePath: string
  revealNonce: number
  revealSelectedPathOnMount: boolean
  onOpenFile: (path: string, options?: OpenProjectFileOptions) => void
}) {
  const machineId = useMachineId()
  const absolute = absoluteFilePath(activeFilePath, cwd)
  const selectedPath = isInsideFolder(absolute, root)
    ? absolute.slice(root === "/" ? 1 : root.length + 1)
    : ""
  const tree = useBrowseTree({
    machineId,
    viewerContextId,
    root,
    selectedPath,
    enabled: Boolean(active && viewerContextId),
  })

  if (tree.pending)
    return (
      <GitSectionNote>
        <Spinner /> Loading files…
      </GitSectionNote>
    )
  if (tree.error)
    return (
      <GitSectionNote tone="destructive">
        {getErrorMessage(tree.error, "Failed to load files")}
      </GitSectionNote>
    )
  if (tree.paths.length === 0)
    return <GitSectionNote>This folder is empty.</GitSectionNote>
  return (
    <ProjectFileTree
      browse
      gitStatus={EMPTY_GIT_STATUS}
      paths={tree.paths}
      selectablePaths={tree.files}
      unloadedFolders={tree.unloaded}
      onOpenFolders={tree.openFolders}
      revealNonce={revealNonce}
      revealSelectedPathOnMount={revealSelectedPathOnMount}
      selectedPath={selectedPath}
      onSelectFile={(path, options) => {
        onOpenFile(fileTabPath(joinTreeFolder(root, path), cwd), options)
      }}
    />
  )
}

export function ProjectFilesWorkspace({
  viewerContextId,
  cwd,
  active,
  activeFilePath,
  onCloseFile,
  onOpenFile,
  onTreeHistoryChange,
  previewMode = "external",
  revealActiveFileOnMount = false,
  revealNonce = 0,
  treeHistory = null,
}: GitScopedProps & {
  activeFilePath: string
  onCloseFile?: () => void
  onOpenFile: (path: string, options?: OpenProjectFileOptions) => void
  /** Move the tree to another folder, or through its history. */
  onTreeHistoryChange?: (history: FileTreeHistory | null) => void
  previewMode?: ProjectFilesPreviewMode
  revealActiveFileOnMount?: boolean
  /** Goes up by one to scroll the tree to the open file. */
  revealNonce?: number
  /** The folders of the tree; null shows the agent's folder. */
  treeHistory?: FileTreeHistory | null
}) {
  const machineId = useMachineId()
  const isMobile = useIsMobile()
  const normalizedCwd = normalizeCwd(cwd)
  const [openFileDialogOpen, setOpenFileDialogOpen] = React.useState(false)
  const inlinePreview = previewMode === "inline"
  const showInlinePreview = inlinePreview && Boolean(activeFilePath)
  const cwdFolder = trimFolder(normalizedCwd)
  const root = fileTreeRoot(treeHistory, cwdFolder)
  // A folder in the agent's folder uses the project's file list (with git
  // status); another folder loads one folder at a time.
  const projectPrefix = folderInCwd(root, cwdFolder)
  const browsing = projectPrefix === null
  const fileTreeQuery = useQuery({
    ...projectFileTreeQueryOptions({
      machineId,
      viewerContextId,
      cwd: normalizedCwd,
    }),
    enabled: Boolean(active && viewerContextId && normalizedCwd),
    select: (data) => data.paths,
    notifyOnChangeProps: ["data", "isPending", "error"],
  })
  const gitFilesQuery = useQuery({
    ...gitChangesQueryOptions({
      machineId,
      viewerContextId,
      cwd: normalizedCwd,
      scope: "files",
    }),
    enabled: Boolean(active && viewerContextId && normalizedCwd && !browsing),
    select: (data) => data.files ?? [],
    notifyOnChangeProps: ["data"],
  })
  const rootListQuery = useQuery({
    ...folderListQueryOptions({ machineId, viewerContextId, dir: root }),
    enabled: Boolean(active && viewerContextId && browsing),
    notifyOnChangeProps: ["data"],
  })
  const projectPaths = fileTreeQuery.data ?? EMPTY_PROJECT_FILE_PATHS
  const gitFiles = gitFilesQuery.data ?? EMPTY_GIT_CHANGE_FILES
  const paths = React.useMemo(
    () => getProjectFileTreePaths(projectPaths, gitFiles),
    [projectPaths, gitFiles]
  )
  const prefix = projectPrefix ?? ""
  const treePaths = React.useMemo(
    () =>
      prefix
        ? paths
            .filter((path) => path.startsWith(prefix))
            .map((path) => path.slice(prefix.length))
        : paths,
    [paths, prefix]
  )
  const gitStatus = React.useMemo(
    () =>
      getProjectFileTreeGitStatus(gitFiles).flatMap((entry) =>
        !prefix
          ? [entry]
          : entry.path.startsWith(prefix)
            ? [{ ...entry, path: entry.path.slice(prefix.length) }]
            : []
      ),
    [gitFiles, prefix]
  )
  const projectSelectedPath =
    activeFilePath &&
    !isOutsideFilePath(activeFilePath) &&
    activeFilePath.startsWith(prefix)
      ? activeFilePath.slice(prefix.length)
      : ""
  // Only the first tree reveals the file when it shows; a tree of another
  // folder does not take the focus.
  const treeKey = `${browsing ? "browse" : "project"}:${root}`
  const [firstTreeKey] = React.useState(treeKey)
  const revealOnMount = revealActiveFileOnMount && treeKey === firstTreeKey

  const navigate = (folder: string) => {
    onTreeHistoryChange?.(pushFileTreeRoot(treeHistory, cwdFolder, folder))
  }
  const back = () => {
    if (canGoBack(treeHistory)) onTreeHistoryChange?.(goBack(treeHistory))
  }
  const forward = () => {
    if (canGoForward(treeHistory)) onTreeHistoryChange?.(goForward(treeHistory))
  }

  const headerCount = browsing
    ? typeof rootListQuery.data?.total === "number"
      ? `${rootListQuery.data.total.toLocaleString()} items`
      : ""
    : `${treePaths.length.toLocaleString()} files`

  return (
    <div
      className={cn(
        "h-full min-h-0 overflow-hidden",
        inlinePreview ? "relative flex flex-col" : "flex flex-col"
      )}
      onKeyDown={(event) => {
        // Back and Forward only while the Files tab has the focus.
        if (!onTreeHistoryChange) return
        const native = event.nativeEvent
        if (matchesShortcutEvent(native, FILE_TREE_BACK_SHORTCUT)) {
          event.preventDefault()
          event.stopPropagation()
          back()
        } else if (matchesShortcutEvent(native, FILE_TREE_FORWARD_SHORTCUT)) {
          event.preventDefault()
          event.stopPropagation()
          forward()
        }
      }}
    >
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background">
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/70 p-2">
          <div className="text-xs font-bold tracking-[0.04em] text-muted-foreground uppercase">
            {headerCount}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setOpenFileDialogOpen(true)
              }}
            >
              Open File
            </Button>
          </div>
        </div>
        {onTreeHistoryChange && cwdFolder ? (
          <FileTreePathBar
            root={root}
            cwd={cwdFolder}
            history={treeHistory}
            compact={isMobile}
            onNavigate={navigate}
            onBack={back}
            onForward={forward}
          />
        ) : null}
        <div className="min-h-0 flex-1 overflow-hidden px-2 pt-2">
          {!normalizedCwd ? (
            <GitSectionNote>No directory selected.</GitSectionNote>
          ) : !viewerContextId ? (
            <GitSectionNote>Waiting for viewer context…</GitSectionNote>
          ) : browsing ? (
            <BrowseFolderTree
              key={treeKey}
              viewerContextId={viewerContextId}
              cwd={cwdFolder}
              root={root}
              active={active}
              activeFilePath={activeFilePath}
              revealNonce={revealNonce}
              revealSelectedPathOnMount={revealOnMount}
              onOpenFile={onOpenFile}
            />
          ) : fileTreeQuery.isPending &&
            typeof fileTreeQuery.data === "undefined" ? (
            <GitSectionNote>
              <Spinner /> Loading files…
            </GitSectionNote>
          ) : fileTreeQuery.error ? (
            <GitSectionNote tone="destructive">
              {getErrorMessage(fileTreeQuery.error, "Failed to load files")}
            </GitSectionNote>
          ) : treePaths.length > 0 ? (
            <ProjectFileTree
              key={treeKey}
              gitStatus={gitStatus}
              paths={treePaths}
              revealNonce={revealNonce}
              revealSelectedPathOnMount={revealOnMount}
              selectedPath={projectSelectedPath}
              onSelectFile={(path, options) => {
                onOpenFile(`${prefix}${path}`, options)
              }}
            />
          ) : (
            <GitSectionNote>No files found.</GitSectionNote>
          )}
        </div>
      </div>
      {inlinePreview ? (
        <div
          aria-hidden={!showInlinePreview}
          inert={!showInlinePreview}
          className={cn(
            "absolute inset-0 z-20 flex min-h-0 flex-col overflow-hidden bg-background transition-transform duration-200 ease-out",
            showInlinePreview
              ? "translate-x-0 shadow-xl"
              : "pointer-events-none translate-x-full"
          )}
        >
          <div className="flex h-10 shrink-0 items-center gap-2 border-b border-border/70 px-2 text-xs font-medium text-muted-foreground">
            <button
              type="button"
              aria-label="Back to file tree"
              className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md px-2 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              onClick={onCloseFile}
            >
              <ArrowLeftIcon className="size-4" />
              <span>Files</span>
            </button>
            <span
              className="min-w-0 flex-1 truncate"
              title={displayFilePath(activeFilePath)}
            >
              {displayFilePath(activeFilePath)}
            </span>
            {isOutsideFilePath(activeFilePath) ? (
              <OutsideProjectMarker />
            ) : null}
          </div>
          <div className="min-h-0 flex-1 overflow-hidden">
            <ProjectFileContent
              viewerContextId={viewerContextId}
              cwd={normalizedCwd}
              active={active && showInlinePreview}
              path={activeFilePath}
            />
          </div>
        </div>
      ) : null}
      <ProjectOpenFileDialog
        open={openFileDialogOpen}
        onOpenChange={setOpenFileDialogOpen}
        paths={paths}
        onOpenFile={onOpenFile}
      />
    </div>
  )
}

export function ProjectOpenFileDialog({
  open,
  onOpenChange,
  paths,
  onOpenFile,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  paths: Array<string>
  onOpenFile: (path: string) => void
}) {
  const [query, setQuery] = React.useState("")
  const isMobile = useIsMobile()

  React.useEffect(() => {
    if (!open) setQuery("")
  }, [open])

  const commandBody = (
    <Command shouldFilter className={cn(isMobile && "min-h-0 flex-1")}>
      <ProjectFileIconSprite />
      <CommandInput
        value={query}
        onValueChange={setQuery}
        placeholder="Search files…"
        className="text-base md:text-sm"
      />
      <CommandList className={cn(isMobile && "max-h-none min-h-0 flex-1")}>
        <CommandEmpty>No files found.</CommandEmpty>
        <CommandGroup heading="Files">
          {paths.map((path) => (
            <CommandItem
              key={path}
              value={path}
              keywords={[path]}
              onSelect={() => {
                onOpenFile(path)
                onOpenChange(false)
              }}
            >
              <ProjectFileTypeIcon path={path} />
              <span className="min-w-0 truncate font-mono text-xs">{path}</span>
            </CommandItem>
          ))}
        </CommandGroup>
      </CommandList>
    </Command>
  )

  if (isMobile) {
    return (
      <Drawer
        open={open}
        onOpenChange={onOpenChange}
        restorePromptFocusOnClose={false}
      >
        <DrawerContent className="max-h-[90svh] overflow-hidden">
          <DrawerHeader>
            <DrawerTitle>Open Files</DrawerTitle>
            <DrawerDescription>Search project files to open.</DrawerDescription>
          </DrawerHeader>
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden px-4 pb-4">
            {commandBody}
          </div>
        </DrawerContent>
      </Drawer>
    )
  }

  return (
    <CommandDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Open Files"
      description="Search project files to open."
    >
      {commandBody}
    </CommandDialog>
  )
}

export function ProjectFileContent({
  viewerContextId,
  cwd,
  active,
  path,
}: GitScopedProps & {
  path: string
}) {
  const machineId = useMachineId()
  const normalizedCwd = normalizeCwd(cwd)
  const fileQuery = useQuery({
    ...projectFileReadQueryOptions({
      machineId,
      viewerContextId,
      cwd: normalizedCwd,
      path,
    }),
    enabled: Boolean(active && viewerContextId && normalizedCwd && path),
    notifyOnChangeProps: ["data", "isPending", "error"],
  })
  useFollowProjectFile({
    machineId,
    viewerContextId,
    cwd: normalizedCwd,
    path,
    version: fileQuery.data?.version,
    enabled: Boolean(active && viewerContextId && normalizedCwd && path),
  })
  const editing = useProjectFileEditing({
    machineId,
    viewerContextId,
    cwd: normalizedCwd,
    path,
    file: fileQuery.data,
    refetch: fileQuery.refetch,
  })
  const { edit } = editing
  const reveal = useFileReveal(machineId, normalizedCwd, path)
  const fileComments = useFileLineComments()
  const commentsForFile =
    fileComments?.comments.filter(
      (comment) => comment.cwd === normalizedCwd && comment.path === path
    ) ?? []
  // Line numbers of a draft with unsaved changes may not match the file on
  // disk, so comments wait for a save.
  const commentsBlocked = Boolean(edit && editing.dirty)
  const content = fileQuery.data?.content ?? ""
  // A raster image has no text; an SVG is text and also an image.
  const image = fileQuery.data?.image
  // A video or audio file plays in the viewer.
  const media = fileQuery.data?.media
  const isMarkdownFile = isMarkdownFilePath(path)
  const isSvgFile = isSvgFilePath(path)
  const hasPreview = isMarkdownFile || isSvgFile
  const [markdownViewModes, setMarkdownViewModes] = React.useState<
    Record<string, MarkdownFileViewMode>
  >({})
  const [imageSize, setImageSize] = React.useState<
    { width: number; height: number } | undefined
  >()
  // Lines to show need the source view of a Markdown or SVG file.
  React.useEffect(() => {
    if (!reveal || !hasPreview) return
    setMarkdownViewModes((current) =>
      current[path] === "source" ? current : { ...current, [path]: "source" }
    )
  }, [hasPreview, path, reveal])
  const markdownViewMode: MarkdownFileViewMode = hasPreview
    ? markdownViewModes[path] || "preview"
    : "source"
  const showMarkdownPreview =
    !edit && isMarkdownFile && markdownViewMode === "preview"
  const showImage =
    !edit &&
    Boolean(fileQuery.data) &&
    (Boolean(image) || (isSvgFile && markdownViewMode === "preview"))
  const imageSrc =
    fileQuery.data && (image || isSvgFile || media)
      ? buildRequestUrl(
          `/api/files/raw?cwd=${encodeURIComponent(normalizedCwd)}&path=${encodeURIComponent(path)}&v=${encodeURIComponent(fileQuery.data.version)}`,
          { machineId, contextId: viewerContextId }
        )
      : undefined
  if (!path) {
    return (
      <div className="flex h-full items-center justify-center p-6 text-center text-sm text-muted-foreground">
        Select a file to preview it.
      </div>
    )
  }

  const canEdit =
    Boolean(fileQuery.data) && !fileQuery.error && !image && !media

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      <div className="flex h-10 shrink-0 items-center justify-between gap-3 border-b border-border/70 px-3">
        <div className="flex min-w-0 items-center gap-2 truncate text-xs font-medium text-muted-foreground">
          {edit ? (
            <span>{editing.dirty ? "Unsaved changes" : "Editing"}</span>
          ) : media ? (
            <span className="truncate">{formatBytes(media.size)}</span>
          ) : image ? (
            <span className="truncate">
              {[
                imageSize ? `${imageSize.width} × ${imageSize.height}` : "",
                formatBytes(image.size),
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
          ) : hasPreview ? (
            <ToggleGroup
              variant="outline"
              size="sm"
              value={[markdownViewMode]}
              onValueChange={(values) => {
                const value = values[0]
                if (value === "preview" || value === "source") {
                  setMarkdownViewModes((current) => ({
                    ...current,
                    [path]: value,
                  }))
                }
              }}
            >
              <ToggleGroupItem value="preview">Preview</ToggleGroupItem>
              <ToggleGroupItem value="source">Source</ToggleGroupItem>
            </ToggleGroup>
          ) : (
            <span>Read only</span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {edit ? (
            <>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={editing.endEdit}
              >
                Done
              </Button>
              <TitleTooltip title="Save" kbd={SAVE_SHORTCUT_LABEL}>
                <Button
                  type="button"
                  size="sm"
                  disabled={!editing.dirty || editing.saving}
                  onClick={() => {
                    void editing.save()
                  }}
                >
                  {editing.saving ? <Spinner /> : null}
                  Save
                </Button>
              </TitleTooltip>
            </>
          ) : image || media ? null : (
            <>
              <CopyFileButton text={content} disabled={!canEdit} />
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!canEdit || editing.starting}
                onClick={() => {
                  void editing.startEdit()
                }}
              >
                {editing.starting ? <Spinner /> : <PencilIcon />}
                Edit
              </Button>
            </>
          )}
        </div>
      </div>
      {edit && editing.diskChanged && editing.dirty ? (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border/70 bg-warning/10 px-3 py-2 text-xs">
          <span className="text-foreground">
            This file changed on disk after you started to edit it.
          </span>
          <div className="flex shrink-0 items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={editing.reload}
            >
              Reload
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={editing.saving}
              onClick={() => {
                void editing.save({ overwrite: true })
              }}
            >
              Overwrite
            </Button>
          </div>
        </div>
      ) : null}
      {edit && fileQuery.error ? (
        <div className="shrink-0 border-b border-border/70 px-3 py-2">
          <GitSectionNote tone="destructive">
            {getErrorMessage(fileQuery.error, "Failed to load file")}
          </GitSectionNote>
        </div>
      ) : null}
      <div className="min-h-0 flex-1 overflow-hidden">
        {!edit && fileQuery.isPending && !fileQuery.data ? (
          <div className="p-4">
            <GitSectionNote>
              <Spinner /> Loading file…
            </GitSectionNote>
          </div>
        ) : !edit && fileQuery.error ? (
          <div className="p-4">
            <GitSectionNote tone="destructive">
              {getErrorMessage(fileQuery.error, "Failed to load file")}
            </GitSectionNote>
          </div>
        ) : !edit && media && imageSrc ? (
          <ProjectFileMedia src={imageSrc} kind={media.kind} path={path} />
        ) : showImage && imageSrc ? (
          <ProjectFileImage src={imageSrc} path={path} onSize={setImageSize} />
        ) : showMarkdownPreview ? (
          <div className="h-full overflow-auto px-4 pt-4 pb-safe-4 text-foreground">
            <MarkdownBlock text={content} />
          </div>
        ) : (
          <React.Suspense
            fallback={
              <pre className="m-0 h-full overflow-auto px-4 pt-4 pb-safe-4 font-mono text-[13px] leading-5 whitespace-pre-wrap text-foreground">
                <code>{edit ? edit.draft : content}</code>
              </pre>
            }
          >
            {/* One view for read mode and edit mode, so the colors match
                and Edit keeps the scroll position. */}
            <ProjectFileEditor
              key={`${normalizedCwd}\u0000${path}`}
              path={path}
              doc={edit ? edit.draft : content}
              docVersion={
                edit
                  ? `edit:${edit.revision}`
                  : `read:${fileQuery.data?.version ?? ""}`
              }
              readOnly={!edit}
              comments={commentsForFile}
              canComment={Boolean(fileComments) && !commentsBlocked}
              commentDisabledReason="Save your changes to comment"
              onAddComment={
                fileComments
                  ? (range, text, snippet) =>
                      fileComments.add({
                        cwd: normalizedCwd,
                        path,
                        ...range,
                        snippet,
                        text,
                      })
                  : undefined
              }
              onRemoveComment={fileComments?.remove}
              reveal={reveal}
              onRevealShown={(nonce) =>
                takeFileReveal(machineId, normalizedCwd, path, nonce)
              }
              onChange={editing.setDraft}
              onSave={() => {
                void editing.save()
              }}
            />
          </React.Suspense>
        )}
      </div>
    </div>
  )
}

function FileViewerTabContent({
  active,
  dirty = false,
  dragging = false,
  dragListeners,
  dragAttributes,
  index,
  onCloseAllFiles,
  onCloseFile,
  onCloseFilesToRight,
  onCloseOtherFiles,
  onPinFile,
  onRevealFile,
  onSelect,
  path,
  preview,
  tabCount,
  touch = false,
}: {
  active: boolean
  /** The file has unsaved changes. */
  dirty?: boolean
  dragging?: boolean
  dragListeners?: ReturnType<typeof useSortable>["listeners"]
  dragAttributes?: ReturnType<typeof useSortable>["attributes"]
  index: number
  onCloseAllFiles?: () => void
  onCloseFile?: (path: string) => void
  onCloseFilesToRight?: (path: string) => void
  onCloseOtherFiles?: (path: string) => void
  /** Make a preview tab a pinned tab. */
  onPinFile?: (path: string) => void
  /** Show the file in the file tree. */
  onRevealFile?: (path: string) => void
  onSelect?: () => void
  path: string
  preview: boolean
  tabCount: number
  /** The tab is in the mobile row (see `PaneTab`). */
  touch?: boolean
}) {
  const revealRef = useRevealTabInRow(active, touch)
  const tab = (
    <div
      ref={revealRef as React.Ref<HTMLDivElement>}
      className={cn(
        "group/file-tab inline-flex h-8 shrink-0 items-center rounded-md border border-transparent text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
        active && "bg-muted text-foreground",
        dragging && "border-transparent shadow-none ring-0",
        touch && "select-none"
      )}
      {...dragAttributes}
      {...dragListeners}
    >
      <button
        type="button"
        aria-pressed={active}
        title={displayFilePath(path)}
        className={cn(
          "flex min-w-0 flex-1 items-center gap-1.5 px-2.5 text-left",
          touch && TAB_TOUCH_SELECT_CLASS
        )}
        onClick={onSelect}
        onDoubleClick={() => {
          if (preview) onPinFile?.(path)
        }}
      >
        <ProjectFileTypeIcon path={path} />
        <span
          className={cn("block min-w-0 truncate", preview && "pr-0.5 italic")}
        >
          {fileNameFromPath(path)}
        </span>
      </button>
      {touch && !active ? (
        // No hover on a touch screen: only the selected tab has the close
        // button. A dot still marks unsaved changes.
        dirty ? (
          <span
            role="img"
            aria-label="Unsaved changes"
            className="mr-2 -ml-1 size-2 shrink-0 rounded-full bg-foreground/70"
          />
        ) : null
      ) : (
        <button
          type="button"
          aria-label={
            dirty ? `Close ${path} (unsaved changes)` : `Close ${path}`
          }
          className={cn(
            TAB_CLOSE_BUTTON_CLASS,
            dirty && "opacity-100",
            touch && TAB_TOUCH_CLOSE_CLASS
          )}
          onClick={() => {
            onCloseFile?.(path)
          }}
        >
          {dirty && !touch ? (
            <>
              <span className="size-2 rounded-full bg-foreground/70 group-hover/file-tab:hidden" />
              <XIcon className="hidden size-3 group-hover/file-tab:block" />
            </>
          ) : (
            <XIcon className="size-3" />
          )}
        </button>
      )}
    </div>
  )

  return (
    <ContextMenu>
      <ContextMenuTrigger render={tab} />
      <ContextMenuContent className="w-44">
        <ContextMenuItem onClick={() => onCloseFile?.(path)}>
          Close
        </ContextMenuItem>
        <ContextMenuItem
          disabled={tabCount <= 1}
          onClick={() => onCloseOtherFiles?.(path)}
        >
          Close others
        </ContextMenuItem>
        <ContextMenuItem
          disabled={index >= tabCount - 1}
          onClick={() => onCloseFilesToRight?.(path)}
        >
          Close to the right
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem onClick={() => onCloseAllFiles?.()}>
          Close all
        </ContextMenuItem>
        {onRevealFile ? (
          <>
            <ContextMenuSeparator />
            <ContextMenuItem onClick={() => onRevealFile(path)}>
              Reveal in Tree
            </ContextMenuItem>
          </>
        ) : null}
      </ContextMenuContent>
    </ContextMenu>
  )
}

function SortableFileViewerTab(props: {
  active: boolean
  dirty: boolean
  index: number
  onCloseAllFiles?: () => void
  onCloseFile?: (path: string) => void
  onCloseFilesToRight?: (path: string) => void
  onCloseOtherFiles?: (path: string) => void
  onPinFile?: (path: string) => void
  onRevealFile?: (path: string) => void
  onSelect?: () => void
  path: string
  preview: boolean
  tabCount: number
}) {
  const {
    attributes,
    isDragging,
    listeners,
    setNodeRef,
    transform,
    transition,
  } = useSortable({ id: fileTabRowItem(props.path) })
  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  } satisfies React.CSSProperties
  return (
    <div
      ref={setNodeRef}
      style={style}
      className={cn("shrink-0", isDragging && "opacity-0")}
    >
      <FileViewerTabContent
        {...props}
        dragAttributes={attributes}
        dragListeners={listeners}
      />
    </div>
  )
}

function CommitDiffViewerTab({
  active,
  dragging = false,
  dragListeners,
  dragAttributes,
  index,
  onCloseAllCommitDiffs,
  onCloseCommitDiff,
  onCloseCommitDiffsToRight,
  onCloseOtherCommitDiffs,
  onSelect,
  tab,
  tabCount,
  touch = false,
}: {
  active: boolean
  dragging?: boolean
  dragListeners?: ReturnType<typeof useSortable>["listeners"]
  dragAttributes?: ReturnType<typeof useSortable>["attributes"]
  index: number
  onCloseAllCommitDiffs?: () => void
  onCloseCommitDiff?: (key: string) => void
  onCloseCommitDiffsToRight?: (key: string) => void
  onCloseOtherCommitDiffs?: (key: string) => void
  onSelect?: () => void
  tab: GitCommitDiffTab
  tabCount: number
  /** The tab is in the mobile row (see `PaneTab`). */
  touch?: boolean
}) {
  const revealRef = useRevealTabInRow(active, touch)
  const tabNode = (
    <div
      ref={revealRef as React.Ref<HTMLDivElement>}
      className={cn(
        "group/tab inline-flex h-8 shrink-0 items-center rounded-md border border-transparent text-sm font-medium text-muted-foreground transition-colors select-none hover:bg-muted hover:text-foreground",
        active && "bg-muted text-foreground",
        dragging && "border-transparent shadow-none ring-0"
      )}
      {...dragAttributes}
      {...dragListeners}
    >
      <button
        type="button"
        aria-pressed={active}
        title={tab.title}
        className={cn(
          "flex min-w-0 flex-1 items-center gap-1.5 px-2.5 text-left",
          touch && TAB_TOUCH_SELECT_CLASS
        )}
        onClick={onSelect}
      >
        {tab.path ? (
          <ProjectFileTypeIcon path={tab.path} />
        ) : (
          <FileDiffIcon className="size-4 shrink-0 text-muted-foreground" />
        )}
        <span className="block min-w-0 truncate">{tab.title}</span>
      </button>
      {touch && !active ? null : (
        <button
          type="button"
          aria-label={`Close ${tab.title}`}
          className={cn(TAB_CLOSE_BUTTON_CLASS, touch && TAB_TOUCH_CLOSE_CLASS)}
          onClick={() => {
            onCloseCommitDiff?.(tab.key)
          }}
        >
          <XIcon className="size-3" />
        </button>
      )}
    </div>
  )

  return (
    <ContextMenu>
      <ContextMenuTrigger render={tabNode} />
      <ContextMenuContent className="w-44">
        <ContextMenuItem onClick={() => onCloseCommitDiff?.(tab.key)}>
          Close
        </ContextMenuItem>
        <ContextMenuItem
          disabled={tabCount <= 1}
          onClick={() => onCloseOtherCommitDiffs?.(tab.key)}
        >
          Close others
        </ContextMenuItem>
        <ContextMenuItem
          disabled={index >= tabCount - 1}
          onClick={() => onCloseCommitDiffsToRight?.(tab.key)}
        >
          Close to the right
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem onClick={() => onCloseAllCommitDiffs?.()}>
          Close all
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
}

function SortableCommitDiffViewerTab(props: {
  active: boolean
  index: number
  onCloseAllCommitDiffs?: () => void
  onCloseCommitDiff?: (key: string) => void
  onCloseCommitDiffsToRight?: (key: string) => void
  onCloseOtherCommitDiffs?: (key: string) => void
  onSelect?: () => void
  tab: GitCommitDiffTab
  tabCount: number
}) {
  const {
    attributes,
    isDragging,
    listeners,
    setNodeRef,
    transform,
    transition,
  } = useSortable({ id: commitDiffTabRowItem(props.tab.key) })
  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  } satisfies React.CSSProperties

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={cn("shrink-0", isDragging && "opacity-0")}
    >
      <CommitDiffViewerTab
        {...props}
        dragAttributes={attributes}
        dragListeners={listeners}
      />
    </div>
  )
}

function FileViewerTabOverlay({
  active,
  activePath,
  dirty,
  filePreviewPath,
  fileTabs,
}: {
  active: boolean
  activePath: string
  dirty: boolean
  filePreviewPath: string
  fileTabs: Array<string>
}) {
  const index = fileTabs.indexOf(activePath)
  if (index < 0) return null

  return (
    <FileViewerTabContent
      active={active}
      dirty={dirty}
      dragging
      index={index}
      path={activePath}
      preview={filePreviewPath === activePath}
      tabCount={fileTabs.length}
    />
  )
}

function CommitDiffViewerTabOverlay({
  active,
  tab,
}: {
  active: boolean
  tab: GitCommitDiffTab
}) {
  return (
    <CommitDiffViewerTab
      active={active}
      dragging
      index={0}
      tab={tab}
      tabCount={1}
    />
  )
}

export function RightSidebarTabStrip({
  commitDiffTabs = EMPTY_COMMIT_DIFF_TABS,
  cwd = "",
  filePreviewPath = "",
  fileTabs = EMPTY_RIGHT_SIDEBAR_FILE_TABS,
  onCloseAllCommitDiffs,
  onCloseAllFiles,
  onCloseCommitDiff,
  onCloseCommitDiffsToRight,
  onCloseFile,
  onCloseFilesToRight,
  onCloseOtherCommitDiffs,
  onCloseOtherFiles,
  onCloseBrowser,
  onOpenBrowser,
  onCloseTerminal,
  onOpenTerminal,
  onCloseIssues,
  onOpenIssues,
  onCloseLinear,
  onOpenLinear,
  linearIcon,
  closedPluginTabs = [],
  onClosePluginTab,
  onOpenPluginTab,
  pluginTabs = [],
  onCloseFiles,
  onOpenFiles,
  onOpenFileDialog,
  onPinFile,
  onRevealFile,
  onReorderCommitDiffs,
  onReorderFiles,
  onSelect,
  agentBusy = false,
  reviewTabExtra,
  rowSlot,
  selected,
  showAgent = false,
  showBrowser = false,
  browserFavicon,
  browserIndicator,
  showFiles = false,
  showHistory = false,
  showIssues = false,
  showLinear = false,
  showReview = false,
  showTerminal = false,
}: {
  commitDiffTabs?: Array<GitCommitDiffTab>
  /** The directory of the file tabs. It finds files with unsaved changes. */
  cwd?: string
  filePreviewPath?: string
  fileTabs?: Array<string>
  onCloseAllCommitDiffs?: () => void
  onCloseAllFiles?: () => void
  onCloseCommitDiff?: (key: string) => void
  onCloseCommitDiffsToRight?: (key: string) => void
  onCloseFile?: (path: string) => void
  onCloseFilesToRight?: (path: string) => void
  onCloseOtherCommitDiffs?: (key: string) => void
  onCloseOtherFiles?: (path: string) => void
  /** Close the Browser tab. The agent's browser keeps running. */
  onCloseBrowser?: () => void
  /** Add the Browser tab again; set while it is not shown. */
  onOpenBrowser?: () => void
  /** Close the Terminal tab. The terminals keep running. */
  onCloseTerminal?: () => void
  /** Add the Terminal tab again; set while it is not shown. */
  onOpenTerminal?: () => void
  onCloseIssues?: () => void
  /** Add the GitHub tab; set while it is not shown. */
  onOpenIssues?: () => void
  onCloseLinear?: () => void
  /** Add the Linear tab; set while it is not shown. */
  onOpenLinear?: () => void
  /** The icon of the Linear tab (its module loads with the sidebar). */
  linearIcon?: React.ReactNode
  /** Plugin tabs the user closed, for the + menu. */
  closedPluginTabs?: ReadonlyArray<RightSidebarPluginTab>
  /** Close a plugin tab. Its plugin stays loaded. */
  onClosePluginTab?: (id: RightSidebarPluginTabId) => void
  /** Add a closed plugin tab again. */
  onOpenPluginTab?: (id: RightSidebarPluginTabId) => void
  /** Sidebar tabs added by web plugins. They belong to the selected agent. */
  pluginTabs?: ReadonlyArray<RightSidebarPluginTab>
  onCloseFiles?: () => void
  /** Add the Files tab; set while it is not shown. */
  onOpenFiles?: () => void
  onOpenFileDialog?: () => void
  /** Make a preview file tab a pinned tab. */
  onPinFile?: (path: string) => void
  /** Show a file of a tab in the file tree. */
  onRevealFile?: (path: string) => void
  onReorderCommitDiffs?: (keys: Array<string>) => void
  onReorderFiles?: (paths: Array<string>) => void
  /** The user chose a tab. */
  onSelect: (item: TabRowItem) => void
  /** Show a dot on the Agent tab while the agent has live work there. */
  agentBusy?: boolean
  /** Shown after the Changes tab label, for example the changed file count. */
  reviewTabExtra?: React.ReactNode
  /**
   * The mobile layout has one tab row for the page. There the strip draws
   * its tabs into this element of the row (null: the row is not there yet),
   * for a touch screen: no drag to reorder, and the close button shows on
   * the selected tab only.
   */
  rowSlot?: HTMLElement | null
  /** The selected tab, or null when none of the strip's tabs is. */
  selected: TabRowItem | null
  showAgent?: boolean
  /** The Browser tab: the live view of the agent's browser. */
  showBrowser?: boolean
  /** The icon of the page in the agent's browser, as a data URL. */
  browserFavicon?: string
  /** A dot on the Browser tab, for example while the agent needs the user. */
  browserIndicator?: string
  showFiles?: boolean
  showHistory?: boolean
  /** The GitHub tab: the issues and pull requests of the project. */
  showIssues?: boolean
  /** The Linear tab: the user's Linear issues. */
  showLinear?: boolean
  showReview?: boolean
  /** The Terminal tab. Only the mobile row has one. */
  showTerminal?: boolean
}) {
  const inRow = rowSlot !== undefined
  const renderTab = ({
    extra,
    icon,
    indicator,
    label,
    onClose,
    value,
  }: {
    extra?: React.ReactNode
    icon?: React.ReactNode
    indicator?: string
    label: string
    /** A close button, as on file tabs. */
    onClose?: () => void
    value: ClosablePaneValue
  }) => {
    const tab = (
      <PaneTab
        key={value}
        active={selected === value}
        extra={extra}
        icon={icon}
        indicator={indicator}
        label={label}
        onClose={onClose}
        onSelect={() => onSelect(value)}
        touch={inRow}
      />
    )
    if (!onClose) return tab
    const closeOthers = (keep: ClosablePaneValue | null) => {
      if (keep !== "issues" && showIssues) onCloseIssues?.()
      if (keep !== "linear" && showLinear) onCloseLinear?.()
      if (keep !== "browser" && showBrowser) onCloseBrowser?.()
      if (keep !== "terminal" && showTerminal) onCloseTerminal?.()
      if (keep !== "files" && showFiles) onCloseFiles?.()
      if (hasOpenFiles) onCloseAllFiles?.()
      if (hasOpenCommitDiffs) onCloseAllCommitDiffs?.()
      for (const tab of pluginTabs)
        if (tab.id !== keep) onClosePluginTab?.(tab.id)
      if (keep) onSelect(keep)
    }
    // The same menu as on file tabs. "Others" are the other tabs that
    // close: GitHub, Browser, Terminal, Files, plugin tabs, and the file and
    // diff tabs.
    return (
      <ContextMenu key={value}>
        <ContextMenuTrigger render={tab} />
        <ContextMenuContent className="w-44">
          <ContextMenuItem onClick={onClose}>Close</ContextMenuItem>
          <ContextMenuItem onClick={() => closeOthers(value)}>
            Close others
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem onClick={() => closeOthers(null)}>
            Close all
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
    )
  }

  const fileTabIds = fileTabs.map(fileTabRowItem)
  const commitDiffTabIds = commitDiffTabs.map((tab) =>
    commitDiffTabRowItem(tab.key)
  )
  const availableMixedTabIds = [...fileTabIds, ...commitDiffTabIds]
  const availableMixedTabIdSet = new Set<string>(availableMixedTabIds)
  const [mixedTabOrder, setMixedTabOrder] = React.useState<Array<string>>([])
  const [activeDragTabId, setActiveDragTabId] = React.useState("")
  const mixedTabIds = [
    ...mixedTabOrder.filter((id) => availableMixedTabIdSet.has(id)),
    ...availableMixedTabIds.filter((id) => !mixedTabOrder.includes(id)),
  ]
  const machineId = useMachineId()
  const dirtyFilePaths = useDirtyProjectFilePaths(machineId, cwd)
  const hasOpenFiles = fileTabs.length > 0
  const hasOpenCommitDiffs = commitDiffTabs.length > 0
  const hasFileTypeIconTabs =
    hasOpenFiles || commitDiffTabs.some((tab) => Boolean(tab.path))
  const hasMixedTabs = mixedTabIds.length > 0
  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 6 },
    })
  )

  React.useEffect(() => {
    setMixedTabOrder((current) => {
      const next = [
        ...current.filter((id) => availableMixedTabIdSet.has(id)),
        ...availableMixedTabIds.filter((id) => !current.includes(id)),
      ]
      return next.length === current.length &&
        next.every((id, index) => id === current[index])
        ? current
        : next
    })
  }, [availableMixedTabIds.join("\0")])

  // The pane tabs (Agent, Changes, GitHub, …). The user can drag them into
  // another order; the order is for the window.
  const [paneTabOrder, setPaneTabOrder] = React.useState(() =>
    readStoredPaneTabOrder(pluginTabs.map((tab) => tab.id))
  )
  const pluginTabIds = pluginTabs.map((tab) => tab.id).join("\0")
  React.useEffect(() => {
    const ids = pluginTabIds
      ? (pluginTabIds.split("\0") as Array<RightSidebarPluginTabId>)
      : []
    setPaneTabOrder((current) => {
      const missing = ids.filter((id) => !current.includes(id))
      return missing.length ? [...current, ...missing] : current
    })
  }, [pluginTabIds])
  const paneTabNodes: Partial<Record<string, React.ReactNode>> = {
    agent: showAgent
      ? renderTab({
          icon: <BotIcon />,
          indicator: agentBusy ? "The agent has live work" : undefined,
          label: "Agent",
          value: "agent",
        })
      : null,
    review: showReview
      ? renderTab({
          extra: reviewTabExtra,
          icon: <DiffIcon />,
          label: "Changes",
          value: "review",
        })
      : null,
    history: showHistory
      ? renderTab({
          icon: <HistoryIcon />,
          label: "History",
          value: "history",
        })
      : null,
    issues: showIssues
      ? renderTab({
          icon: <GitHubMarkIcon />,
          label: "GitHub",
          onClose: onCloseIssues,
          value: "issues",
        })
      : null,
    linear: showLinear
      ? renderTab({
          icon: linearIcon,
          label: "Linear",
          onClose: onCloseLinear,
          value: "linear",
        })
      : null,
    browser: showBrowser
      ? renderTab({
          icon: <BrowserTabIcon favicon={browserFavicon} />,
          indicator: browserIndicator,
          label: "Browser",
          onClose: onCloseBrowser,
          value: "browser",
        })
      : null,
    files: showFiles
      ? renderTab({
          icon: <FolderTreeIcon />,
          label: "Files",
          onClose: onCloseFiles,
          value: "files",
        })
      : null,
  }
  for (const tab of pluginTabs)
    paneTabNodes[tab.id] = renderTab({
      icon: tab.icon,
      label: tab.title,
      ...(onClosePluginTab ? { onClose: () => onClosePluginTab(tab.id) } : {}),
      value: tab.id,
    })
  const paneTabs = paneTabOrder.flatMap((value) => {
    const node = paneTabNodes[value]
    return node ? [{ value, node }] : []
  })
  // The mobile row has no stored order. Browser and Terminal are views of
  // the page there, so they come first, after the row's fixed tabs.
  const rowTabNodes = [
    paneTabNodes.browser,
    showTerminal
      ? renderTab({
          icon: <SquareTerminalIcon />,
          label: "Terminal",
          onClose: onCloseTerminal,
          value: "terminal",
        })
      : null,
    ...paneTabs.flatMap((tab) => (tab.value === "browser" ? [] : [tab.node])),
  ]
  const handlePaneTabDragEnd = (event: DragEndEvent) => {
    const activeId = String(event.active.id) as PaneTabValue
    const overId = event.over ? (String(event.over.id) as PaneTabValue) : null
    if (!overId || activeId === overId) return
    const next = arrayMove(
      paneTabOrder,
      paneTabOrder.indexOf(activeId),
      paneTabOrder.indexOf(overId)
    )
    setPaneTabOrder(next)
    storePaneTabOrder(next)
  }

  const handleDragStart = (event: DragStartEvent) => {
    setActiveDragTabId(String(event.active.id))
  }
  const handleDragEnd = (event: DragEndEvent) => {
    const activeId = String(event.active.id)
    const overId = event.over ? String(event.over.id) : ""
    if (!activeId || !overId || activeId === overId) {
      setActiveDragTabId("")
      return
    }

    const oldIndex = mixedTabIds.indexOf(activeId)
    const newIndex = mixedTabIds.indexOf(overId)
    if (oldIndex === -1 || newIndex === -1) {
      setActiveDragTabId("")
      return
    }

    const nextMixedTabIds = arrayMove(mixedTabIds, oldIndex, newIndex)
    setMixedTabOrder(nextMixedTabIds)
    onReorderFiles?.(
      nextMixedTabIds.flatMap((id) => {
        const path = filePathOfTabRowItem(id)
        return path ? [path] : []
      })
    )
    onReorderCommitDiffs?.(
      nextMixedTabIds.flatMap((id) => {
        const key = commitDiffKeyOfTabRowItem(id)
        return key ? [key] : []
      })
    )
    setActiveDragTabId("")
  }
  const handleDragCancel = () => {
    setActiveDragTabId("")
  }

  // A file tab or a commit diff tab: a sortable tab on desktop, a plain
  // tab in the mobile row.
  const renderMixedTab = (id: string) => {
    const path = filePathOfTabRowItem(id)
    if (path) {
      const props = {
        active: selected === id,
        dirty: dirtyFilePaths.includes(path),
        index: fileTabs.indexOf(path),
        onCloseAllFiles,
        onCloseFile,
        onCloseFilesToRight,
        onCloseOtherFiles,
        onPinFile,
        onRevealFile,
        onSelect: () => onSelect(fileTabRowItem(path)),
        path,
        preview: filePreviewPath === path,
        tabCount: fileTabs.length,
      }
      return inRow ? (
        <FileViewerTabContent key={id} {...props} touch />
      ) : (
        <SortableFileViewerTab key={id} {...props} />
      )
    }

    const commitDiffKey = commitDiffKeyOfTabRowItem(id)
    const tab = commitDiffTabs.find(
      (candidate) => candidate.key === commitDiffKey
    )
    if (!tab) return null

    const props = {
      active: selected === id,
      index: commitDiffTabs.findIndex((candidate) => candidate.key === tab.key),
      onCloseAllCommitDiffs,
      onCloseCommitDiff,
      onCloseCommitDiffsToRight,
      onCloseOtherCommitDiffs,
      onSelect: () => onSelect(commitDiffTabRowItem(tab.key)),
      tab,
      tabCount: commitDiffTabs.length,
    }
    return inRow ? (
      <CommitDiffViewerTab key={id} {...props} touch />
    ) : (
      <SortableCommitDiffViewerTab key={id} {...props} />
    )
  }

  // The fade at the left of the "+" shows only while tabs hide under it.
  const { ref: stripRef, hidesEnd: stripHidesTabs } = useScrollEndHidden()
  const addTabButtonClass = cn(
    ADD_TAB_BUTTON_CLASS,
    inRow && ADD_TAB_BUTTON_TOUCH_CLASS
  )
  const addTabButton =
    onOpenBrowser ||
    onOpenTerminal ||
    onOpenFiles ||
    onOpenIssues ||
    onOpenLinear ||
    closedPluginTabs.length > 0 ? (
      <DropdownMenu>
        <TitleTooltip title="Add a tab">
          <DropdownMenuTrigger
            render={
              <button
                type="button"
                aria-label="Add a tab"
                className={addTabButtonClass}
              />
            }
          >
            +
          </DropdownMenuTrigger>
        </TitleTooltip>
        <DropdownMenuContent align="end" className="w-44">
          {onOpenIssues ? (
            <DropdownMenuItem onClick={onOpenIssues}>
              <GitHubMarkIcon />
              GitHub
            </DropdownMenuItem>
          ) : null}
          {onOpenLinear ? (
            <DropdownMenuItem onClick={onOpenLinear}>
              {linearIcon}
              Linear
            </DropdownMenuItem>
          ) : null}
          {onOpenBrowser ? (
            <DropdownMenuItem onClick={onOpenBrowser}>
              <GlobeIcon />
              Browser
            </DropdownMenuItem>
          ) : null}
          {onOpenTerminal ? (
            <DropdownMenuItem onClick={onOpenTerminal}>
              <SquareTerminalIcon />
              Terminal
            </DropdownMenuItem>
          ) : null}
          {onOpenFiles ? (
            <DropdownMenuItem onClick={onOpenFiles}>
              <FolderTreeIcon />
              Files
            </DropdownMenuItem>
          ) : null}
          {closedPluginTabs.map((tab) => (
            <DropdownMenuItem
              key={tab.id}
              onClick={() => onOpenPluginTab?.(tab.id)}
            >
              {tab.icon}
              {tab.title}
            </DropdownMenuItem>
          ))}
          {onOpenFileDialog ? (
            <DropdownMenuItem onClick={onOpenFileDialog}>
              <FileIcon />
              Open File…
            </DropdownMenuItem>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
    ) : onOpenFileDialog ? (
      <TitleTooltip title="Open a file">
        <button
          type="button"
          aria-label="Open a file"
          className={addTabButtonClass}
          onClick={onOpenFileDialog}
        >
          +
        </button>
      </TitleTooltip>
    ) : null
  const tabs = (
    <>
      {hasFileTypeIconTabs ? <ProjectFileIconSprite /> : null}
      {inRow ? (
        rowTabNodes
      ) : (
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          modifiers={FILE_TAB_DRAG_OVERLAY_MODIFIERS}
          onDragEnd={handlePaneTabDragEnd}
        >
          <SortableContext
            items={paneTabs.map((tab) => tab.value)}
            strategy={horizontalListSortingStrategy}
          >
            {paneTabs.map((tab) => (
              <SortablePaneTab key={tab.value} id={tab.value}>
                {tab.node}
              </SortablePaneTab>
            ))}
          </SortableContext>
        </DndContext>
      )}
      {hasOpenFiles || hasOpenCommitDiffs ? (
        <span className="mx-1 shrink-0 text-xs text-border" aria-hidden="true">
          |
        </span>
      ) : null}
      {!hasMixedTabs ? null : inRow ? (
        mixedTabIds.map(renderMixedTab)
      ) : (
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragStart={handleDragStart}
          onDragEnd={handleDragEnd}
          onDragCancel={handleDragCancel}
        >
          <SortableContext
            items={mixedTabIds}
            strategy={horizontalListSortingStrategy}
          >
            {mixedTabIds.map(renderMixedTab)}
          </SortableContext>
          <DragOverlay
            dropAnimation={null}
            modifiers={FILE_TAB_DRAG_OVERLAY_MODIFIERS}
          >
            {filePathOfTabRowItem(activeDragTabId) ? (
              <FileViewerTabOverlay
                active={selected === activeDragTabId}
                activePath={filePathOfTabRowItem(activeDragTabId)}
                dirty={dirtyFilePaths.includes(
                  filePathOfTabRowItem(activeDragTabId)
                )}
                filePreviewPath={filePreviewPath}
                fileTabs={fileTabs}
              />
            ) : commitDiffKeyOfTabRowItem(activeDragTabId) ? (
              <CommitDiffViewerTabOverlay
                active={selected === activeDragTabId}
                tab={
                  commitDiffTabs.find(
                    (candidate) =>
                      candidate.key ===
                      commitDiffKeyOfTabRowItem(activeDragTabId)
                  ) || commitDiffTabs[0]
                }
              />
            ) : null}
          </DragOverlay>
        </DndContext>
      )}
      {/* The "+" sticks to the right end. On desktop it sits in a backing
          that reaches the strip's edge, and the tabs fade out under a
          gradient at its left, so no tab shows beside or behind it. A
          sticky inset counts from inside the strip's padding, so the
          backing sticks at -right-2 to cover the padding too. */}
      {inRow ? (
        addTabButton
      ) : addTabButton ? (
        <div
          data-fade={stripHidesTabs ? "" : undefined}
          className="sticky -right-2 -mr-2 flex shrink-0 items-center self-stretch bg-background pr-2 pl-1 before:pointer-events-none before:absolute before:inset-y-0 before:right-full before:w-8 before:bg-linear-to-l before:from-background before:to-transparent before:opacity-0 before:transition-opacity data-[fade]:before:opacity-100"
        >
          {addTabButton}
        </div>
      ) : null}
    </>
  )

  if (inRow) return rowSlot ? createPortal(tabs, rowSlot) : null

  return (
    <div
      ref={stripRef}
      className="flex h-12 shrink-0 items-center gap-2 overflow-x-auto border-b border-border/70 bg-background px-2"
    >
      {tabs}
    </div>
  )
}

/**
 * Whether a sideways scroller hides content past its right end: it
 * overflows and is not scrolled to the end.
 */
function useScrollEndHidden() {
  const [element, setElement] = React.useState<HTMLElement | null>(null)
  const [hidesEnd, setHidesEnd] = React.useState(false)
  React.useLayoutEffect(() => {
    if (!element) return
    const update = () =>
      setHidesEnd(
        element.scrollLeft + element.clientWidth < element.scrollWidth - 1
      )
    update()
    const resize = new ResizeObserver(update)
    resize.observe(element)
    // The tabs change without a size change of the strip.
    const mutation = new MutationObserver(update)
    mutation.observe(element, { childList: true, subtree: true })
    element.addEventListener("scroll", update, { passive: true })
    return () => {
      resize.disconnect()
      mutation.disconnect()
      element.removeEventListener("scroll", update)
    }
  }, [element])
  return { ref: setElement, hidesEnd }
}

/** A video or audio file, played with the browser's own controls. */
function ProjectFileMedia({
  kind,
  path,
  src,
}: {
  kind: "video" | "audio"
  path: string
  src: string
}) {
  const [failed, setFailed] = React.useState(false)
  if (failed)
    return (
      <div className="p-4">
        <GitSectionNote>
          This browser cannot play {fileNameFromPath(path)}.
        </GitSectionNote>
      </div>
    )
  return (
    <div className="flex h-full min-h-0 items-center justify-center bg-muted/30 p-4">
      {kind === "video" ? (
        <video
          key={src}
          src={src}
          controls
          playsInline
          preload="metadata"
          aria-label={fileNameFromPath(path)}
          className="max-h-full max-w-full rounded-md bg-black"
          onError={() => setFailed(true)}
        />
      ) : (
        <audio
          key={src}
          src={src}
          controls
          preload="metadata"
          aria-label={fileNameFromPath(path)}
          className="w-full max-w-md"
          onError={() => setFailed(true)}
        />
      )}
    </div>
  )
}

/** The GitHub mark (Lucide has no brand icons). */
function GitHubMarkIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 .5a11.5 11.5 0 0 0-3.64 22.41c.58.1.79-.25.79-.56v-2c-3.2.7-3.88-1.37-3.88-1.37-.52-1.33-1.28-1.69-1.28-1.69-1.05-.71.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.7 1.26 3.36.96.1-.75.4-1.26.73-1.55-2.55-.29-5.24-1.28-5.24-5.68 0-1.26.45-2.28 1.19-3.09-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.17 1.18a11 11 0 0 1 5.77 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.81 1.19 1.83 1.19 3.09 0 4.41-2.69 5.39-5.25 5.67.41.36.78 1.06.78 2.14v3.17c0 .31.21.67.8.56A11.5 11.5 0 0 0 12 .5Z" />
    </svg>
  )
}

const PANE_TAB_VALUES = [
  "agent",
  "review",
  "history",
  "issues",
  "linear",
  "browser",
  "files",
] as const

type BuiltinPaneTabValue = (typeof PANE_TAB_VALUES)[number]
type PaneTabValue = BuiltinPaneTabValue | RightSidebarPluginTabId
// The tabs that `renderTab` draws: the panes, and Terminal in the mobile row.
type ClosablePaneValue = PaneTabValue | "terminal"

const PANE_TAB_ORDER_STORAGE_KEY = "smith-right-sidebar-tab-order"

/** The stored order, with new tabs added at the end. Agent is first by default. */
function readStoredPaneTabOrder(
  pluginTabIds: ReadonlyArray<RightSidebarPluginTabId>
): Array<PaneTabValue> {
  let stored: unknown = null
  try {
    stored = JSON.parse(
      safeLocalStorageGetItem(PANE_TAB_ORDER_STORAGE_KEY) || "null"
    )
  } catch {
    stored = null
  }
  const defaults: Array<PaneTabValue> = [...PANE_TAB_VALUES, ...pluginTabIds]
  const known = new Set<string>(defaults)
  const order = Array.isArray(stored)
    ? stored.filter(
        (value, index): value is PaneTabValue =>
          typeof value === "string" &&
          known.has(value) &&
          stored.indexOf(value) === index
      )
    : []
  return [...order, ...defaults.filter((value) => !order.includes(value))]
}

function storePaneTabOrder(order: Array<PaneTabValue>) {
  safeLocalStorageSetItem(PANE_TAB_ORDER_STORAGE_KEY, JSON.stringify(order))
}

/** A pane tab that the user can drag. A short move (6 px) still clicks. */
function SortablePaneTab({
  children,
  id,
}: {
  children: React.ReactNode
  id: PaneTabValue
}) {
  const { isDragging, listeners, setNodeRef, transform, transition } =
    useSortable({ id })
  return (
    <div
      ref={setNodeRef}
      style={{
        transform: CSS.Transform.toString(
          transform && { ...transform, scaleX: 1, scaleY: 1 }
        ),
        transition,
      }}
      className={cn("shrink-0", isDragging && "z-10 opacity-80")}
      {...listeners}
    >
      {children}
    </div>
  )
}

// It sticks to the right edge when the tabs scroll, so it is always there.
const ADD_TAB_BUTTON_CLASS =
  "inline-flex size-7 shrink-0 items-center justify-center rounded-md border border-transparent text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"

// In the mobile row, it reaches the right edge of the screen (the row has
// no padding there), the tabs fade out under its left edge, and its tap
// area is 44 px high.
const ADD_TAB_BUTTON_TOUCH_CLASS =
  "sticky right-0 w-10 rounded-none bg-background shadow-[-8px_0_8px_-2px_var(--background)] before:absolute before:inset-x-0 before:-inset-y-2.5"

function clampProjectFileTreeWidth(width: number) {
  if (!Number.isFinite(width)) return PROJECT_FILE_TREE_DEFAULT_WIDTH
  return Math.round(
    Math.min(
      PROJECT_FILE_TREE_MAX_WIDTH,
      Math.max(PROJECT_FILE_TREE_MIN_WIDTH, width)
    )
  )
}

function readStoredProjectFileTreeWidth() {
  const storedWidth = safeLocalStorageGetItem(
    RIGHT_SIDEBAR_FILE_TREE_WIDTH_STORAGE_KEY
  )
  if (storedWidth == null) return PROJECT_FILE_TREE_DEFAULT_WIDTH

  return clampProjectFileTreeWidth(Number(storedWidth))
}

const projectFileTreeWidthListeners = new Set<() => void>()

function subscribeProjectFileTreeWidth(listener: () => void) {
  projectFileTreeWidthListeners.add(listener)
  return () => {
    projectFileTreeWidthListeners.delete(listener)
  }
}

function readServerProjectFileTreeWidth() {
  return PROJECT_FILE_TREE_DEFAULT_WIDTH
}

function storeProjectFileTreeWidth(width: number) {
  safeLocalStorageSetItem(
    RIGHT_SIDEBAR_FILE_TREE_WIDTH_STORAGE_KEY,
    String(clampProjectFileTreeWidth(width))
  )
  for (const listener of projectFileTreeWidthListeners) {
    listener()
  }
}

function FileTreeResizeHandle({
  onResize,
  width,
}: {
  onResize: (width: number) => void
  width: number
}) {
  const resizeTo = (nextWidth: number) => {
    onResize(clampProjectFileTreeWidth(nextWidth))
  }

  return (
    <div
      role="separator"
      aria-label="Resize file tree"
      aria-orientation="vertical"
      tabIndex={0}
      className={cn(
        "absolute inset-y-0 left-0 z-20 w-3 -translate-x-1/2 cursor-col-resize touch-none bg-transparent outline-hidden after:absolute after:inset-y-0 after:left-1/2 after:w-px after:bg-border/70 focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-offset-1",
        resizeRailPrimaryInteractiveClass
      )}
      onKeyDown={(event) => {
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return
        event.preventDefault()
        const delta = event.shiftKey ? 48 : 16
        // The tree is at the right, so its handle is on its left edge.
        resizeTo(width + (event.key === "ArrowLeft" ? delta : -delta))
      }}
      onPointerDown={(event) => {
        if (event.button !== 0) return
        event.preventDefault()

        const startX = event.clientX
        const startWidth = width
        const previousCursor = document.body.style.cursor
        const previousUserSelect = document.body.style.userSelect
        const cleanupGlobalResizeCursor =
          installGlobalResizeCursor("col-resize")

        Object.assign(document.body.style, {
          cursor: "col-resize",
          userSelect: "none",
        })

        const handlePointerMove = (moveEvent: PointerEvent) => {
          resizeTo(startWidth - (moveEvent.clientX - startX))
        }
        const handlePointerUp = () => {
          cleanupGlobalResizeCursor()
          Object.assign(document.body.style, {
            cursor: previousCursor,
            userSelect: previousUserSelect,
          })
          document.removeEventListener("pointermove", handlePointerMove)
          document.removeEventListener("pointerup", handlePointerUp)
          document.removeEventListener("pointercancel", handlePointerUp)
        }

        document.addEventListener("pointermove", handlePointerMove)
        document.addEventListener("pointerup", handlePointerUp)
        document.addEventListener("pointercancel", handlePointerUp)
      }}
    />
  )
}

export function ProjectFileTreePane({
  viewerContextId,
  cwd,
  active,
  activeFilePath,
  onOpenFile,
  onTreeHistoryChange,
  previewMode,
  revealNonce,
  treeHistory,
}: GitScopedProps & {
  activeFilePath: string
  onOpenFile: (path: string, options?: OpenProjectFileOptions) => void
  onTreeHistoryChange?: (history: FileTreeHistory | null) => void
  previewMode: ProjectFilesPreviewMode
  revealNonce?: number
  treeHistory?: FileTreeHistory | null
}) {
  const fileTreeWidth = React.useSyncExternalStore(
    subscribeProjectFileTreeWidth,
    readStoredProjectFileTreeWidth,
    readServerProjectFileTreeWidth
  )

  const setFileTreeWidth = (nextWidth: number) => {
    storeProjectFileTreeWidth(nextWidth)
  }

  return (
    <div
      className="relative min-h-0 shrink-0 overflow-visible border-l border-border/70"
      style={{
        width: `${fileTreeWidth}px`,
        maxWidth: "70%",
      }}
    >
      <div className="h-full min-h-0 overflow-hidden">
        <ProjectFilesWorkspace
          viewerContextId={viewerContextId}
          cwd={cwd}
          active={active}
          activeFilePath={activeFilePath}
          onCloseFile={() => {}}
          onOpenFile={onOpenFile}
          onTreeHistoryChange={onTreeHistoryChange}
          previewMode={previewMode}
          revealActiveFileOnMount
          revealNonce={revealNonce}
          treeHistory={treeHistory}
        />
      </div>
      <FileTreeResizeHandle width={fileTreeWidth} onResize={setFileTreeWidth} />
    </div>
  )
}

function fileNameFromPath(path: string) {
  const parts = path.split("/").filter(Boolean)
  return parts.at(-1) || path
}

export function FilePathBreadcrumb({
  fileTreeCollapsed = false,
  onFileTreeCollapsedChange,
  onRevealInTree,
  path,
}: {
  fileTreeCollapsed?: boolean
  onFileTreeCollapsedChange?: (collapsed: boolean) => void
  /** Show the file in the tree: its folder, opened, and scrolled to. */
  onRevealInTree?: (path: string) => void
  path: string
}) {
  // A file outside the project shows its full path, with `~` for home.
  const outside = isOutsideFilePath(path)
  const shown = displayFilePath(path)
  const parts = shown.split("/").filter(Boolean)
  if (outside && shown.startsWith("/")) parts.unshift("/")

  if (parts.length === 0) return null

  return (
    <div className="flex h-10 shrink-0 items-center gap-2 border-b border-border/70 bg-background px-3">
      <div className="min-w-0 flex-1 overflow-x-auto">
        <Breadcrumb title={shown}>
          <BreadcrumbList className="flex-nowrap gap-1 font-mono text-xs whitespace-nowrap">
            {parts.map((part, index) => {
              const isLast = index === parts.length - 1
              const key = `${index}:${part}`

              return (
                <React.Fragment key={key}>
                  {index > 0 && parts[index - 1] !== "/" ? (
                    <BreadcrumbSeparator className="text-muted-foreground/60" />
                  ) : null}
                  <BreadcrumbItem className="min-w-0 shrink-0">
                    {isLast ? (
                      <BreadcrumbPage className="max-w-80 truncate font-mono text-xs font-medium">
                        {part}
                      </BreadcrumbPage>
                    ) : (
                      <span className="max-w-40 truncate text-muted-foreground">
                        {part}
                      </span>
                    )}
                  </BreadcrumbItem>
                </React.Fragment>
              )
            })}
          </BreadcrumbList>
        </Breadcrumb>
      </div>
      {outside ? <OutsideProjectMarker /> : null}
      {onRevealInTree ? (
        <TitleTooltip title="Reveal in Tree">
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="Reveal in Tree"
            onClick={() => {
              onRevealInTree(path)
            }}
          >
            <LocateFixedIcon />
          </Button>
        </TitleTooltip>
      ) : null}
      {onFileTreeCollapsedChange ? (
        <TitleTooltip
          title={fileTreeCollapsed ? "Show file tree" : "Collapse file tree"}
        >
          <button
            type="button"
            aria-pressed={fileTreeCollapsed}
            aria-label={
              fileTreeCollapsed ? "Show file tree" : "Collapse file tree"
            }
            className="inline-flex size-7 shrink-0 items-center justify-center rounded-md border border-transparent text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            onClick={() => {
              onFileTreeCollapsedChange(!fileTreeCollapsed)
            }}
          >
            {fileTreeCollapsed ? (
              <PanelRightOpenIcon className="size-4" />
            ) : (
              <PanelRightCloseIcon className="size-4" />
            )}
          </button>
        </TitleTooltip>
      ) : null}
    </div>
  )
}

/** Tells that the open file is not in the agent's folder. */
function OutsideProjectMarker() {
  return (
    <TitleTooltip title="This file is not in the agent's folder">
      <span className="inline-flex shrink-0 items-center gap-1 rounded-sm border border-border/70 px-1.5 py-0.5 text-[11px] font-medium whitespace-nowrap text-muted-foreground">
        <FolderOutputIcon aria-hidden="true" className="size-3" />
        Outside project
      </span>
    </TitleTooltip>
  )
}

/** Copy the whole file as text (the Markdown source of a Markdown file). */
function CopyFileButton({
  text,
  disabled,
}: {
  text: string
  disabled?: boolean
}) {
  const [copied, setCopied] = React.useState(false)
  React.useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopied(false), 1500)
    return () => window.clearTimeout(timer)
  }, [copied])
  return (
    <TitleTooltip title={copied ? "Copied" : "Copy file"}>
      <Button
        type="button"
        variant="outline"
        size="icon-sm"
        aria-label={copied ? "Copied" : "Copy file"}
        disabled={disabled}
        onClick={() => {
          void copyTextToClipboard(text).then(
            () => setCopied(true),
            (error: unknown) =>
              toast.error(
                error instanceof Error ? error.message : "Could not copy"
              )
          )
        }}
      >
        {copied ? <CheckIcon /> : <CopyIcon />}
      </Button>
    </TitleTooltip>
  )
}
