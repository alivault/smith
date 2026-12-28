import * as React from "react"

import { resizeRailPrimaryInteractiveClass } from "@/components/ui/resize-rail"
import { Spinner } from "@/components/ui/spinner"
import { MessageSquareIcon } from "lucide-react"

import { useLatestRef } from "@/features/smith/app-shell-common"
import {
  AppShellAgentContent,
  type AppShellAgentContentProps,
} from "@/features/smith/app-shell-agent-content"
import type { ComposerDiffLineComment } from "@/features/smith/app-shell-composer-state"
import type { AppShellUiState } from "@/features/smith/app-shell-types"
import "@/features/smith/plugins"
import { useMachineFeatureCheck } from "@/features/smith/machine-store"
import {
  preloadPluginTabs,
  rightSidebarPluginTabs,
} from "@/features/smith/plugins/registry"
import { PaneTab } from "@/features/smith/pane-tab"
import {
  selectedTabRowItem,
  type SidebarTabItem,
  type TabRowItem,
} from "@/features/smith/tab-row"
import type { PhoneSidebarProps } from "@/features/smith/phone-sidebar"
import type { PhoneSidebarState } from "@/features/smith/phone-sidebar-state"
import type { DesktopSidebarProps } from "@/features/smith/right-sidebar"
import type { DesktopSidebarStore } from "@/features/smith/right-sidebar-layout-state"
import type { OpenProjectFileOptions } from "@/features/smith/right-sidebar-types"
import { MachineConnectionBanner } from "@/features/smith/machines"
import { JobFocusWatcher } from "@/features/smith/agent/job-state"
import {
  useSelector,
  type SmithStore,
} from "@/features/smith/tanstack-store-utils"
import {
  getSidebarHorizontalResizeCursor,
  getSidebarResizeTargetMinimumSize,
  installGlobalResizeCursor,
  type SidebarHorizontalResizeCursor,
} from "@/hooks/use-sidebar-resize"
import {
  focusShellSide,
  SHELL_RIGHT_MIN_WIDTH,
  updateShellLayout,
  useShellLayout,
} from "@/hooks/use-shell-layout"
import { useMachineId } from "@/lib/smith/machine-context"
import {
  DEFAULT_SIDEBAR_WIDTH,
  resizeSidebarWidth,
  visitSidebarWidth,
} from "@/features/smith/right-sidebar-widths"
import type { AgentState } from "@/lib/smith"
import { preloadableLazy } from "@/lib/preloadable-lazy"

// The tabs of the plugins load with the sidebar, not when they first show.
const loadRightSidebar = async () => {
  const [module] = await Promise.all([
    import("@/features/smith/right-sidebar"),
    preloadPluginTabs(),
  ])
  return module
}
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

