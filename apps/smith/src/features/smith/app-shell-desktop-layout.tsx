import * as React from "react"

import { resizeRailPrimaryInteractiveClass } from "@/components/ui/resize-rail"
import { Spinner } from "@/components/ui/spinner"
import { BotIcon, DiffIcon, MessageSquareIcon } from "lucide-react"

import {
  useLatestRef,
  sameStringArray,
} from "@/features/smith/app-shell-common"
import {
  AppShellAgentContent,
  type AppShellAgentContentProps,
} from "@/features/smith/app-shell-agent-content"
import type { ComposerDiffLineComment } from "@/features/smith/app-shell-composer-state"
import type { AppShellUiState } from "@/features/smith/app-shell-types"
import { GitChangesTabCount } from "@/features/smith/right-sidebar-git-header-actions"
import { PaneTab } from "@/features/smith/pane-tab"
import {
  mobileSidebarTab,
  selectedTabRowItem,
  type MobileView,
  type TabRowItem,
} from "@/features/smith/tab-row"
import {
  selectRightSidebarHasVisibleFiles,
  selectRightSidebarVisibleFileTabs,
  revealRightSidebarFileInTree,
  setRightSidebarActiveTab,
  setRightSidebarFileTreeHistory,
  type AppShellRightSidebarState,
  type OpenFileViewTabOptions,
} from "@/features/smith/app-shell-right-sidebar-state"
import { MachineConnectionBanner } from "@/features/smith/machines"
import { normalizeCwd } from "@/features/smith/right-sidebar-shared"
import { JobFocusWatcher } from "@/features/smith/agent/job-state"
import {
  applyStoreAction,
  setStoreField,
  useSelector,
  type SmithStore,
} from "@/features/smith/tanstack-store-utils"
import {
  getSidebarHorizontalResizeCursor,
  getSidebarResizeTargetMinimumSize,
  getSidebarVerticalResizeCursor,
  installGlobalResizeCursor,
  type SidebarHorizontalResizeCursor,
  type SidebarVerticalResizeCursor,
} from "@/hooks/use-sidebar-resize"
import {
  focusShellSide,
  SHELL_RIGHT_MIN_WIDTH,
  updateShellLayout,
  useShellLayout,
} from "@/hooks/use-shell-layout"
import {
  RIGHT_SIDEBAR_WIDTHS_STORAGE_KEY,
  TERMINAL_PANEL_HEIGHT_STORAGE_KEY,
  safeLocalStorageGetItem,
  safeLocalStorageSetItem,
} from "@/lib/smith"
import type { AgentState } from "@/lib/smith"
import { useMachineFeature } from "@/features/smith/machine-store"
import { preloadableLazy } from "@/lib/preloadable-lazy"

const loadRightSidebar = () => import("@/features/smith/right-sidebar")
const rightSidebar = preloadableLazy(async () => {
  const module = await loadRightSidebar()
  return module.RightSidebar
})
const RightSidebar = rightSidebar.Component

let rightSidebarPreloaded = false

/**
 * Load the code of the right sidebar and of its file editor when the page
 * is idle, one time. Without this, the first file that opens waits for
 * three chunks in a row (the sidebar, the editor, CodeMirror), runs them in
 * the frames of the click, and each lazy component shows its fallback for
 * at least 300 ms (React's Suspense throttle). Preloaded, they render at
 * once (see preloadable-lazy.tsx).
 */
function preloadRightSidebarWhenIdle() {
  if (rightSidebarPreloaded || typeof window === "undefined") return
  rightSidebarPreloaded = true
  const load = () => {
    void rightSidebar
      .preload()
      .then(() => loadRightSidebar())
      .then((module) => module.preloadProjectFileEditor())
      .catch(() => {
        // The lazy components load the code again when they show.
      })
  }
  if (typeof window.requestIdleCallback === "function") {
    window.requestIdleCallback(load, { timeout: 5000 })
  } else {
    // Safari has no requestIdleCallback: load after the current task.
    setTimeout(load, 0)
  }
}

const AgentPanel = React.lazy(async () => {
  const module = await import("@/features/smith/agent/agent-panel")
  return { default: module.AgentPanel }
})

const MobileBrowserTab = React.lazy(async () => {
  const module = await import("@/features/smith/agent/browser-panel")
  return { default: module.MobileBrowserTab }
})

const TerminalPanel = React.lazy(async () => {
  const module = await import("@/features/smith/terminal-panel")
  return { default: module.TerminalPanel }
})

function PanelLoadingFallback({ label }: { label: string }) {
  return (
    <div className="flex h-full min-h-24 w-full items-center justify-center gap-2 text-sm text-muted-foreground">
      <Spinner />
      <span>{label}</span>
    </div>
  )
}

function shallowTerminalAgent(
  left: { cwd?: string; agentId?: string },
  right: { cwd?: string; agentId?: string }
) {
  return left.cwd === right.cwd && left.agentId === right.agentId
}

/** The model of a draft, as `provider/id`, for the system prompt preview. */
function draftModelOf(agentState: AgentState) {
  const model = agentState.draft ? agentState.model : undefined
  return model?.provider ? `${model.provider}/${model.id}` : undefined
}

/**
 * The one tab row of the mobile layout. It draws the fixed tabs itself
 * (Conversation, Agent, Changes), so they show on the first paint. The
 * strip of the right sidebar (a lazy component) draws the tabs that close
 * and the "+" button into the slot at the end: Browser, Terminal, Files,
 * GitHub, History, the file tabs and the commit diff tabs.
 */
function AppShellMobileTabRow({
  agentStore,
  currentTab,
  onSelect,
  rightSidebarStore,
  slotRef,
  viewerContextId,
}: {
  agentStore: SmithStore<AgentState>
  currentTab: string
  onSelect: (item: TabRowItem) => void
  rightSidebarStore: SmithStore<AppShellRightSidebarState>
  slotRef: (element: HTMLElement | null) => void
  viewerContextId: string
}) {
  const cwd = useSelector(agentStore, (agentState) => agentState.cwd)
  const agentPanelAvailable = useMachineFeature("agent-panel")
  // The row knows the fixed tabs only. Of the sidebar's tabs, that is
  // Changes: no file or commit diff is needed to know if it is selected.
  const selected = useSelector(rightSidebarStore, (state) =>
    selectedTabRowItem({
      view: currentTab,
      sidebarTab: state.activeTab,
      activeFilePath: state.fileActivePath,
      activeCommitDiffKey: "",
    })
  )
  const tab = (
    item: TabRowItem,
    props: Pick<
      React.ComponentProps<typeof PaneTab>,
      "extra" | "icon" | "indicator" | "label"
    >
  ) => (
    <PaneTab
      {...props}
      active={selected === item}
      onSelect={() => onSelect(item)}
      touch
    />
  )

  return (
    <div
      data-tab-row=""
      className="relative no-scrollbar flex h-12 w-full shrink-0 items-center gap-2 overflow-x-auto border-b border-border/70 bg-background pl-2 md:hidden"
    >
      {tab("conversation", {
        icon: <MessageSquareIcon />,
        label: "Conversation",
      })}
      {agentPanelAvailable
        ? tab("agent", { icon: <BotIcon />, label: "Agent" })
        : null}
      {tab("review", {
        extra: (
          <GitChangesTabCount viewerContextId={viewerContextId} cwd={cwd} />
        ),
        icon: <DiffIcon />,
        label: "Changes",
      })}
      {/* The sidebar's strip draws the tabs that close (Browser, Terminal,
          Files, …) and the "+" button here. */}
      <div ref={slotRef} className="contents" />
    </div>
  )
}

