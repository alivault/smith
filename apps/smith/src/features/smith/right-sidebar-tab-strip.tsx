import * as React from "react"
import { createPortal } from "react-dom"
import type { Modifier } from "@dnd-kit/core"
import {
  closestCenter,
  DndContext,
  DragOverlay,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core"
import {
  arrayMove,
  horizontalListSortingStrategy,
  SortableContext,
  useSortable,
} from "@dnd-kit/sortable"
import { CSS } from "@dnd-kit/utilities"
import {
  FileDiffIcon,
  FileIcon,
  FolderTreeIcon,
  DiffIcon,
  HistoryIcon,
  GlobeIcon,
  SquareTerminalIcon,
  XIcon,
} from "lucide-react"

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
import { TitleTooltip } from "@/components/ui/tooltip"
import { useDirtyProjectFilePaths } from "@/features/smith/project-file-edits"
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
import { fileNameFromPath } from "@/features/smith/right-sidebar-project-files"
import type { RightSidebarPluginTab } from "@/features/smith/plugins/contract"
import type {
  GitCommitDiffTab,
  RightSidebarPluginTabId,
} from "@/features/smith/right-sidebar-types"
import { safeLocalStorageGetItem, safeLocalStorageSetItem } from "@/lib/smith"
import { cn } from "@/lib/utils"
import { useMachineId } from "@/lib/smith/machine-context"
import { displayFilePath } from "@/lib/smith/file-paths"

const restrictFileTabDragOverlayToHorizontalAxis: Modifier = ({
  transform,
}) => ({
  ...transform,
  y: 0,
})
const FILE_TAB_DRAG_OVERLAY_MODIFIERS = [
  restrictFileTabDragOverlayToHorizontalAxis,
]

const EMPTY_RIGHT_SIDEBAR_FILE_TABS: Array<string> = []
const EMPTY_COMMIT_DIFF_TABS: Array<GitCommitDiffTab> = []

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
  pluginTabIndicators = new Map(),
  onCloseFiles,
  onOpenFiles,
  onOpenFileDialog,
  onPinFile,
  onRevealFile,
  onReorderCommitDiffs,
  onReorderFiles,
  onSelect,
  reviewTabExtra,
  rowSlot,
  selected,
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
  /** A short indicator for each plugin tab that has live work. */
  pluginTabIndicators?: ReadonlyMap<RightSidebarPluginTabId, string>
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

  // The pane tabs (Changes, GitHub, …). The user can drag them into another
  // order; the order is for the window.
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
      indicator: pluginTabIndicators.get(tab.id),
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

/** The GitHub mark (Lucide has no brand icons). */
function GitHubMarkIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 .5a11.5 11.5 0 0 0-3.64 22.41c.58.1.79-.25.79-.56v-2c-3.2.7-3.88-1.37-3.88-1.37-.52-1.33-1.28-1.69-1.28-1.69-1.05-.71.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.7 1.26 3.36.96.1-.75.4-1.26.73-1.55-2.55-.29-5.24-1.28-5.24-5.68 0-1.26.45-2.28 1.19-3.09-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.17 1.18a11 11 0 0 1 5.77 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.81 1.19 1.83 1.19 3.09 0 4.41-2.69 5.39-5.25 5.67.41.36.78 1.06.78 2.14v3.17c0 .31.21.67.8.56A11.5 11.5 0 0 0 12 .5Z" />
    </svg>
  )
}

const PANE_TAB_VALUES = [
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

/** The stored order, with new tabs added at the end. */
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