const PhoneSidebar = React.lazy(async () => {
  const [module] = await Promise.all([
    import("@/features/smith/phone-sidebar"),
    preloadPluginTabs(),
  ])
  return { default: module.PhoneSidebar }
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
 * (Conversation, and the `fixedOnPhone` tabs of plugins: Changes), so they
 * show on the first paint. The strip of the right sidebar (a lazy component)
 * draws the tabs that close and the "+" button into the slot at the end:
 * Browser, Terminal, Files, GitHub, the other plugin tabs, the file tabs and
 * the document tabs.
 */
function AppShellMobileTabRow({
  agentStore,
  currentTab,
  onSelect,
  phoneSidebarStore,
  slotRef,
  viewerContextId,
}: {
  agentStore: SmithStore<AgentState>
  currentTab: string
  onSelect: (item: TabRowItem) => void
  phoneSidebarStore: SmithStore<PhoneSidebarState>
  slotRef: (element: HTMLElement | null) => void
  viewerContextId: string
}) {
  const cwd = useSelector(agentStore, (agentState) => agentState.cwd)
  const hasFeature = useMachineFeatureCheck()
  const fixedTabs = rightSidebarPluginTabs().filter(
    (tab) => tab.fixedOnPhone && hasFeature(tab.feature, tab.featureMarker)
  )
  // The row knows the fixed tabs only: no file or document is needed to know
  // if one of them is selected.
  const selected = useSelector(phoneSidebarStore, (state) =>
    selectedTabRowItem({
      view: currentTab,
      sidebarTab: state.activeTab,
      activeFilePath: state.fileActivePath,
      activeDocumentId: "",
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
      {fixedTabs.map(({ Extra, icon, id, title }) => (
        <React.Fragment key={id}>
          {tab(id, {
            extra: Extra ? (
              <Extra cwd={cwd ?? ""} viewerContextId={viewerContextId} />
            ) : undefined,
            icon,
            label: title,
          })}
        </React.Fragment>
      ))}
      {/* The sidebar's strip draws the tabs that close (Browser, Terminal,
          Files, …) and the "+" button here. */}
      <div ref={slotRef} className="contents" />
    </div>
  )
}

type SidebarAgentStores = {
  agentStore: SmithStore<AgentState>
}

/** What the sidebar shows of the agent of the page. */
function useSidebarAgent({ agentStore }: SidebarAgentStores) {
  return {
    cwd: useSelector(agentStore, (agentState) => agentState.cwd),
    agentId: useSelector(agentStore, (agentState) =>
      agentState.draft ? undefined : agentState.agentId
    ),
    draftModel: useSelector(agentStore, draftModelOf),
  }
}

const AppShellPhoneSidebar = React.memo(function AppShellPhoneSidebar({
  agentStore,
  ...props
}: Omit<PhoneSidebarProps, "agentId" | "cwd" | "draftModel"> &
  SidebarAgentStores) {
  return (
    <React.Suspense fallback={<PanelLoadingFallback label="Loading files…" />}>
      <PhoneSidebar {...props} {...useSidebarAgent({ agentStore })} />
    </React.Suspense>
  )
})

function AppShellDesktopSidebar({
  active,
  agentStore,
  routeAgentId,
  ...props
}: Omit<
  DesktopSidebarProps,
  "agentId" | "cwd" | "draftModel" | "settled" | "terminalAgentId"
> &
  SidebarAgentStores & {
    /** The agent that the user selected; the layout is this agent's. */
    routeAgentId: string | undefined
  }) {
  const agent = useSidebarAgent({ agentStore })
  const terminalAgentId = useSelector(
    agentStore,
    (agentState) => agentState.agentId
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
          {...props}
          {...agent}
          active={active}
          settled={agent.agentId === routeAgentId}
          terminalAgentId={terminalAgentId}
        />
      </React.Suspense>
    </aside>
  )
}

function clampDesktopPanelSize(value: number, min: number, max: number) {
  if (!Number.isFinite(value)) return min
  if (max <= min) return Math.max(0, max)
  return Math.min(max, Math.max(min, value))
}

function AppShellDesktopResizeHandle({
  agentId,
  label,
  max,
  min,
  onResize,
  onResizeEnd,
  onResizeStart,
  size,
}: {
  agentId: string | undefined
  label: string
  max: number
  min: number
  onResize: (size: number) => void
  onResizeEnd?: () => void
  onResizeStart?: () => void
  size: number
}) {
  // Stop the document drag if the sidebar closes or changes agent mid-drag.
  const stopDrag = React.useRef<(() => void) | null>(null)
  React.useLayoutEffect(() => () => stopDrag.current?.(), [agentId])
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
          stopDrag.current = null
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

        stopDrag.current = handlePointerUp
        document.addEventListener("pointermove", handlePointerMove)
        document.addEventListener("pointerup", handlePointerUp)
        document.addEventListener("pointercancel", handlePointerUp)
      }}
    />
  )
}

type AppShellTabsControllerProps = AppShellAgentContentProps & {
  appUiStore: SmithStore<AppShellUiState>
  desktopSidebarStore: DesktopSidebarStore
  diffLineComments: Array<ComposerDiffLineComment>
  gitPanelOpen: boolean
  header?: React.ReactNode
  isMobile: boolean
  onAddDiffLineComment: (
    comment: Omit<ComposerDiffLineComment, "cwd" | "id">
  ) => void
  /** A change of the desktop sidebar that is not a change of the user. */
  onChangeSidebarQuietly: (change: () => void) => void
  onClosePhoneTerminal: () => void
  onCloseSidebarTabs: (items: Array<SidebarTabItem>) => boolean
  onHideTerminal: () => void
  onOpenFileViewTab: (path: string, options?: OpenProjectFileOptions) => void
  /** Close file tabs of the phone sidebar. */
  phoneFileActions: Pick<
    PhoneSidebarProps,
    | "onCloseAllFiles"
    | "onCloseFile"
    | "onCloseFilesToRight"
    | "onCloseOtherFiles"
  >
  phoneSidebarStore: SmithStore<PhoneSidebarState>
  /** The agent that the user selected; undefined for a draft. */
  routeAgentId: string | undefined
  /** A tap on a fixed tab of the mobile tab row. */
  onSelectMobileTab: (item: TabRowItem) => void
  onValueChange: (value: string) => void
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
  desktopSidebarStore,
  displaySettingsStore,
  fileInputRef,
  gitPanelOpen,
  header,
  historyLoad,
  isAgentViewLoading,
  isSubmitting,
  isMobile,
  newAgentProjectOptions,
  onCancelCompaction,
  onCreateAgent,
  onLoadHistory,
  onUnloadHistory,
  onPrefetchHistoryHead,
  onOpenAddProjectDialog,
  onAddDiffLineComment,
  onChangeSidebarQuietly,
  onClosePhoneTerminal,
  onCloseSidebarTabs,
  onHideTerminal,
  onOpenFileViewTab,
  onSelectMobileTab,
  onValueChange,
  phoneFileActions,
  phoneSidebarStore,
  routeAgentId,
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
  const mobileBrowserClassName =
    currentTab === "browser"
      ? "safe-bottom-pane min-h-0 flex-1 overflow-hidden bg-background pb-(--pane-safe-bottom) md:hidden"
      : "hidden"
  const mobileTerminalClassName =
    currentTab === "terminal"
      ? "min-h-0 flex-1 overflow-hidden pb-(--safe-bottom) md:hidden"
      : "hidden"
  // The user wants the right sidebar open. It can still be hidden when the
  // window is too narrow (see use-shell-layout.ts).
  const desktopGitPanelRequested = !isMobile && gitPanelOpen
  const rightShown = useShellLayout((layout) => layout.rightShown)
  const desktopSideWorkspaceFittedWidth = useShellLayout(
    (layout) => layout.rightWidth
  )
  const desktopSideWorkspaceMaxWidth = useShellLayout(
    (layout) => layout.rightMaxWidth
  )
  const desktopGitPanelOpen = desktopGitPanelRequested && rightShown
  const desktopSideWorkspaceOpen = desktopGitPanelOpen
  const machineId = useMachineId()
  const [sidebarWidth, setSidebarWidth] = React.useState(DEFAULT_SIDEBAR_WIDTH)
  React.useLayoutEffect(() => {
    if (!isMobile) {
      setSidebarWidth(visitSidebarWidth(machineId, agentPaneAgentId))
    }
  }, [machineId, agentPaneAgentId, isMobile])
  const [desktopGitPanelMounted, setDesktopGitPanelMounted] =
    React.useState(desktopGitPanelOpen)
  const [desktopPanelResizing, setDesktopPanelResizing] = React.useState(false)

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
          onUnloadHistory={onUnloadHistory}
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
              <AppShellPhoneSidebar
                {...phoneFileActions}
                viewerContextId={viewerContextId}
                agentStore={agentStore}
                active={currentTab === "git"}
                view={currentTab}
                onViewChange={onValueChange}
                rowSlot={mobileTabRowSlot}
                diffLineComments={diffLineComments}
                store={phoneSidebarStore}
                onAddDiffLineComment={onAddDiffLineComment}
                onOpenFile={onOpenFileViewTab}
              />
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
                  onClose={onClosePhoneTerminal}
                  onHide={onClosePhoneTerminal}
                  agentId={terminalAgent.agentId}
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
      return
    }

    if (desktopSideWorkspaceOpen) {
      setDesktopGitPanelMounted(true)
    }
  }, [desktopSideWorkspaceOpen, isMobile])

  React.useEffect(() => {
    if (!isMobile) preloadRightSidebarWhenIdle()
  }, [isMobile])

  const desktopGitPanelRendered =
    desktopSideWorkspaceOpen || desktopGitPanelMounted || desktopGitPanelOpen
  // The agent's width stays the same across tabs, including open files.
  React.useLayoutEffect(() => {
    updateShellLayout({
      rightOpen: desktopGitPanelRequested,
      rightWidth: sidebarWidth,
      rightMinWidth: SHELL_RIGHT_MIN_WIDTH,
    })
  }, [desktopGitPanelRequested, sidebarWidth])
  const desktopSideWorkspaceRendered =
    desktopSideWorkspaceOpen || desktopGitPanelMounted
  const desktopSideWorkspaceWidth = desktopSideWorkspaceOpen
    ? desktopSideWorkspaceFittedWidth
    : 0
  const desktopTransitionClassName = !desktopPanelResizing
    ? "transition-[width] duration-200 ease-linear"
    : ""
  const desktopResizeStart = () => {
    setDesktopPanelResizing(true)
  }
  const desktopResizeEnd = () => {
    setDesktopPanelResizing(false)
  }
  const setDesktopSideWorkspaceWidth = (nextSize: number) => {
    // A sidebar that the user resizes gets priority over the left sidebar.
    focusShellSide("right")
    setSidebarWidth(
      resizeSidebarWidth(machineId, agentPaneAgentId, sidebarWidth, nextSize)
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
          phoneSidebarStore={phoneSidebarStore}
          slotRef={setMobileTabRowSlot}
          viewerContextId={viewerContextId}
        />
      ) : null}
      {isMobile ? <MachineConnectionBanner /> : null}

      {isMobile ? (
        <div className="flex min-h-0 flex-1 overflow-hidden">{agentPane}</div>
      ) : (
        <div className="relative flex min-h-0 flex-1 overflow-hidden">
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
                    agentId={agentPaneAgentId}
                    label="Resize right sidebar"
                    min={Math.min(
                      SHELL_RIGHT_MIN_WIDTH,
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
                    <AppShellDesktopSidebar
                      viewerContextId={viewerContextId}
                      agentStore={agentStore}
                      active={desktopGitPanelOpen}
                      diffLineComments={diffLineComments}
                      onAddDiffLineComment={onAddDiffLineComment}
                      onChangeQuietly={onChangeSidebarQuietly}
                      onCloseTabs={onCloseSidebarTabs}
                      onHideTerminal={onHideTerminal}
                      onOpenFile={onOpenFileViewTab}
                      routeAgentId={routeAgentId}
                      store={desktopSidebarStore}
                    />
                  ) : null}
                </div>
              </div>
            ) : null}
          </aside>
        </div>
      )}
    </div>
  )
}