const AppShellGitPanelController = React.memo(
  function AppShellGitPanelController({
    active,
    diffLineComments,
    onAddDiffLineComment,
    onCloseAllFiles,
    onCloseFile,
    onCloseFilesToRight,
    onCloseOtherFiles,
    onOpenFile,
    onReorderFiles,
    onViewChange,
    rightSidebarStore,
    agentStore,
    tabRowSlot,
    view,
    viewerContextId,
  }: {
    active: boolean
    diffLineComments: Array<ComposerDiffLineComment>
    onAddDiffLineComment: (
      comment: Omit<ComposerDiffLineComment, "cwd" | "id">
    ) => void
    onCloseAllFiles: () => void
    onCloseFile: (path: string) => void
    onCloseFilesToRight: (path: string) => void
    onCloseOtherFiles: (path: string) => void
    onOpenFile: (path: string, options?: OpenFileViewTabOptions) => void
    onReorderFiles: (paths: Array<string>) => void
    onViewChange: (view: MobileView) => void
    rightSidebarStore: SmithStore<AppShellRightSidebarState>
    agentStore: SmithStore<AgentState>
    /** The element of the mobile tab row for the sidebar's tabs. */
    tabRowSlot: HTMLElement | null
    /** The view that the page shows. */
    view: string
    viewerContextId: string
  }) {
    const cwd = useSelector(agentStore, (agentState) => agentState.cwd)
    const agentId = useSelector(agentStore, (agentState) =>
      agentState.draft ? undefined : agentState.agentId
    )
    const draftModel = useSelector(agentStore, draftModelOf)
    const activeFilePath = useSelector(
      rightSidebarStore,
      (state) => state.fileActivePath
    )
    const activeCommitDiffKey = useSelector(
      rightSidebarStore,
      (state) => state.activeCommitDiffKey
    )
    // The Agent panel and the browser are views of the page here, not tabs
    // of the sidebar.
    const activeTab = useSelector(rightSidebarStore, (state) =>
      mobileSidebarTab(state.activeTab)
    )
    const filePreviewPath = useSelector(
      rightSidebarStore,
      (state) => state.filePreviewPath
    )
    const fileTabs = useSelector(
      rightSidebarStore,
      selectRightSidebarVisibleFileTabs,
      { compare: sameStringArray }
    )
    const fileTreeCollapsed = useSelector(
      rightSidebarStore,
      (state) => state.fileTreeCollapsed
    )
    const fileTreeHistory = useSelector(
      rightSidebarStore,
      (state) => state.fileTreeHistory
    )
    const fileTreeReveal = useSelector(
      rightSidebarStore,
      (state) => state.fileTreeReveal
    )

    return (
      <React.Suspense
        fallback={<PanelLoadingFallback label="Loading files…" />}
      >
        <RightSidebar
          viewerContextId={viewerContextId}
          cwd={cwd}
          agentId={agentId}
          draftModel={draftModel}
          active={active}
          activeFilePath={activeFilePath}
          activeTab={activeTab}
          activeCommitDiffKey={activeCommitDiffKey}
          diffLineComments={diffLineComments}
          filePreviewPath={filePreviewPath}
          fileTabs={fileTabs}
          fileTreeCollapsed={fileTreeCollapsed}
          fileTreeHistory={fileTreeHistory}
          fileTreeReveal={fileTreeReveal}
          onActiveFileChange={(path) => {
            setStoreField(rightSidebarStore, "fileActivePath", path)
          }}
          onActiveTabChange={(tab) => {
            setRightSidebarActiveTab(rightSidebarStore, tab)
          }}
          onActiveCommitDiffChange={(key) => {
            setStoreField(rightSidebarStore, "activeCommitDiffKey", key)
          }}
          onAddDiffLineComment={onAddDiffLineComment}
          onCloseAllFiles={onCloseAllFiles}
          onCloseFile={onCloseFile}
          onCloseFilesToRight={onCloseFilesToRight}
          onCloseOtherFiles={onCloseOtherFiles}
          onFileTreeCollapsedChange={(collapsed) => {
            setStoreField(rightSidebarStore, "fileTreeCollapsed", collapsed)
          }}
          onFileTreeHistoryChange={(history) => {
            setRightSidebarFileTreeHistory(rightSidebarStore, history)
          }}
          onRevealFileInTree={(path) => {
            revealRightSidebarFileInTree(
              rightSidebarStore,
              normalizeCwd(cwd),
              path
            )
          }}
          onOpenFile={onOpenFile}
          onReorderFiles={onReorderFiles}
          tabRow={{ slot: tabRowSlot, view, onViewChange }}
        />
      </React.Suspense>
    )
  }
)

