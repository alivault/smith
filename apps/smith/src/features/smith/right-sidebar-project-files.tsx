import * as React from "react"
import { preloadableLazy } from "@/lib/preloadable-lazy"
import {
  type FileTreeDirectoryHandle,
  type FileTreeItemHandle,
  type GitStatusEntry,
} from "@pierre/trees"
import { FileTree as PierreFileTree, useFileTree } from "@pierre/trees/react"
import { copyTextToClipboard } from "@/lib/clipboard"
import { toast } from "@/lib/smith/toast"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import {
  ArrowLeftIcon,
  CheckIcon,
  CopyIcon,
  FolderOutputIcon,
  LocateFixedIcon,
  PanelRightCloseIcon,
  PanelRightOpenIcon,
  PencilIcon,
  RotateCcwIcon,
  SearchIcon,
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
import { FIND_SHORTCUT } from "@/features/smith/conversation-search"
import { useFindShortcut } from "@/features/smith/use-find-shortcut"
import { useFileLineComments } from "@/features/smith/file-line-comments"
import { takeFileReveal, useFileReveal } from "@/features/smith/file-reveal"
import { useProjectFileEditing } from "@/features/smith/project-file-editing"
import {
  ProjectFileImage,
  isSvgFilePath,
} from "@/features/smith/project-file-image"
import type { ProjectFileModelHandle } from "@/features/smith/project-file-model"
import { formatBytes } from "@/features/smith/resources-dialog"
import { smithQueryKeys } from "@/features/smith/query-keys"
import {
  ProjectFileIconSprite,
  ProjectFileTypeIcon,
} from "@/features/smith/right-sidebar-file-icons"
import {
  useGitAvailable,
  useMachineFeature,
} from "@/features/smith/machine-store"
import { gitChangesQueryOptions } from "@/features/smith/right-sidebar-git-data"
import { GitSectionNote } from "@/features/smith/right-sidebar-section-note"
import {
  getErrorMessage,
  normalizeCwd,
} from "@/features/smith/right-sidebar-shared"
import type {
  GitScopedProps,
  OpenProjectFileOptions,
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
import {
  useFileChangeDialogs,
  type FileChangeRequest,
} from "@/features/smith/file-change-dialogs"
import {
  FILE_TREE_MENU_ROW_CSS,
  FileTreeMenu,
} from "@/features/smith/file-tree-menu"
import { compareBrowseTreeRows } from "@/features/smith/file-tree-browse"
import {
  FILE_TREE_BACK_SHORTCUT,
  FILE_TREE_FORWARD_SHORTCUT,
  FileTreePathBar,
  joinTreeFolder,
  useBrowseTree,
} from "@/features/smith/right-sidebar-file-tree-nav"

type ProjectFileTreeData = Extract<ProjectFileTreeResponse, { ok: true }>
type ProjectFileReadData = Extract<ProjectFileReadResponse, { ok: true }>

const EMPTY_PROJECT_FILE_PATHS: Array<string> = []
const EMPTY_GIT_CHANGE_FILES: Array<GitChangeFile> = []
const EMPTY_GIT_STATUS: Array<GitStatusEntry> = []

const projectFileEditor = preloadableLazy(async () => {
  const module = await import("@/features/smith/project-file-editor")
  return module.default
})
const ProjectFileEditor = projectFileEditor.Component

export function preloadProjectFileEditor() {
  return projectFileEditor.preload()
}
const FIND_SHORTCUT_LABEL = formatShortcutLabel(FIND_SHORTCUT)
const ProjectFileModel = preloadableLazy(async () => {
  const module = await import("@/features/smith/project-file-model")
  return module.default
}).Component

const SAVE_SHORTCUT_LABEL = formatShortcutLabel("Mod+S")

const PROJECT_FILE_QUERY_STALE_TIME_MS = 1000 * 30
const PROJECT_FILE_QUERY_GC_TIME_MS = 1000 * 60 * 10
const PROJECT_FILE_TREE_DEFAULT_WIDTH = 320
const PROJECT_FILE_TREE_MIN_WIDTH = 220
const PROJECT_FILE_TREE_MAX_WIDTH = 720
const PROJECT_FILE_TREE_MAX_PART = "70%"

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
    /* The tree follows the system by itself, but the theme of Smith can be
       dark on a light system. */
    color-scheme: inherit;
    --trees-search-bg-override: transparent;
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
  ${FILE_TREE_MENU_ROW_CSS}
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

function ProjectFileTree({
  browse = false,
  cwd,
  gitStatus,
  onAskFileChange,
  onCollapseAllChange,
  onOpenFolders,
  onShowFolder,
  paths,
  revealNonce = 0,
  revealSelectedPathOnMount = false,
  root,
  selectablePaths,
  selectedPath,
  unloadedFolders,
  onSelectFile,
}: {
  browse?: boolean
  cwd: string
  gitStatus: Array<GitStatusEntry>
  onAskFileChange?: (request: FileChangeRequest) => void
  onCollapseAllChange: (collapseAll: (() => void) | null) => void
  onOpenFolders?: (folders: Array<string>) => void
  onShowFolder?: (folder: string) => void
  paths: Array<string>
  revealNonce?: number
  revealSelectedPathOnMount?: boolean
  root: string
  selectablePaths?: Set<string>
  selectedPath: string
  unloadedFolders?: Array<string>
  onSelectFile: (path: string, options?: OpenProjectFileOptions) => void
}) {
  const isFile = (path: string) =>
    !path.endsWith("/") && (selectablePaths?.has(path) ?? true)
  const isFileRef = useLatestRef(isFile)
  const onSelectFileRef = useLatestRef(onSelectFile)
  const onOpenFoldersRef = useLatestRef(onOpenFolders)
  const unloadedFoldersRef = useLatestRef(unloadedFolders)
  const pathsRef = React.useRef(paths)
  const revealPathRef = React.useRef(
    revealSelectedPathOnMount ? selectedPath : ""
  )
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
      if (!path || !isFileRef.current(path)) return
      if (path === shownPathRef.current) return
      onSelectFileRef.current(path)
    },
    search: true,
    ...(browse ? { sort: compareBrowseTreeRows } : {}),
    unsafeCSS: GIT_FILE_TREE_UNSAFE_CSS,
  })

  React.useEffect(() => {
    const previousPaths = pathsRef.current
    if (previousPaths === paths) return

    pathsRef.current = paths
    const expandedPaths = getProjectFileExpandedDirectoryPaths(
      model,
      previousPaths,
      paths
    )
    model.resetPaths(paths, { initialExpandedPaths: expandedPaths })
    for (const directoryPath of expandedPaths) {
      const directory = model.getItem(directoryPath)
      if (isFileTreeDirectoryHandle(directory) && !directory.isExpanded())
        directory.expand()
    }
  }, [model, paths])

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

  const collapseAllFolders = React.useCallback(() => {
    for (const directoryPath of getProjectFileDirectoryPaths(
      pathsRef.current
    )) {
      const directory = model.getItem(directoryPath)
      if (isFileTreeDirectoryHandle(directory) && directory.isExpanded())
        directory.collapse()
    }
  }, [model])

  React.useEffect(() => {
    const directories = getProjectFileDirectoryPaths(paths)
    const check = () => {
      const anyOpen = directories.some((directoryPath) => {
        const directory = model.getItem(directoryPath)
        return isFileTreeDirectoryHandle(directory) && directory.isExpanded()
      })
      onCollapseAllChange(anyOpen ? collapseAllFolders : null)
    }
    check()
    let queued = false
    let stopped = false
    const unsubscribe = model.subscribe(() => {
      if (queued) return
      queued = true
      queueMicrotask(() => {
        queued = false
        if (!stopped) check()
      })
    })
    return () => {
      stopped = true
      unsubscribe()
      onCollapseAllChange(null)
    }
  }, [collapseAllFolders, model, onCollapseAllChange, paths])

  React.useEffect(() => {
    model.setGitStatus(gitStatus)
  }, [gitStatus, model])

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

  const toggleAllFolders = (path: string) => {
    window.requestAnimationFrame(() => {
      const item = model.getItem(path)
      if (!isFileTreeDirectoryHandle(item)) return
      const open = item.isExpanded()
      if (open) {
        for (const directoryPath of getProjectFileDirectoryPaths(
          paths
        ).toReversed()) {
          if (!directoryPath.startsWith(path)) continue
          const directory = model.getItem(directoryPath)
          if (isFileTreeDirectoryHandle(directory)) directory.expand()
        }
        return
      }
      collapseAllFolders()
      model.focusNearestPath(path)
    })
  }

  const openFocusedFile = (options?: OpenProjectFileOptions) => {
    window.requestAnimationFrame(() => {
      const path = model.getFocusedPath()
      if (!path || !isFileRef.current(path)) return
      onSelectFileRef.current(path, options)
    })
  }

  return (
    <FileTreeMenu
      root={root}
      cwd={cwd}
      statusOf={(path) =>
        gitStatus.find((entry) => entry.path === path)?.status
      }
      isEntry={(path) => path.endsWith("/") || isFile(path)}
      onAskFileChange={onAskFileChange}
      onExpandFolder={(path) => {
        const directory = model.getItem(path)
        if (isFileTreeDirectoryHandle(directory)) directory.expand()
      }}
      onOpenInNewTab={(path) => onSelectFile(path, { pin: true })}
      onShowFolder={onShowFolder}
    >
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
    </FileTreeMenu>
  )
}

