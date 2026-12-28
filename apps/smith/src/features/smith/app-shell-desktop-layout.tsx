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
import {
  areaBoxes,
  isConversationPane,
  MIN_TOOL_WIDTH,
  setToolWidth,
  toolWidth,
} from "@/features/smith/right-sidebar-layout"
import {
  changeLayout,
  type DesktopSidebarStore,
} from "@/features/smith/right-sidebar-layout-state"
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
  updateShellLayout,
  useShellLayout,
} from "@/hooks/use-shell-layout"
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

// A new conversation element also renders the panes, but not the tools.
const AppShellDesktopSidebar = React.memo(function AppShellDesktopSidebar({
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
})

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
  onPreview,
  onResize,
  size,
}: {
  agentId: string | undefined
  label: string
  max: number
  min: number
  /** Show a size while the pointer drags; null ends the drag. */
  onPreview: (size: number | null) => void
  /** Keep a size. */
  onResize: (size: number) => void
  size: number
}) {
  // Stop the document drag if the sidebar closes or changes agent mid-drag.
  const stopDrag = React.useRef<(() => void) | null>(null)
  React.useLayoutEffect(() => () => stopDrag.current?.(), [agentId])
  const propsRef = useLatestRef({
    max,
    min,
    onPreview,
    onResize,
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

  const clampSize = (nextSize: number) =>
    clampDesktopPanelSize(nextSize, propsRef.current.min, propsRef.current.max)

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
        const { onResize, size: current } = propsRef.current
        onResize(
          clampSize(current + (event.key === "ArrowLeft" ? delta : -delta))
        )
      }}
      onPointerDown={(event) => {
        if (event.button !== 0) return
        event.preventDefault()

        const startX = event.clientX
        const startSize = propsRef.current.size
        let nextSize = startSize

        const cursor = getSidebarHorizontalResizeCursor()
        const previousCursor = document.body.style.cursor
        const previousUserSelect = document.body.style.userSelect
        const cleanupGlobalResizeCursor = installGlobalResizeCursor(cursor)

        propsRef.current.onPreview(startSize)
        Object.assign(document.body.style, {
          userSelect: "none",
          cursor,
        })

        const handlePointerMove = (moveEvent: PointerEvent) => {
          nextSize = clampSize(startSize + startX - moveEvent.clientX)
          propsRef.current.onPreview(nextSize)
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
          if (nextSize !== startSize) propsRef.current.onResize(nextSize)
          propsRef.current.onPreview(null)
        }

        stopDrag.current = handlePointerUp
        document.addEventListener("pointermove", handlePointerMove)
        document.addEventListener("pointerup", handlePointerUp)
        document.addEventListener("pointercancel", handlePointerUp)
      }}
    />
  )
}

/**
 * The panes of the desktop: the conversation and the tools, each at its box
 * of the layout (`areaBoxes`). Both boxes are always in the page and only
 * their place changes, so the conversation keeps its DOM nodes at any place.
 * The conversation comes as a prop, so a change of the layout renders this
 * component and not the conversation.
 */
function AppShellDesktopPanes({
  conversation,
  open,
  routeAgentId,
  store,
  ...sidebarProps
}: Omit<
  React.ComponentProps<typeof AppShellDesktopSidebar>,
  "active" | "store"
> & {
  conversation: React.ReactNode
  /**
   * The user wants the tools open. They can still be hidden when the window
   * is too narrow (see use-shell-layout.ts).
   */
  open: boolean
  store: DesktopSidebarStore
}) {
  const root = useSelector(store, (state) => state.layout.root)
  const chosenWidth = useSelector(store, (state) => toolWidth(state.layout))
  const [draggedWidth, setDraggedWidth] = React.useState<number | null>(null)
  const width = draggedWidth ?? chosenWidth
  const rightShown = useShellLayout((layout) => layout.rightShown)
  const fittedWidth = useShellLayout((layout) => layout.rightWidth)
  const maxWidth = useShellLayout((layout) => layout.rightMaxWidth)
  const shown = open && rightShown
  const shownWidth = shown ? fittedWidth : 0
  const [mounted, setMounted] = React.useState(shown)
  if (shown && !mounted) setMounted(true)

  React.useEffect(preloadRightSidebarWhenIdle, [])
  React.useLayoutEffect(() => {
    updateShellLayout({
      rightOpen: open,
      rightWidth: width,
      rightMinWidth: MIN_TOOL_WIDTH,
    })
  }, [open, width])

  const boxes = areaBoxes(root, () => shownWidth)
  const conversationBox = boxes.find(({ node }) => isConversationPane(node))
  const toolsBox = boxes.find(({ node }) => !isConversationPane(node))
  const transitionClassName =
    draggedWidth === null
      ? "transition-[left,right,width] duration-200 ease-linear"
      : ""

  return (
    <div className="relative flex min-h-0 flex-1 overflow-hidden">
      <div
        data-desktop-panel="conversation"
        className={`absolute overflow-hidden max-md:inset-0! ${transitionClassName}`}
        style={conversationBox?.box}
      >
        {conversation}
      </div>

      {/* The aside is always in the page, also while it is empty and
          closed: in WebKit, adding or removing this sibling of the
          conversation made the browser lay out the whole conversation
          again (about 500 ms for a long one). Its width only changes. */}
      <aside
        aria-label="Desktop side workspace"
        aria-hidden={!shown}
        data-state={shown ? "open" : "closed"}
        data-desktop-panel="side-workspace"
        className={`absolute hidden overflow-visible bg-background pt-[env(safe-area-inset-top)] data-[state=closed]:pointer-events-none md:flex ${transitionClassName}`}
        style={toolsBox?.box}
      >
        {mounted ? (
          <div
            data-desktop-panel="git"
            className={`relative h-full min-h-0 min-w-0 shrink-0 overflow-visible ${transitionClassName}`}
            style={{ width: shownWidth }}
          >
            {shown ? (
              <AppShellDesktopResizeHandle
                agentId={routeAgentId}
                label="Resize right sidebar"
                min={Math.min(MIN_TOOL_WIDTH, maxWidth)}
                max={maxWidth}
                size={shownWidth}
                onPreview={(size) => {
                  // Tools that the user resizes get priority over the left
                  // sidebar.
                  if (size !== null) focusShellSide("right")
                  setDraggedWidth(size)
                }}
                onResize={(size) => {
                  focusShellSide("right")
                  changeLayout(store, (layout) => setToolWidth(layout, size))
                }}
              />
            ) : null}
            <div className="h-full min-h-0 min-w-0 overflow-hidden">
              <AppShellDesktopSidebar
                {...sidebarProps}
                active={shown}
                routeAgentId={routeAgentId}
                store={store}
              />
            </div>
          </div>
        ) : null}
      </aside>
    </div>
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
        <AppShellDesktopPanes
          conversation={agentPane}
          open={gitPanelOpen}
          viewerContextId={viewerContextId}
          agentStore={agentStore}
          diffLineComments={diffLineComments}
          onAddDiffLineComment={onAddDiffLineComment}
          onChangeQuietly={onChangeSidebarQuietly}
          onCloseTabs={onCloseSidebarTabs}
          onHideTerminal={onHideTerminal}
          onOpenFile={onOpenFileViewTab}
          routeAgentId={routeAgentId}
          store={desktopSidebarStore}
        />
      )}
    </div>
  )
}