function AppShellDesktopGitPanel({
  active,
  diffLineComments,
  onAddDiffLineComment,
  onCloseAllFiles,
  onCloseFile,
  onCloseFilesToRight,
  onCloseOtherFiles,
  onOpenFile,
  onReorderFiles,
  rightSidebarStore,
  agentStore,
  viewerContextId,
}: {
  active: boolean
  diffLineComments: Array<ComposerDiffLineComment>
  onAddDiffLineComment: (
    comment: Omit<ComposerDiffLineComment, "cwd" | "id">
  ) => void
  onCloseAllFiles: () => void
  onCloseFile: (path: string) => void
  onCloseFilesToRight: (path: string) => void
  onCloseOtherFiles: (path: string) => void
  onOpenFile: (path: string, options?: OpenFileViewTabOptions) => void
  onReorderFiles: (paths: Array<string>) => void
  rightSidebarStore: SmithStore<AppShellRightSidebarState>
  agentStore: SmithStore<AgentState>
  viewerContextId: string
}) {
  const cwd = useSelector(agentStore, (agentState) => agentState.cwd)
  const agentId = useSelector(agentStore, (agentState) =>
    agentState.draft ? undefined : agentState.agentId
  )
  const draftModel = useSelector(agentStore, draftModelOf)
  const activeFilePath = useSelector(
    rightSidebarStore,
    (state) => state.fileActivePath
  )
  const activeCommitDiffKey = useSelector(
    rightSidebarStore,
    (state) => state.activeCommitDiffKey
  )
  const activeTab = useSelector(rightSidebarStore, (state) => state.activeTab)
  const filePreviewPath = useSelector(
    rightSidebarStore,
    (state) => state.filePreviewPath
  )
  const fileTabs = useSelector(
    rightSidebarStore,
    selectRightSidebarVisibleFileTabs,
    { compare: sameStringArray }
  )
  const fileTreeCollapsed = useSelector(
    rightSidebarStore,
    (state) => state.fileTreeCollapsed
  )
  const fileTreeHistory = useSelector(
    rightSidebarStore,
    (state) => state.fileTreeHistory
  )
  const fileTreeReveal = useSelector(
    rightSidebarStore,
    (state) => state.fileTreeReveal
  )

  return (
    <aside
      aria-label="Right sidebar"
      aria-hidden={!active}
      data-state={active ? "open" : "closed"}
      className="flex h-full min-h-0 w-full min-w-0 flex-col border-l border-border/70 bg-background data-[state=closed]:pointer-events-none data-[state=closed]:border-transparent"
    >
      <React.Suspense
        fallback={<PanelLoadingFallback label="Loading files…" />}
      >
        <RightSidebar
          viewerContextId={viewerContextId}
          cwd={cwd}
          agentId={agentId}
          draftModel={draftModel}
          active={active}
          activeFilePath={activeFilePath}
          activeTab={activeTab}
          activeCommitDiffKey={activeCommitDiffKey}
          diffLineComments={diffLineComments}
          filePreviewPath={filePreviewPath}
          fileTabs={fileTabs}
          fileTreeCollapsed={fileTreeCollapsed}
          fileTreeHistory={fileTreeHistory}
          fileTreeReveal={fileTreeReveal}
          onActiveFileChange={(path) => {
            setStoreField(rightSidebarStore, "fileActivePath", path)
          }}
          onActiveTabChange={(tab) => {
            setRightSidebarActiveTab(rightSidebarStore, tab)
          }}
          onActiveCommitDiffChange={(key) => {
            setStoreField(rightSidebarStore, "activeCommitDiffKey", key)
          }}
          onAddDiffLineComment={onAddDiffLineComment}
          onCloseAllFiles={onCloseAllFiles}
          onCloseFile={onCloseFile}
          onCloseFilesToRight={onCloseFilesToRight}
          onCloseOtherFiles={onCloseOtherFiles}
          onFileTreeCollapsedChange={(collapsed) => {
            setStoreField(rightSidebarStore, "fileTreeCollapsed", collapsed)
          }}
          onFileTreeHistoryChange={(history) => {
            setRightSidebarFileTreeHistory(rightSidebarStore, history)
          }}
          onRevealFileInTree={(path) => {
            revealRightSidebarFileInTree(
              rightSidebarStore,
              normalizeCwd(cwd),
              path
            )
          }}
          onOpenFile={onOpenFile}
          onReorderFiles={onReorderFiles}
          showToolbar={false}
        />
      </React.Suspense>
    </aside>
  )
}

const DESKTOP_DEFAULT_FILE_VIEW_WIDTH = 520
const DESKTOP_DEFAULT_GIT_PANEL_WIDTH = 320
// With an open file, the sidebar starts wide enough for the file and the tree.
const DESKTOP_DEFAULT_FILE_SIDEBAR_WIDTH =
  DESKTOP_DEFAULT_FILE_VIEW_WIDTH + DESKTOP_DEFAULT_GIT_PANEL_WIDTH
// The Browser tab shows a web page, so it starts as wide as open files.
const DESKTOP_DEFAULT_BROWSER_PANEL_WIDTH =
  DESKTOP_DEFAULT_FILE_VIEW_WIDTH + DESKTOP_DEFAULT_GIT_PANEL_WIDTH
const DESKTOP_MIN_SIDE_PANEL_WIDTH = 260
// The Browser tab can be narrow, so that a page shows its mobile layout.
const DESKTOP_MIN_BROWSER_PANEL_WIDTH = SHELL_RIGHT_MIN_WIDTH
// Only a guard against bad stored values: the window limits the width.
const DESKTOP_MAX_STORED_SIDE_PANEL_WIDTH = 8000
const DESKTOP_DEFAULT_TERMINAL_PANEL_HEIGHT = 280
const DESKTOP_MIN_TERMINAL_PANEL_HEIGHT = 160
const DESKTOP_MIN_TOP_PANEL_HEIGHT = 220
const DESKTOP_MAX_STORED_TERMINAL_PANEL_HEIGHT = 1200

type DesktopSidePanelWidths = {
  // The width of the whole right sidebar while it shows an open file. The
  // user sets it apart from the width without files, but it has the same
  // minimum: an open file does not force a wider sidebar.
  fileViewWidth: number
  gitPanelWidth: number
  browserPanelWidth: number
}

function defaultDesktopSidePanelWidths(): DesktopSidePanelWidths {
  return {
    fileViewWidth: DESKTOP_DEFAULT_FILE_SIDEBAR_WIDTH,
    gitPanelWidth: DESKTOP_DEFAULT_GIT_PANEL_WIDTH,
    browserPanelWidth: DESKTOP_DEFAULT_BROWSER_PANEL_WIDTH,
  }
}

function clampStoredDesktopPanelWidth(
  value: unknown,
  fallback: number,
  min = DESKTOP_MIN_SIDE_PANEL_WIDTH
) {
  const width = typeof value === "number" ? value : Number(value)
  if (!Number.isFinite(width)) return fallback

  return Math.round(
    Math.min(DESKTOP_MAX_STORED_SIDE_PANEL_WIDTH, Math.max(min, width))
  )
}

function normalizeDesktopSidePanelWidths(
  value: unknown
): DesktopSidePanelWidths {
  if (!value || typeof value !== "object")
    return defaultDesktopSidePanelWidths()

  const widths = value as Partial<
    Record<keyof DesktopSidePanelWidths | "fileSidebarVersion", unknown>
  >
  const gitPanelWidth = clampStoredDesktopPanelWidth(
    widths.gitPanelWidth,
    DESKTOP_DEFAULT_GIT_PANEL_WIDTH
  )
  // Before version 2, fileViewWidth was the file's part only, next to the
  // git panel's width.
  const storedFileWidth = clampStoredDesktopPanelWidth(
    widths.fileViewWidth,
    DESKTOP_DEFAULT_FILE_VIEW_WIDTH
  )
  return {
    fileViewWidth:
      widths.fileSidebarVersion === 2
        ? storedFileWidth
        : storedFileWidth + gitPanelWidth,
    gitPanelWidth,
    browserPanelWidth: clampStoredDesktopPanelWidth(
      widths.browserPanelWidth,
      DESKTOP_DEFAULT_BROWSER_PANEL_WIDTH,
      DESKTOP_MIN_BROWSER_PANEL_WIDTH
    ),
  }
}