export type ProjectFilesPreviewMode = "external" | "inline"

function BrowseFolderTree({
  viewerContextId,
  cwd,
  root,
  active,
  activeFilePath,
  revealNonce,
  revealSelectedPathOnMount,
  onCollapseAllChange,
  onAskFileChange,
  onOpenFile,
  onShowFolder,
}: {
  viewerContextId: string
  cwd: string
  root: string
  active: boolean
  activeFilePath: string
  revealNonce: number
  revealSelectedPathOnMount: boolean
  onCollapseAllChange: (collapseAll: (() => void) | null) => void
  onAskFileChange?: (request: FileChangeRequest) => void
  onOpenFile: (path: string, options?: OpenProjectFileOptions) => void
  onShowFolder?: (folder: string) => void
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
      root={root}
      cwd={cwd}
      onAskFileChange={onAskFileChange}
      onShowFolder={onShowFolder}
      gitStatus={EMPTY_GIT_STATUS}
      paths={tree.paths}
      selectablePaths={tree.files}
      unloadedFolders={tree.unloaded}
      onCollapseAllChange={onCollapseAllChange}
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
  onTreeHistoryChange?: (history: FileTreeHistory | null) => void
  previewMode?: ProjectFilesPreviewMode
  revealActiveFileOnMount?: boolean
  revealNonce?: number
  treeHistory?: FileTreeHistory | null
}) {
  const machineId = useMachineId()
  const isMobile = useIsMobile()
  const normalizedCwd = normalizeCwd(cwd)
  const inlinePreview = previewMode === "inline"
  const showInlinePreview = inlinePreview && Boolean(activeFilePath)
  const cwdFolder = trimFolder(normalizedCwd)
  const root = fileTreeRoot(treeHistory, cwdFolder)
  const projectPrefix = folderInCwd(root, cwdFolder)
  const browsing = projectPrefix === null
  const fileTreeQuery = useQuery({
    ...projectFileTreeQueryOptions({
      machineId,
      viewerContextId,
      cwd: normalizedCwd,
    }),
    enabled: Boolean(active && viewerContextId && normalizedCwd),
    select: (data) => [...data.paths, ...(data.emptyFolders ?? [])],
    notifyOnChangeProps: ["data", "isPending", "error"],
  })
  const gitAvailable = useGitAvailable()
  const gitFilesQuery = useQuery({
    ...gitChangesQueryOptions({
      machineId,
      viewerContextId,
      cwd: normalizedCwd,
      scope: "files",
    }),
    enabled: Boolean(
      gitAvailable && active && viewerContextId && normalizedCwd && !browsing
    ),
    select: (data) => data.files ?? [],
    notifyOnChangeProps: ["data"],
  })
  const projectPaths = fileTreeQuery.data ?? EMPTY_PROJECT_FILE_PATHS
  const gitFiles =
    (gitAvailable && gitFilesQuery.data) || EMPTY_GIT_CHANGE_FILES
  const paths = React.useMemo(
    () => getProjectFileTreePaths(projectPaths, gitFiles),
    [projectPaths, gitFiles]
  )
  const prefix = projectPrefix ?? ""
  const treePaths = React.useMemo(
    () =>
      prefix
        ? paths
            .filter((path) => path.startsWith(prefix) && path !== prefix)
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
  const treeKey = `${browsing ? "browse" : "project"}:${root}`
  const [firstTreeKey] = React.useState(treeKey)
  const revealOnMount = revealActiveFileOnMount && treeKey === firstTreeKey

  const [collapseAll, setCollapseAll] = React.useState<(() => void) | null>(
    null
  )
  const changeCollapseAll = React.useCallback(
    (next: (() => void) | null) => setCollapseAll(() => next),
    []
  )

  const navigate = (folder: string) => {
    onTreeHistoryChange?.(pushFileTreeRoot(treeHistory, cwdFolder, folder))
  }
  const showFolder = onTreeHistoryChange ? navigate : undefined
  const canChangeFiles = useMachineFeature("project-file-changes")
  const { askFileChange, dialogs } = useFileChangeDialogs({
    viewerContextId,
    cwd: cwdFolder,
    onOpenFile: (path) => onOpenFile(path, { pin: true }),
  })
  const back = () => {
    if (canGoBack(treeHistory)) onTreeHistoryChange?.(goBack(treeHistory))
  }
  const forward = () => {
    if (canGoForward(treeHistory)) onTreeHistoryChange?.(goForward(treeHistory))
  }

  return (
    <div
      className={cn(
        "h-full min-h-0 overflow-hidden",
        inlinePreview ? "relative flex flex-col" : "flex flex-col"
      )}
      onKeyDown={(event) => {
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
        {onTreeHistoryChange && cwdFolder ? (
          <FileTreePathBar
            root={root}
            cwd={cwdFolder}
            history={treeHistory}
            compact={isMobile}
            onCollapseAll={collapseAll}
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
              onCollapseAllChange={changeCollapseAll}
              onAskFileChange={canChangeFiles ? askFileChange : undefined}
              onOpenFile={onOpenFile}
              onShowFolder={showFolder}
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
              root={root}
              cwd={cwdFolder}
              onAskFileChange={canChangeFiles ? askFileChange : undefined}
              onShowFolder={showFolder}
              gitStatus={gitStatus}
              onCollapseAllChange={changeCollapseAll}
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
      {dialogs}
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
  const commentsBlocked = Boolean(edit && editing.dirty)
  const [findAsked, setFindAsked] = React.useState(false)
  const content = fileQuery.data?.content ?? ""
  const image = fileQuery.data?.image
  const media = fileQuery.data?.media
  const model = fileQuery.data?.model
  const isPlayedOrDrawn = Boolean(image || media || model)
  const modelRef = React.useRef<ProjectFileModelHandle>(null)
  const isMarkdownFile = isMarkdownFilePath(path)
  const isSvgFile = isSvgFilePath(path)
  const hasPreview = isMarkdownFile || isSvgFile
  const [markdownViewModes, setMarkdownViewModes] = React.useState<
    Record<string, MarkdownFileViewMode>
  >({})
  const [imageSize, setImageSize] = React.useState<
    { width: number; height: number } | undefined
  >()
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
  const rawFileUrl = (rawPath: string, version?: string) =>
    buildRequestUrl("/api/files/raw", {
      machineId,
      contextId: viewerContextId,
      searchParams: { cwd: normalizedCwd, path: rawPath, v: version },
    })
  const imageSrc =
    fileQuery.data && (isPlayedOrDrawn || isSvgFile)
      ? rawFileUrl(path, fileQuery.data.version)
      : undefined
  const canEdit =
    Boolean(fileQuery.data) && !fileQuery.error && !isPlayedOrDrawn
  const canFind = Boolean(edit) || canEdit
  const findInFile = () => {
    if (hasPreview && !edit)
      setMarkdownViewModes((current) => ({ ...current, [path]: "source" }))
    setFindAsked(true)
  }
  const placeRef = useFindShortcut(active && canFind, findInFile)
  if (!path) {
    return (
      <div className="flex h-full items-center justify-center p-6 text-center text-sm text-muted-foreground">
        Select a file to preview it.
      </div>
    )
  }

  return (
    <div ref={placeRef} className="flex h-full min-h-0 flex-col bg-background">
      <div className="flex h-10 shrink-0 items-center justify-between gap-3 border-b border-border/70 px-3">
        <div className="flex min-w-0 items-center gap-2 truncate text-xs font-medium text-muted-foreground">
          {edit ? (
            <span>{editing.dirty ? "Unsaved changes" : "Editing"}</span>
          ) : media || model ? (
            <span className="truncate">
              {formatBytes((media ?? model)?.size ?? 0)}
            </span>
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
          {model ? (
            <TitleTooltip title="Reset view">
              <Button
                type="button"
                variant="outline"
                size="icon-sm"
                aria-label="Reset view"
                onClick={() => modelRef.current?.resetView()}
              >
                <RotateCcwIcon />
              </Button>
            </TitleTooltip>
          ) : null}
          {isPlayedOrDrawn ? null : (
            <TitleTooltip title="Find" kbd={FIND_SHORTCUT_LABEL}>
              <Button
                type="button"
                variant="outline"
                size="icon-sm"
                aria-label="Find in this file"
                disabled={!canFind}
                onClick={findInFile}
              >
                <SearchIcon />
              </Button>
            </TitleTooltip>
          )}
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
          ) : isPlayedOrDrawn ? null : (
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
        ) : !edit && model && imageSrc ? (
          <React.Suspense
            fallback={
              <div className="p-4">
                <GitSectionNote>
                  <Spinner /> Loading model…
                </GitSectionNote>
              </div>
            }
          >
            <ProjectFileModel
              ref={modelRef}
              key={path}
              active={active}
              name={fileNameFromPath(path)}
              source={{
                format: model.format,
                url: imageSrc,
                folder: absoluteFilePath(path, normalizedCwd).replace(
                  /[^/]+$/,
                  ""
                ),
                rawUrl: rawFileUrl,
              }}
            />
          </React.Suspense>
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
              findAsked={findAsked}
              onFindShown={() => setFindAsked(false)}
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
        "absolute inset-y-0 left-0 z-20 w-3 -translate-x-1/2 cursor-col-resize touch-none bg-transparent outline-hidden after:absolute after:inset-y-0 after:left-1/2 after:w-px focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-offset-1",
        resizeRailPrimaryInteractiveClass
      )}
      onKeyDown={(event) => {
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return
        event.preventDefault()
        const delta = event.shiftKey ? 48 : 16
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

export function useProjectFileTreePaneWidth() {
  const width = React.useSyncExternalStore(
    subscribeProjectFileTreeWidth,
    readStoredProjectFileTreeWidth,
    readServerProjectFileTreeWidth
  )
  return `min(${width}px, ${PROJECT_FILE_TREE_MAX_PART})`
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
      className="pointer-events-auto relative min-h-0 shrink-0 overflow-visible border-l border-border/70"
      style={{
        width: `${fileTreeWidth}px`,
        maxWidth: PROJECT_FILE_TREE_MAX_PART,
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
  onRevealInTree?: (path: string) => void
  path: string
}) {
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
