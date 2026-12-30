import * as React from "react"

import { Spinner } from "@/components/ui/spinner"
import { MessageSquareIcon } from "lucide-react"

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
import { cn } from "@/lib/utils"
import { PaneTab, tabStateClass } from "@/features/smith/pane-tab"
import { selectedTabRowItem, type TabRowItem } from "@/features/smith/tab-row"
import type { PhoneSidebarProps } from "@/features/smith/phone-sidebar"
import type { PhoneSidebarState } from "@/features/smith/phone-sidebar-state"
import { PaneArea, type PaneAreaHandle } from "@/features/smith/pane-area"
import type { DesktopSidebarStore } from "@/features/smith/right-sidebar-layout-state"
import type { OpenProjectFileOptions } from "@/features/smith/right-sidebar-types"
import { MachineConnectionBanner } from "@/features/smith/machines"
import { JobFocusWatcher } from "@/features/smith/agent/job-state"
import {
  useSelector,
  type SmithStore,
} from "@/features/smith/tanstack-store-utils"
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
 * The Conversation tab of the phone. Its icon stays at the left edge while the
 * row scrolls, and its label slides below it with the other tabs.
 */
function PhoneConversationTab({
  active,
  onSelect,
  scrolled,
}: {
  active: boolean
  onSelect: () => void
  scrolled: boolean
}) {
  const labelRef = React.useRef<HTMLSpanElement>(null)
  const select = () => {
    onSelect()
    const label = labelRef.current
    const row = label?.parentElement
    // The first tap keeps the place in the row, so the tab that the user came
    // from stays near, but does not leave a part of the label. The next tap
    // goes to the start.
    if (label && row && (active || row.scrollLeft < label.offsetWidth))
      row.scrollTo({ left: 0, behavior: "smooth" })
  }
  return (
    <>
      <button
        type="button"
        aria-label="Conversation"
        aria-pressed={active}
        data-conversation-tab=""
        className={cn(
          "sticky left-0 z-10 flex h-full w-11.5 shrink-0 items-center pl-2",
          active ? "text-foreground" : "text-muted-foreground"
        )}
        onClick={select}
      >
        {/* Hides the tabs below the icon, with a fade at the right. */}
        <span
          aria-hidden
          className={cn(
            "absolute inset-y-0 left-0 w-14 bg-linear-to-r from-background from-80% to-transparent transition-opacity duration-100",
            !scrolled && "opacity-0"
          )}
        />
        <span
          className={cn(
            "relative flex h-8 w-9.5 items-center justify-center rounded-md transition-colors duration-100",
            scrolled && active && "bg-muted"
          )}
        >
          <MessageSquareIcon className="size-4" />
        </span>
      </button>
      {/* The whole pill, below the icon. The button is the one for the
          keyboard and screen readers. */}
      <span
        ref={labelRef}
        aria-hidden
        className={cn(
          "relative -ml-11.5 flex h-8 shrink-0 items-center rounded-md border border-transparent pr-2.5 pl-8 text-sm font-medium transition-colors select-none before:absolute before:inset-x-0 before:-inset-y-1.5",
          tabStateClass(active && !scrolled)
        )}
        onClick={select}
      >
        Conversation
      </span>
    </>
  )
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
  const [scrolled, setScrolled] = React.useState(false)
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
      className="relative no-scrollbar flex h-12 w-full shrink-0 items-center gap-2 overflow-x-auto border-b border-border/70 bg-background md:hidden"
      onScroll={(event) => setScrolled(event.currentTarget.scrollLeft > 2)}
    >
      <PhoneConversationTab
        active={selected === "conversation"}
        scrolled={scrolled}
        onSelect={() => onSelect("conversation")}
      />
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

type DesktopPanesProps = Omit<
  React.ComponentProps<typeof PaneArea>,
  "agentId" | "cwd" | "draftModel" | "terminalAgentId" | "Tools"
>

function AppShellDesktopPanes({ agentStore, ...props }: DesktopPanesProps) {
  React.useEffect(preloadRightSidebarWhenIdle, [])
  return (
    <PaneArea
      {...props}
      {...useSidebarAgent({ agentStore })}
      agentStore={agentStore}
      terminalAgentId={useSelector(agentStore, ({ agentId }) => agentId)}
      Tools={RightSidebar}
    />
  )
}

type AppShellTabsControllerProps = AppShellAgentContentProps & {
  appUiStore: SmithStore<AppShellUiState>
  desktopSidebarStore: DesktopSidebarStore
  diffLineComments: Array<ComposerDiffLineComment>
  newAgentButton: React.ReactNode
  paneAreaRef: React.Ref<PaneAreaHandle>
  header?: React.ReactNode
  isMobile: boolean
  onAddDiffLineComment: (
    comment: Omit<ComposerDiffLineComment, "cwd" | "id">
  ) => void
  /** A change of the desktop sidebar that is not a change of the user. */
  onChangeSidebarQuietly: (change: () => void) => void
  onClosePhoneTerminal: () => void
  onCloseSidebarTabs: (items: Array<TabRowItem>) => boolean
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
  header,
  historyLoad,
  isAgentViewLoading,
  isSubmitting,
  isMobile,
  newAgentButton,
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
  paneAreaRef,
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
      data-conversation-visible={
        isMobile ? currentTab === "conversation" : undefined
      }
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
          newAgentButton={newAgentButton}
          ref={paneAreaRef}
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