function readStoredDesktopSidePanelWidths(): DesktopSidePanelWidths {
  try {
    const raw = safeLocalStorageGetItem(RIGHT_SIDEBAR_WIDTHS_STORAGE_KEY)
    if (!raw) return defaultDesktopSidePanelWidths()

    return normalizeDesktopSidePanelWidths(JSON.parse(raw))
  } catch {
    return defaultDesktopSidePanelWidths()
  }
}

function storeDesktopSidePanelWidths(widths: DesktopSidePanelWidths) {
  safeLocalStorageSetItem(
    RIGHT_SIDEBAR_WIDTHS_STORAGE_KEY,
    JSON.stringify({ ...widths, fileSidebarVersion: 2 })
  )
}

function sameDesktopSidePanelWidths(
  left: DesktopSidePanelWidths,
  right: DesktopSidePanelWidths
) {
  return (
    left.fileViewWidth === right.fileViewWidth &&
    left.gitPanelWidth === right.gitPanelWidth &&
    left.browserPanelWidth === right.browserPanelWidth
  )
}

function clampStoredDesktopTerminalPanelHeight(value: unknown) {
  if (value == null || value === "")
    return DESKTOP_DEFAULT_TERMINAL_PANEL_HEIGHT

  const height = typeof value === "number" ? value : Number(value)
  if (!Number.isFinite(height)) return DESKTOP_DEFAULT_TERMINAL_PANEL_HEIGHT

  return Math.round(
    Math.min(
      DESKTOP_MAX_STORED_TERMINAL_PANEL_HEIGHT,
      Math.max(DESKTOP_MIN_TERMINAL_PANEL_HEIGHT, height)
    )
  )
}

function readStoredDesktopTerminalPanelHeight() {
  return clampStoredDesktopTerminalPanelHeight(
    safeLocalStorageGetItem(TERMINAL_PANEL_HEIGHT_STORAGE_KEY)
  )
}

function storeDesktopTerminalPanelHeight(height: number) {
  safeLocalStorageSetItem(
    TERMINAL_PANEL_HEIGHT_STORAGE_KEY,
    String(clampStoredDesktopTerminalPanelHeight(height))
  )
}

function clampDesktopPanelSize(value: number, min: number, max: number) {
  if (!Number.isFinite(value)) return min
  if (max <= min) return Math.max(0, max)
  return Math.min(max, Math.max(min, value))
}

function AppShellDesktopResizeHandle({
  label,
  max,
  min,
  onResize,
  onResizeEnd,
  onResizeStart,
  size,
}: {
  label: string
  max: number
  min: number
  onResize: (size: number) => void
  onResizeEnd?: () => void
  onResizeStart?: () => void
  size: number
}) {
  const propsRef = useLatestRef({
    max,
    min,
    onResize,
    onResizeEnd,
    onResizeStart,
    size,
  })
  const [horizontalResizeCursor, setHorizontalResizeCursor] =
    React.useState<SidebarHorizontalResizeCursor>("col-resize")
  const [resizeTargetMinimumSize, setResizeTargetMinimumSize] =
    React.useState(10)

  React.useEffect(() => {
    const updateResizeTarget = () => {
      setResizeTargetMinimumSize(getSidebarResizeTargetMinimumSize())
    }
    const coarsePointerQuery = window.matchMedia("(pointer:coarse)")

    setHorizontalResizeCursor(getSidebarHorizontalResizeCursor())
    updateResizeTarget()
    coarsePointerQuery.addEventListener("change", updateResizeTarget)
    return () => {
      coarsePointerQuery.removeEventListener("change", updateResizeTarget)
    }
  }, [])

  const horizontalResizeCursorClass =
    horizontalResizeCursor === "ew-resize"
      ? "cursor-ew-resize"
      : "cursor-col-resize"

  const resizeTo = (nextSize: number) => {
    const current = propsRef.current
    current.onResize(clampDesktopPanelSize(nextSize, current.min, current.max))
  }

  return (
    <div
      role="separator"
      aria-label={label}
      aria-orientation="vertical"
      tabIndex={0}
      style={
        {
          "--resize-target-width": `${resizeTargetMinimumSize}px`,
          cursor: horizontalResizeCursor,
        } as React.CSSProperties
      }
      className={`absolute inset-y-0 left-0 z-20 w-(--resize-target-width) -translate-x-1/2 touch-none bg-transparent outline-hidden after:absolute after:inset-y-0 after:left-1/2 after:w-px after:bg-transparent focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-offset-1 ${resizeRailPrimaryInteractiveClass} ${horizontalResizeCursorClass}`}
      onKeyDown={(event) => {
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return
        event.preventDefault()
        const delta = event.shiftKey ? 48 : 16
        resizeTo(
          propsRef.current.size + (event.key === "ArrowLeft" ? delta : -delta)
        )
      }}
      onPointerDown={(event) => {
        if (event.button !== 0) return
        event.preventDefault()

        const current = propsRef.current
        const startX = event.clientX
        const startSize = current.size

        const cursor = getSidebarHorizontalResizeCursor()
        const previousCursor = document.body.style.cursor
        const previousUserSelect = document.body.style.userSelect
        const cleanupGlobalResizeCursor = installGlobalResizeCursor(cursor)

        current.onResizeStart?.()
        Object.assign(document.body.style, {
          userSelect: "none",
          cursor,
        })

        const handlePointerMove = (moveEvent: PointerEvent) => {
          resizeTo(startSize + startX - moveEvent.clientX)
        }
        const handlePointerUp = () => {
          cleanupGlobalResizeCursor()
          Object.assign(document.body.style, {
            userSelect: previousUserSelect,
            cursor: previousCursor,
          })
          document.removeEventListener("pointermove", handlePointerMove)
          document.removeEventListener("pointerup", handlePointerUp)
          document.removeEventListener("pointercancel", handlePointerUp)
          propsRef.current.onResizeEnd?.()
        }

        document.addEventListener("pointermove", handlePointerMove)
        document.addEventListener("pointerup", handlePointerUp)
        document.addEventListener("pointercancel", handlePointerUp)
      }}
    />
  )
}

function AppShellDesktopVerticalResizeHandle({
  label,
  max,
  min,
  onResize,
  onResizeEnd,
  onResizeStart,
  size,
}: {
  label: string
  max: number
  min: number
  onResize: (size: number) => void
  onResizeEnd?: () => void
  onResizeStart?: () => void
  size: number
}) {
  const propsRef = useLatestRef({
    max,
    min,
    onResize,
    onResizeEnd,
    onResizeStart,
    size,
  })
  const [verticalResizeCursor, setVerticalResizeCursor] =
    React.useState<SidebarVerticalResizeCursor>("row-resize")
  const [resizeTargetMinimumSize, setResizeTargetMinimumSize] =
    React.useState(10)

  React.useEffect(() => {
    const updateResizeTarget = () => {
      setResizeTargetMinimumSize(getSidebarResizeTargetMinimumSize())
    }
    const coarsePointerQuery = window.matchMedia("(pointer:coarse)")

    setVerticalResizeCursor(getSidebarVerticalResizeCursor())
    updateResizeTarget()
    coarsePointerQuery.addEventListener("change", updateResizeTarget)
    return () => {
      coarsePointerQuery.removeEventListener("change", updateResizeTarget)
    }
  }, [])

  const verticalResizeCursorClass =
    verticalResizeCursor === "ns-resize"
      ? "cursor-ns-resize"
      : "cursor-row-resize"

  const resizeTo = (nextSize: number) => {
    const current = propsRef.current
    current.onResize(clampDesktopPanelSize(nextSize, current.min, current.max))
  }

  return (
    <div
      role="separator"
      aria-label={label}
      aria-orientation="horizontal"
      tabIndex={0}
      style={
        {
          "--resize-target-height": `${resizeTargetMinimumSize}px`,
          cursor: verticalResizeCursor,
        } as React.CSSProperties
      }
      className={`absolute inset-x-0 top-0 z-20 h-(--resize-target-height) -translate-y-1/2 touch-none bg-transparent outline-hidden after:absolute after:inset-x-0 after:top-1/2 after:h-px after:bg-transparent focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-offset-1 ${resizeRailPrimaryInteractiveClass} ${verticalResizeCursorClass}`}
      onKeyDown={(event) => {
        if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return
        event.preventDefault()
        const delta = event.shiftKey ? 48 : 16
        resizeTo(
          propsRef.current.size + (event.key === "ArrowUp" ? delta : -delta)
        )
      }}
      onPointerDown={(event) => {
        if (event.button !== 0) return
        event.preventDefault()

        const current = propsRef.current
        const startY = event.clientY
        const startSize = current.size

        const cursor = getSidebarVerticalResizeCursor()
        const previousCursor = document.body.style.cursor
        const previousUserSelect = document.body.style.userSelect
        const cleanupGlobalResizeCursor = installGlobalResizeCursor(cursor)

        current.onResizeStart?.()
        Object.assign(document.body.style, {
          userSelect: "none",
          cursor,
        })

        const handlePointerMove = (moveEvent: PointerEvent) => {
          resizeTo(startSize + startY - moveEvent.clientY)
        }
        const handlePointerUp = () => {
          cleanupGlobalResizeCursor()
          Object.assign(document.body.style, {
            userSelect: previousUserSelect,
            cursor: previousCursor,
          })
          document.removeEventListener("pointermove", handlePointerMove)
          document.removeEventListener("pointerup", handlePointerUp)
          document.removeEventListener("pointercancel", handlePointerUp)
          propsRef.current.onResizeEnd?.()
        }

        document.addEventListener("pointermove", handlePointerMove)
        document.addEventListener("pointerup", handlePointerUp)
        document.addEventListener("pointercancel", handlePointerUp)
      }}
    />
  )
}

type AppShellTabsControllerProps = AppShellAgentContentProps & {
  appUiStore: SmithStore<AppShellUiState>
  diffLineComments: Array<ComposerDiffLineComment>
  gitPanelOpen: boolean
  header?: React.ReactNode
  terminalPanelOpen: boolean
  isMobile: boolean
  onCloseAllFileViewTabs: () => void
  onCloseFileViewTab: (path: string) => void
  onCloseFileViewTabsToRight: (path: string) => void
  onCloseOtherFileViewTabs: (path: string) => void
  onCloseTerminalPanel: () => void
  onAddDiffLineComment: (
    comment: Omit<ComposerDiffLineComment, "cwd" | "id">
  ) => void
  onOpenFileViewTab: (path: string, options?: OpenFileViewTabOptions) => void
  onReorderFileViewTabs: (paths: Array<string>) => void
  /** A tap on a fixed tab of the mobile tab row. */
  onSelectMobileTab: (item: TabRowItem) => void
  onValueChange: (value: string) => void
  rightSidebarStore: SmithStore<AppShellRightSidebarState>
}

export function AppShellTabsController(props: AppShellTabsControllerProps) {
  return useAppShellTabsControllerView(props)
}

function useAppShellTabsControllerView({
  actionsRef,
  appUiStore,
  awaitingFirstTurn,
  diffLineComments,
  composerPanelRef,
  contextUsageStore,
  conversationFrameRef,
  conversationItemsStore,
  defaultNewAgentProject,
  displaySettingsStore,
  fileInputRef,
  gitPanelOpen,
  header,
  terminalPanelOpen,
  historyLoad,
  isAgentViewLoading,
  isSubmitting,
  isMobile,
  newAgentProjectOptions,
  onCancelCompaction,
  onCreateAgent,
  onLoadHistory,
  onPrefetchHistoryHead,
  onOpenAddProjectDialog,
  onCloseAllFileViewTabs,
  onCloseFileViewTab,
  onCloseFileViewTabsToRight,
  onCloseOtherFileViewTabs,
  onCloseTerminalPanel,
  onAddDiffLineComment,
  onOpenFileViewTab,
  onReorderFileViewTabs,
  onSelectMobileTab,
  onValueChange,
  rightSidebarStore,
  agentStore,
  store,
  viewerContextId,
  workingStateStore,
}: AppShellTabsControllerProps) {
  const currentTab = useSelector(appUiStore, (state) => state.currentTab)
  // The sidebar's strip draws tabs of the mobile tab row, so the sidebar
  // mounts after the first paint. It does no work until its view shows.
  const [mobileGitMounted, setMobileGitMounted] = React.useState(false)
  const [mobileTabRowSlot, setMobileTabRowSlot] =
    React.useState<HTMLElement | null>(null)
  const [mobileAgentMounted, setMobileAgentMounted] = React.useState(
    currentTab === "agent"
  )
  const [mobileTerminalMounted, setMobileTerminalMounted] = React.useState(
    currentTab === "terminal"
  )
  const [mobileBrowserMounted, setMobileBrowserMounted] = React.useState(
    currentTab === "browser"
  )
  React.useEffect(() => {
    setMobileGitMounted(true)
  }, [])
  React.useEffect(() => {
    if (currentTab === "agent") setMobileAgentMounted(true)
    if (currentTab === "browser") setMobileBrowserMounted(true)
    if (currentTab === "terminal") setMobileTerminalMounted(true)
  }, [currentTab])
  const terminalAgent = useSelector(
    agentStore,
    (agentState) => ({
      cwd: agentState.cwd,
      agentId: agentState.agentId,
    }),
    { compare: shallowTerminalAgent }
  )
  const agentPaneAgentId = useSelector(agentStore, (agentState) =>
    agentState.draft ? undefined : agentState.agentId
  )
  const draftModel = useSelector(agentStore, draftModelOf)
  const agentVisibleClassName =
    currentTab === "conversation"
      ? "flex min-h-0 flex-1 flex-col"
      : "hidden min-h-0 flex-1 flex-col md:flex"
  // The phone panes reach the bottom edge. Their lists scroll under the home
  // indicator and pad their own end (safe-bottom-pane in styles.css). The
  // terminal is not a list: it stays above the indicator.
  const mobileGitClassName =
    currentTab === "git"
      ? "safe-bottom-pane min-h-0 flex-1 overflow-hidden md:hidden"
      : "hidden"
  const mobileAgentClassName =
    currentTab === "agent"
      ? "safe-bottom-pane min-h-0 flex-1 overflow-hidden bg-background md:hidden"
      : "hidden"
  const mobileBrowserClassName =
    currentTab === "browser"
      ? "safe-bottom-pane min-h-0 flex-1 overflow-hidden bg-background pb-(--pane-safe-bottom) md:hidden"
      : "hidden"
  const mobileTerminalClassName =
    currentTab === "terminal"
      ? "min-h-0 flex-1 overflow-hidden pb-(--safe-bottom) md:hidden"
      : "hidden"
  const rightSidebarHasVisibleFiles = useSelector(
    rightSidebarStore,
    selectRightSidebarHasVisibleFiles
  )
  // The user wants the right sidebar open. It can still be hidden when the
  // window is too narrow (see use-shell-layout.ts).
  const desktopGitPanelRequested = !isMobile && gitPanelOpen
  const desktopFileViewRequested =
    desktopGitPanelRequested && rightSidebarHasVisibleFiles
  const rightSidebarTab = useSelector(
    rightSidebarStore,
    (state) => state.activeTab
  )
  const desktopBrowserRequested =
    desktopGitPanelRequested && rightSidebarTab === "browser"
  const rightShown = useShellLayout((layout) => layout.rightShown)
  const desktopSideWorkspaceFittedWidth = useShellLayout(
    (layout) => layout.rightWidth
  )
  const desktopSideWorkspaceMaxWidth = useShellLayout(
    (layout) => layout.rightMaxWidth
  )
  const desktopGitPanelOpen = desktopGitPanelRequested && rightShown
  const desktopFileViewOpen = desktopFileViewRequested && rightShown
  const desktopSideWorkspaceOpen = desktopGitPanelOpen
  const desktopLayoutRef = React.useRef<HTMLDivElement | null>(null)
  const [desktopLayoutHeight, setDesktopLayoutHeight] = React.useState(0)
  const [desktopSidePanelWidths, setDesktopSidePanelWidthsState] =
    React.useState<DesktopSidePanelWidths>(() =>
      defaultDesktopSidePanelWidths()
    )
  const desktopSidePanelWidthsLoadedRef = React.useRef(false)
  const desktopSidePanelWidthsRef = useLatestRef(desktopSidePanelWidths)
  const desktopFileViewWidth = desktopSidePanelWidths.fileViewWidth
  const desktopGitPanelWidth = desktopSidePanelWidths.gitPanelWidth
  const setDesktopSidePanelWidths = (
    action: React.SetStateAction<DesktopSidePanelWidths>
  ) => {
    const current = desktopSidePanelWidthsRef.current
    const next = applyStoreAction(current, action)
    if (sameDesktopSidePanelWidths(current, next)) return

    desktopSidePanelWidthsRef.current = next
    setDesktopSidePanelWidthsState(next)
    if (desktopSidePanelWidthsLoadedRef.current) {
      storeDesktopSidePanelWidths(next)
    }
  }
  const setDesktopFileViewWidth = (action: React.SetStateAction<number>) => {
    setDesktopSidePanelWidths((current) => ({
      ...current,
      fileViewWidth: clampStoredDesktopPanelWidth(
        applyStoreAction(current.fileViewWidth, action),
        DESKTOP_DEFAULT_FILE_SIDEBAR_WIDTH
      ),
    }))
  }
  const setDesktopGitPanelWidth = (action: React.SetStateAction<number>) => {
    setDesktopSidePanelWidths((current) => ({
      ...current,
      gitPanelWidth: clampStoredDesktopPanelWidth(
        applyStoreAction(current.gitPanelWidth, action),
        DESKTOP_DEFAULT_GIT_PANEL_WIDTH
      ),
    }))
  }
  const [desktopGitPanelMounted, setDesktopGitPanelMounted] =
    React.useState(desktopGitPanelOpen)
  const [desktopTerminalPanelHeight, setDesktopTerminalPanelHeightState] =
    React.useState(() => DESKTOP_DEFAULT_TERMINAL_PANEL_HEIGHT)
  const desktopTerminalPanelHeightLoadedRef = React.useRef(false)
  const desktopTerminalPanelHeightRef = useLatestRef(desktopTerminalPanelHeight)
  const [desktopTerminalPanelMounted, setDesktopTerminalPanelMounted] =
    React.useState(!isMobile && terminalPanelOpen)
  const [desktopPanelResizing, setDesktopPanelResizing] = React.useState(false)
  const [desktopTerminalResizing, setDesktopTerminalResizing] =
    React.useState(false)

  const setDesktopTerminalPanelHeight = (
    action: React.SetStateAction<number>
  ) => {
    const current = desktopTerminalPanelHeightRef.current
    const next = clampStoredDesktopTerminalPanelHeight(
      applyStoreAction(current, action)
    )
    if (current === next) return

    desktopTerminalPanelHeightRef.current = next
    setDesktopTerminalPanelHeightState(next)
    if (desktopTerminalPanelHeightLoadedRef.current) {
      storeDesktopTerminalPanelHeight(next)
    }
  }

  React.useEffect(() => {
    const storedWidths = readStoredDesktopSidePanelWidths()
    const storedTerminalPanelHeight = readStoredDesktopTerminalPanelHeight()
    desktopSidePanelWidthsLoadedRef.current = true
    desktopTerminalPanelHeightLoadedRef.current = true
    desktopSidePanelWidthsRef.current = storedWidths
    desktopTerminalPanelHeightRef.current = storedTerminalPanelHeight
    setDesktopSidePanelWidthsState((current) =>
      sameDesktopSidePanelWidths(current, storedWidths) ? current : storedWidths
    )
    setDesktopTerminalPanelHeightState((current) =>
      current === storedTerminalPanelHeight
        ? current
        : storedTerminalPanelHeight
    )
  }, [])

  const agentPane = (
    <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      {isMobile ? null : (
        <>
          {header}
          <MachineConnectionBanner />
        </>
      )}
      <div className={agentVisibleClassName}>
        <AppShellAgentContent
          actionsRef={actionsRef}
          awaitingFirstTurn={awaitingFirstTurn}
          composerPanelRef={composerPanelRef}
          contextUsageStore={contextUsageStore}
          conversationFrameRef={conversationFrameRef}
          conversationItemsStore={conversationItemsStore}
          defaultNewAgentProject={defaultNewAgentProject}
          displaySettingsStore={displaySettingsStore}
          fileInputRef={fileInputRef}
          historyLoad={historyLoad}
          isAgentViewLoading={isAgentViewLoading}
          isSubmitting={isSubmitting}
          newAgentProjectOptions={newAgentProjectOptions}
          onCancelCompaction={onCancelCompaction}
          onCreateAgent={onCreateAgent}
          onLoadHistory={onLoadHistory}
          onPrefetchHistoryHead={onPrefetchHistoryHead}
          onOpenAddProjectDialog={onOpenAddProjectDialog}
          agentStore={agentStore}
          store={store}
          viewerContextId={viewerContextId}
          workingStateStore={workingStateStore}
        />
      </div>

      {isMobile ? (
        <>
          {mobileGitMounted ? (
            <div className={mobileGitClassName}>
              <AppShellGitPanelController
                viewerContextId={viewerContextId}
                agentStore={agentStore}
                active={currentTab === "git"}
                view={currentTab}
                onViewChange={onValueChange}
                tabRowSlot={mobileTabRowSlot}
                diffLineComments={diffLineComments}
                rightSidebarStore={rightSidebarStore}
                onAddDiffLineComment={onAddDiffLineComment}
                onCloseAllFiles={onCloseAllFileViewTabs}
                onCloseFile={onCloseFileViewTab}
                onCloseFilesToRight={onCloseFileViewTabsToRight}
                onCloseOtherFiles={onCloseOtherFileViewTabs}
                onOpenFile={onOpenFileViewTab}
                onReorderFiles={onReorderFileViewTabs}
              />
            </div>
          ) : null}
          {mobileAgentMounted ? (
            <div className={mobileAgentClassName}>
              <React.Suspense
                fallback={<PanelLoadingFallback label="Loading agent…" />}
              >
                <AgentPanel
                  active={currentTab === "agent"}
                  cwd={terminalAgent.cwd}
                  agentId={agentPaneAgentId}
                  draftModel={draftModel}
                  viewerContextId={viewerContextId}
                />
              </React.Suspense>
            </div>
          ) : null}
          {mobileBrowserMounted ? (
            <div className={mobileBrowserClassName}>
              <React.Suspense
                fallback={<PanelLoadingFallback label="Loading browser…" />}
              >
                <MobileBrowserTab
                  active={currentTab === "browser"}
                  agentId={agentPaneAgentId}
                  cwd={terminalAgent.cwd ?? ""}
                  viewerContextId={viewerContextId}
                />
              </React.Suspense>
            </div>
          ) : null}
          {mobileTerminalMounted ? (
            <div className={mobileTerminalClassName}>
              <React.Suspense
                fallback={<PanelLoadingFallback label="Loading terminal…" />}
              >
                <TerminalPanel
                  active={currentTab === "terminal"}
                  cwd={terminalAgent.cwd}
                  onClose={onCloseTerminalPanel}
                  agentId={terminalAgent.agentId}
                  showCloseButton={false}
                  viewerContextId={viewerContextId}
                />
              </React.Suspense>
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  )

  React.useLayoutEffect(() => {
    if (isMobile) {
      setDesktopGitPanelMounted(false)
      setDesktopTerminalPanelMounted(false)
      return
    }

    if (desktopSideWorkspaceOpen) {
      setDesktopGitPanelMounted(true)
    }
    if (terminalPanelOpen) {
      setDesktopTerminalPanelMounted(true)
    }
  }, [desktopSideWorkspaceOpen, isMobile, terminalPanelOpen])

  React.useEffect(() => {
    if (!isMobile) preloadRightSidebarWhenIdle()
  }, [isMobile])

  React.useLayoutEffect(() => {
    if (isMobile) return

    const element = desktopLayoutRef.current
    if (!element) return

    const updateSize = () => {
      setDesktopLayoutHeight(element.clientHeight)
    }

    updateSize()

    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", updateSize)
      return () => window.removeEventListener("resize", updateSize)
    }

    const observer = new ResizeObserver(updateSize)
    observer.observe(element)
    return () => observer.disconnect()
  }, [isMobile])

  const desktopAvailableHeight =
    desktopLayoutHeight ||
    (typeof window === "undefined" ? 800 : window.innerHeight)
  const desktopGitPanelRendered =
    desktopSideWorkspaceOpen || desktopGitPanelMounted || desktopGitPanelOpen
  // Tell the layout solver what the right sidebar wants. With an open file,
  // the sidebar has its own width (the file and the tree). The Browser tab
  // keeps the sidebar's width, so opening it does not resize. Neither sets
  // a larger minimum: the user can make the sidebar as narrow as without them.
  React.useLayoutEffect(() => {
    updateShellLayout({
      rightOpen: desktopGitPanelRequested,
      rightWidth: desktopBrowserRequested
        ? desktopGitPanelWidth
        : desktopFileViewRequested
          ? desktopFileViewWidth
          : desktopGitPanelWidth,
      rightMinWidth: SHELL_RIGHT_MIN_WIDTH,
    })
  }, [
    desktopBrowserRequested,
    desktopFileViewRequested,
    desktopFileViewWidth,
    desktopGitPanelRequested,
    desktopGitPanelWidth,
  ])
  const desktopSideWorkspaceRendered =
    desktopSideWorkspaceOpen || desktopGitPanelMounted
  const desktopSideWorkspaceWidth = desktopSideWorkspaceOpen
    ? desktopSideWorkspaceFittedWidth
    : 0
  const desktopTerminalOpen = !isMobile && terminalPanelOpen
  const desktopTerminalRendered =
    desktopTerminalOpen || desktopTerminalPanelMounted
  const desktopTerminalMaxHeight = Math.max(
    DESKTOP_MIN_TERMINAL_PANEL_HEIGHT,
    desktopAvailableHeight - DESKTOP_MIN_TOP_PANEL_HEIGHT
  )
  const desktopFittedTerminalPanelHeight = clampDesktopPanelSize(
    desktopTerminalPanelHeight,
    Math.min(DESKTOP_MIN_TERMINAL_PANEL_HEIGHT, desktopTerminalMaxHeight),
    desktopTerminalMaxHeight
  )
  const desktopTerminalVisibleHeight = desktopTerminalOpen
    ? desktopFittedTerminalPanelHeight
    : 0
  const desktopTransitionClassName =
    !desktopPanelResizing && !desktopTerminalResizing
      ? "transition-[width,height] duration-200 ease-linear"
      : ""
  const desktopPanelGroupClassName =
    "relative flex min-h-0 w-full shrink-0 overflow-hidden"
  const desktopResizeStart = () => {
    setDesktopPanelResizing(true)
  }
  const desktopResizeEnd = () => {
    setDesktopPanelResizing(false)
  }
  const desktopTerminalResizeStart = () => {
    setDesktopTerminalResizing(true)
  }
  const desktopTerminalResizeEnd = () => {
    setDesktopTerminalResizing(false)
  }
  const setDesktopSideWorkspaceWidth = (nextSize: number) => {
    // A sidebar that the user resizes gets priority over the left sidebar.
    focusShellSide("right")
    if (desktopBrowserRequested || !desktopFileViewOpen) {
      setDesktopGitPanelWidth(nextSize)
      return
    }

    setDesktopFileViewWidth(nextSize)
  }
  const setDesktopTerminalHeight = (nextSize: number) => {
    setDesktopTerminalPanelHeight(
      clampDesktopPanelSize(
        nextSize,
        Math.min(DESKTOP_MIN_TERMINAL_PANEL_HEIGHT, desktopTerminalMaxHeight),
        desktopTerminalMaxHeight
      )
    )
  }

  return (
    <div
      className="flex min-h-0 flex-1 flex-col gap-0 overflow-hidden"
      data-conversation-visible={!isMobile || currentTab === "conversation"}
    >
      <JobFocusWatcher
        agentId={agentPaneAgentId}
        viewerContextId={viewerContextId}
      />
      {isMobile ? header : null}
      {isMobile ? (
        <AppShellMobileTabRow
          agentStore={agentStore}
          currentTab={currentTab}
          onSelect={onSelectMobileTab}
          rightSidebarStore={rightSidebarStore}
          slotRef={setMobileTabRowSlot}
          viewerContextId={viewerContextId}
        />
      ) : null}
      {isMobile ? <MachineConnectionBanner /> : null}

      {isMobile ? (
        <div className="flex min-h-0 flex-1 overflow-hidden">{agentPane}</div>
      ) : (
        <div
          ref={desktopLayoutRef}
          className="flex min-h-0 flex-1 flex-col overflow-hidden"
        >
          <div
            className={desktopPanelGroupClassName}
            style={{
              height: desktopTerminalOpen
                ? `calc(100% - ${desktopTerminalVisibleHeight}px)`
                : "100%",
            }}
          >
            <div
              data-desktop-panel="conversation"
              className={`h-full min-h-0 min-w-0 shrink-0 overflow-hidden max-md:w-full! ${desktopTransitionClassName}`}
              style={{
                width: desktopSideWorkspaceOpen
                  ? `calc(100% - ${desktopSideWorkspaceWidth}px)`
                  : "100%",
              }}
            >
              {agentPane}
            </div>

            {/* The aside is always in the page, also while it is empty and
                closed: in WebKit, adding or removing this sibling of the
                conversation made the browser lay out the whole conversation
                again (about 500 ms for a long one). Its width only changes. */}
            <aside
              aria-label="Desktop side workspace"
              aria-hidden={!desktopSideWorkspaceOpen}
              data-state={desktopSideWorkspaceOpen ? "open" : "closed"}
              data-desktop-panel="side-workspace"
              className={`hidden h-full min-h-0 min-w-0 shrink-0 overflow-visible bg-background pt-[env(safe-area-inset-top)] data-[state=closed]:pointer-events-none md:flex ${desktopTransitionClassName}`}
              style={{ width: `${desktopSideWorkspaceWidth}px` }}
            >
              {desktopSideWorkspaceRendered && desktopGitPanelRendered ? (
                <div
                  data-desktop-panel="git"
                  className={`relative h-full min-h-0 min-w-0 shrink-0 overflow-visible ${desktopTransitionClassName}`}
                  style={{ width: `${desktopSideWorkspaceWidth}px` }}
                >
                  {desktopGitPanelOpen ? (
                    <AppShellDesktopResizeHandle
                      label="Resize right sidebar"
                      min={Math.min(
                        desktopBrowserRequested
                          ? DESKTOP_MIN_BROWSER_PANEL_WIDTH
                          : DESKTOP_MIN_SIDE_PANEL_WIDTH,
                        desktopSideWorkspaceMaxWidth
                      )}
                      max={desktopSideWorkspaceMaxWidth}
                      size={desktopSideWorkspaceWidth}
                      onResize={setDesktopSideWorkspaceWidth}
                      onResizeStart={desktopResizeStart}
                      onResizeEnd={desktopResizeEnd}
                    />
                  ) : null}
                  <div className="h-full min-h-0 min-w-0 overflow-hidden">
                    {desktopGitPanelRendered ? (
                      <AppShellDesktopGitPanel
                        viewerContextId={viewerContextId}
                        agentStore={agentStore}
                        active={desktopGitPanelOpen}
                        diffLineComments={diffLineComments}
                        rightSidebarStore={rightSidebarStore}
                        onAddDiffLineComment={onAddDiffLineComment}
                        onCloseAllFiles={onCloseAllFileViewTabs}
                        onCloseFile={onCloseFileViewTab}
                        onCloseFilesToRight={onCloseFileViewTabsToRight}
                        onCloseOtherFiles={onCloseOtherFileViewTabs}
                        onOpenFile={onOpenFileViewTab}
                        onReorderFiles={onReorderFileViewTabs}
                      />
                    ) : null}
                  </div>
                </div>
              ) : null}
            </aside>
          </div>

          {/* Always in the page, for the same reason as the side workspace. */}
          <aside
            aria-label="Terminal"
            aria-hidden={!desktopTerminalOpen}
            data-state={desktopTerminalOpen ? "open" : "closed"}
            data-desktop-panel="terminal"
            className={`relative hidden min-h-0 w-full shrink-0 overflow-visible border-t border-border/70 bg-background data-[state=closed]:pointer-events-none data-[state=closed]:border-transparent md:flex ${desktopTransitionClassName}`}
            style={{ height: `${desktopTerminalVisibleHeight}px` }}
          >
            {desktopTerminalRendered && desktopTerminalOpen ? (
              <AppShellDesktopVerticalResizeHandle
                label="Resize terminal"
                min={Math.min(
                  DESKTOP_MIN_TERMINAL_PANEL_HEIGHT,
                  desktopTerminalMaxHeight
                )}
                max={desktopTerminalMaxHeight}
                size={desktopTerminalVisibleHeight}
                onResize={setDesktopTerminalHeight}
                onResizeStart={desktopTerminalResizeStart}
                onResizeEnd={desktopTerminalResizeEnd}
              />
            ) : null}
            {desktopTerminalRendered ? (
              <div className="h-full min-h-0 w-full min-w-0 overflow-hidden">
                <React.Suspense
                  fallback={<PanelLoadingFallback label="Loading terminal…" />}
                >
                  <TerminalPanel
                    active={desktopTerminalOpen}
                    cwd={terminalAgent.cwd}
                    onClose={onCloseTerminalPanel}
                    agentId={terminalAgent.agentId}
                    viewerContextId={viewerContextId}
                  />
                </React.Suspense>
              </div>
            ) : null}
          </aside>
        </div>
      )}
    </div>
  )
}
