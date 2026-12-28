import * as React from "react"
import { useQuery } from "@tanstack/react-query"

import {
  FilePathBreadcrumb,
  ProjectFileContent,
  ProjectFilesWorkspace,
  ProjectFileTreePane,
  ProjectOpenFileDialog,
  projectFileTreeQueryOptions,
  type ProjectFilesPreviewMode,
} from "@/features/smith/right-sidebar-project-files"
import {
  useMachineFeature,
  useMachineFeatureCheck,
} from "@/features/smith/machine-store"
import { GitPanelErrorToasts } from "@/features/smith/right-sidebar-git-toolbar"
import {
  CommitDiffContent,
  createGitCommitDiffTab,
} from "@/features/smith/right-sidebar-commit-diff"
import { RightSidebarTabStrip } from "@/features/smith/right-sidebar-tab-strip"
import { GitCommitsSection } from "@/features/smith/right-sidebar-git-commits"
import { GitChangesTabCount } from "@/features/smith/right-sidebar-git-header-actions"
import { FileReviewContent } from "@/features/smith/right-sidebar-git-review"
import { normalizeCwd } from "@/features/smith/right-sidebar-shared"
import type {
  OpenProjectFileOptions,
  GitCommitDiffTab,
  GitCommitDiffTabRequest,
  RightSidebarPluginTabId,
  RightSidebarProps,
  RightSidebarTabValue,
} from "@/features/smith/right-sidebar-types"
import { isPluginRightSidebarTab } from "@/features/smith/right-sidebar-types"
import { rightSidebarPluginTabs } from "@/features/smith/plugins/registry"
import {
  applyTabRowChange,
  selectedSidebarItem,
  selectedTabRowItem,
  sidebarItemChange,
  tabRowItemChange,
  type TabRowItem,
} from "@/features/smith/tab-row"
import { useIsMobile } from "@/hooks/use-mobile"
import { useElementWidth } from "@/hooks/use-element-width"
import {
  MOBILE_BROWSER_TAB_STORAGE_KEY,
  MOBILE_TERMINAL_TAB_STORAGE_KEY,
  RIGHT_SIDEBAR_CLOSED_PLUGIN_TABS_STORAGE_KEY,
  RIGHT_SIDEBAR_FILES_TAB_STORAGE_KEY,
  RIGHT_SIDEBAR_GITHUB_TAB_STORAGE_KEY,
  RIGHT_SIDEBAR_HISTORY_TAB_STORAGE_KEY,
  RIGHT_SIDEBAR_LINEAR_TAB_STORAGE_KEY,
  safeLocalStorageGetItem,
  safeLocalStorageSetItem,
} from "@/lib/smith"
import type { ComposerDiffLineComment } from "@/features/smith/app-shell-composer-state"
import "@/features/smith/agent/register"
import { useAgentExtensions } from "@/features/smith/agent/agent-extensions"
import { BrowserPanel } from "@/features/smith/agent/browser-panel"
import { useAgentBrowserUse } from "@/features/smith/agent/browser-use"
import { usePreviewAddress } from "@/features/smith/agent/browser-preview"
import { GitHubPanel } from "@/features/smith/right-sidebar-github"
import {
  LinearMarkIcon,
  LinearPanel,
} from "@/features/smith/right-sidebar-linear"
import { useGitHubRepo } from "@/features/smith/right-sidebar-issues-data"
import { cn } from "@/lib/utils"
import { useMachineId } from "@/lib/smith/machine-context"
export { preloadProjectFileEditor } from "@/features/smith/right-sidebar-project-files"

const EMPTY_RIGHT_SIDEBAR_DIFF_LINE_COMMENTS: Array<ComposerDiffLineComment> =
  []
const EMPTY_RIGHT_SIDEBAR_FILE_TABS: NonNullable<
  RightSidebarProps["fileTabs"]
> = []

// The Files and GitHub tabs are closed until the user adds them with the +
// button. The choice is for the window, not for one agent.
// The narrowest file view next to the narrowest tree (220 px).
const FILE_WITH_TREE_MIN_WIDTH = 280 + 220

function useStoredTabOpen(key: string) {
  const [open, setOpenState] = React.useState(
    () => safeLocalStorageGetItem(key) === "1"
  )
  const setOpen = (next: boolean) => {
    setOpenState(next)
    safeLocalStorageSetItem(key, next ? "1" : "0")
  }
  return [open, setOpen] as const
}

function readStoredHistoryAsTab() {
  return safeLocalStorageGetItem(RIGHT_SIDEBAR_HISTORY_TAB_STORAGE_KEY) === "1"
}

function storeHistoryAsTab(historyAsTab: boolean) {
  safeLocalStorageSetItem(
    RIGHT_SIDEBAR_HISTORY_TAB_STORAGE_KEY,
    historyAsTab ? "1" : "0"
  )
}

function readClosedPluginTabIds(): ReadonlySet<string> {
  const value = safeLocalStorageGetItem(
    RIGHT_SIDEBAR_CLOSED_PLUGIN_TABS_STORAGE_KEY
  )
  if (!value) return new Set()
  try {
    const parsed = JSON.parse(value) as unknown
    return new Set(
      Array.isArray(parsed)
        ? parsed.filter((id): id is string => typeof id === "string")
        : []
    )
  } catch {
    return new Set()
  }
}

function storeClosedPluginTabIds(ids: ReadonlySet<string>) {
  safeLocalStorageSetItem(
    RIGHT_SIDEBAR_CLOSED_PLUGIN_TABS_STORAGE_KEY,
    JSON.stringify([...ids])
  )
}

type RightSidebarLocalState = {
  uncontrolledActiveTab: RightSidebarTabValue
  inlineActiveFilePath: string
  openFileDialogOpen: boolean
  commitDiffTabs: Array<GitCommitDiffTab>
}

type RightSidebarLocalAction =
  | { type: "set-active-tab"; tab: RightSidebarTabValue }
  | { type: "set-inline-active-file"; path: string }
  | { type: "set-open-file-dialog-open"; open: boolean }
  | { type: "upsert-commit-diff-tab"; tab: GitCommitDiffTab }
  | {
      type: "close-commit-diff-keys"
      keys: Array<string>
      /** The shown commit diff closes, and no other tab can show. */
      leaveTab: boolean
    }
  | { type: "close-other-commit-diffs"; key: string }
  | { type: "reorder-commit-diffs"; keys: Array<string> }
  | { type: "reset-navigation"; resetActiveTab: boolean }

const initialRightSidebarLocalState = {
  uncontrolledActiveTab: "review",
  inlineActiveFilePath: "",
  openFileDialogOpen: false,
  commitDiffTabs: [],
} satisfies RightSidebarLocalState

function rightSidebarLocalReducer(
  state: RightSidebarLocalState,
  action: RightSidebarLocalAction
): RightSidebarLocalState {
  switch (action.type) {
    case "set-active-tab":
      return { ...state, uncontrolledActiveTab: action.tab }
    case "set-inline-active-file":
      return { ...state, inlineActiveFilePath: action.path }
    case "set-open-file-dialog-open":
      return { ...state, openFileDialogOpen: action.open }
    case "upsert-commit-diff-tab":
      return {
        ...state,
        commitDiffTabs: state.commitDiffTabs.some(
          (existing) => existing.key === action.tab.key
        )
          ? state.commitDiffTabs.map((existing) =>
              existing.key === action.tab.key ? action.tab : existing
            )
          : [...state.commitDiffTabs, action.tab],
        uncontrolledActiveTab: "commit-diff",
      }
    case "close-commit-diff-keys": {
      const keySet = new Set(action.keys)
      return {
        ...state,
        commitDiffTabs: state.commitDiffTabs.filter(
          (tab) => !keySet.has(tab.key)
        ),
        uncontrolledActiveTab:
          action.leaveTab && state.uncontrolledActiveTab === "commit-diff"
            ? "review"
            : state.uncontrolledActiveTab,
      }
    }
    case "close-other-commit-diffs":
      return {
        ...state,
        commitDiffTabs: state.commitDiffTabs.filter(
          (tab) => tab.key === action.key
        ),
        uncontrolledActiveTab: "commit-diff",
      }
    case "reorder-commit-diffs": {
      const byKey = new Map(state.commitDiffTabs.map((tab) => [tab.key, tab]))
      const ordered = action.keys.flatMap((key) => {
        const tab = byKey.get(key)
        return tab ? [tab] : []
      })
      const keySet = new Set(action.keys)
      const missing = state.commitDiffTabs.filter((tab) => !keySet.has(tab.key))
      return { ...state, commitDiffTabs: [...ordered, ...missing] }
    }
    case "reset-navigation":
      return {
        ...state,
        inlineActiveFilePath: "",
        commitDiffTabs: [],
        uncontrolledActiveTab: action.resetActiveTab
          ? "review"
          : state.uncontrolledActiveTab,
      }
  }
}

export function RightSidebar({
  viewerContextId,
  cwd,
  agentId,
  draftModel,
  active,
  activeFilePath = "",
  activeTab: controlledActiveTab,
  activeCommitDiffKey = "",
  diffLineComments = EMPTY_RIGHT_SIDEBAR_DIFF_LINE_COMMENTS,
  filePreviewPath = "",
  fileTabs = EMPTY_RIGHT_SIDEBAR_FILE_TABS,
  fileTreeCollapsed = false,
  fileTreeHistory = null,
  fileTreeReveal = 0,
  onActiveFileChange,
  onActiveTabChange,
  onActiveCommitDiffChange,
  onAddDiffLineComment,
  onCloseAllFiles,
  onCloseFile,
  onCloseFilesToRight,
  onCloseOtherFiles,
  onFileTreeCollapsedChange,
  onFileTreeHistoryChange,
  onOpenFile,
  onReorderFiles,
  onRevealFileInTree,
  showToolbar = true,
  tabRow,
}: RightSidebarProps) {
  const machineId = useMachineId()
  const normalizedCwd = normalizeCwd(cwd)
  const isMobile = useIsMobile()
  const featureAvailable = useMachineFeatureCheck()
  const browserAvailable = useMachineFeature("browser")
  const browserUse = useAgentBrowserUse(viewerContextId, agentId)
  const previewAddress = usePreviewAddress(machineId, normalizedCwd)
  // Agents whose Browser tab the user closed. The tab comes back from the
  // + menu, or when the agent needs the user in its browser.
  const [browserClosedFor, setBrowserClosedFor] = React.useState<
    ReadonlySet<string>
  >(() => new Set())
  const browserClosed = browserClosedFor.has(agentId ?? "")
  const [filesTabOpen, setFilesTabOpen] = useStoredTabOpen(
    RIGHT_SIDEBAR_FILES_TAB_STORAGE_KEY
  )
  const [githubTabOpen, setGithubTabOpen] = useStoredTabOpen(
    RIGHT_SIDEBAR_GITHUB_TAB_STORAGE_KEY
  )
  const [linearTabOpen, setLinearTabOpen] = useStoredTabOpen(
    RIGHT_SIDEBAR_LINEAR_TAB_STORAGE_KEY
  )
  const linearAvailable = useMachineFeature("linear")
  // The Terminal and Browser tabs of the mobile row. They show after the
  // user adds them from the + menu.
  const [terminalTabOpen, setTerminalTabOpen] = useStoredTabOpen(
    MOBILE_TERMINAL_TAB_STORAGE_KEY
  )
  const [mobileBrowserTabOpen, setMobileBrowserTabOpen] = useStoredTabOpen(
    MOBILE_BROWSER_TAB_STORAGE_KEY
  )
  const [closedPluginTabIds, setClosedPluginTabIds] = React.useState(
    readClosedPluginTabIds
  )
  const setPluginTabClosed = (id: RightSidebarPluginTabId, closed: boolean) => {
    setClosedPluginTabIds((current) => {
      const next = new Set(current)
      if (closed) next.add(id)
      else next.delete(id)
      return next
    })
  }
  React.useEffect(() => {
    storeClosedPluginTabIds(closedPluginTabIds)
  }, [closedPluginTabIds])
  const issuesAvailable = useMachineFeature("github-issues")
  const githubRepo = useGitHubRepo({
    viewerContextId,
    cwd: normalizeCwd(cwd),
    enabled: active && issuesAvailable,
  })
  const [localState, dispatchLocal] = React.useReducer(
    rightSidebarLocalReducer,
    initialRightSidebarLocalState
  )
  const [historyAsTab, setHistoryAsTabState] = React.useState(
    readStoredHistoryAsTab
  )
  const hasControlledActiveTab = controlledActiveTab !== undefined
  const activeTab = controlledActiveTab ?? localState.uncontrolledActiveTab
  const setActiveTab = (tab: RightSidebarTabValue) => {
    dispatchLocal({ type: "set-active-tab", tab })
    onActiveTabChange?.(tab)
  }
  const availablePluginTabs = rightSidebarPluginTabs().filter(
    (tab) =>
      (!tab.requiresAgent || Boolean(agentId)) &&
      (!tab.preview || Boolean(agentId) || Boolean(cwd)) &&
      (!tab.feature || featureAvailable(tab.feature))
  )
  const pluginTabs = availablePluginTabs.filter(
    (tab) => !closedPluginTabIds.has(tab.id)
  )
  const closedPluginTabs = availablePluginTabs.filter((tab) =>
    closedPluginTabIds.has(tab.id)
  )
  const activePluginTab = isPluginRightSidebarTab(activeTab)
    ? availablePluginTabs.find((tab) => tab.id === activeTab)
    : undefined
  React.useEffect(() => {
    if (!activePluginTab || !closedPluginTabIds.has(activePluginTab.id)) return
    setClosedPluginTabIds((current) => {
      if (!current.has(activePluginTab.id)) return current
      const next = new Set(current)
      next.delete(activePluginTab.id)
      return next
    })
  }, [activePluginTab, closedPluginTabIds])
  const pluginState = useAgentExtensions(
    viewerContextId,
    agentId,
    active && Boolean(agentId)
  ).data
  const pluginTabIndicators = new Map<RightSidebarPluginTabId, string>()
  for (const tab of availablePluginTabs) {
    const indicator = tab.indicator?.(pluginState ?? {})
    if (indicator) pluginTabIndicators.set(tab.id, indicator)
  }
  const setHistoryAsTab = (value: boolean) => {
    setHistoryAsTabState(value)
    storeHistoryAsTab(value)
  }
  const previewMode: ProjectFilesPreviewMode = "external"
  const panelHasCardChrome = showToolbar && !isMobile
  const currentFilePath = activeFilePath
  const hasOpenFileTabs = fileTabs.length > 0
  const activeCommitDiffTab = localState.commitDiffTabs.find(
    (tab) => tab.key === activeCommitDiffKey
  )
  // A commit diff that closed, or that the sidebar does not have (the
  // stored tab of an agent, after a reload or in another folder), cannot
  // stay the shown tab: Changes shows.
  const commitDiffGone = activeTab === "commit-diff" && !activeCommitDiffTab
  const leaveGoneCommitDiffEffectEvent = React.useEffectEvent(() => {
    onActiveTabChange?.("review")
  })
  React.useLayoutEffect(() => {
    if (commitDiffGone) leaveGoneCommitDiffEffectEvent()
  }, [commitDiffGone])
  const pluginTabGone =
    isPluginRightSidebarTab(activeTab) &&
    !availablePluginTabs.some((tab) => tab.id === activeTab)
  const leaveGonePluginTab = React.useEffectEvent(() => {
    if (hasControlledActiveTab) onActiveTabChange?.("review")
    else setActiveTab("review")
  })
  React.useLayoutEffect(() => {
    if (pluginTabGone) leaveGonePluginTab()
  }, [pluginTabGone])
  const fileDialogTreeQuery = useQuery({
    ...projectFileTreeQueryOptions({
      machineId,
      viewerContextId,
      cwd: normalizedCwd,
    }),
    enabled: Boolean(
      ((active && hasOpenFileTabs) || localState.openFileDialogOpen) &&
      viewerContextId &&
      normalizedCwd
    ),
    select: (data) => data.paths,
    notifyOnChangeProps: ["data"],
  })
  const fileDialogPaths = fileDialogTreeQuery.data ?? []

  const openFile = (path: string, options?: OpenProjectFileOptions) => {
    if (!path) return
    setActiveTab("files")
    onOpenFile?.(path, options)
    onActiveFileChange?.(path)
  }

  const openCommitDiff = (request: GitCommitDiffTabRequest) => {
    if (!request.commit) return

    const tab = createGitCommitDiffTab(request)
    dispatchLocal({ type: "upsert-commit-diff-tab", tab })
    onActiveCommitDiffChange?.(tab.key)
    onActiveTabChange?.("commit-diff")
  }

  const closeCommitDiffKeys = (keys: Array<string>) => {
    const keySet = new Set(keys)
    const closingActiveTab = keySet.has(activeCommitDiffKey)
    const firstClosedIndex = localState.commitDiffTabs.findIndex((tab) =>
      keySet.has(tab.key)
    )
    const nextTabs = localState.commitDiffTabs.filter(
      (tab) => !keySet.has(tab.key)
    )
    const nextActive = closingActiveTab
      ? nextTabs[Math.max(0, firstClosedIndex - 1)] || nextTabs[0]
      : undefined
    dispatchLocal({
      type: "close-commit-diff-keys",
      keys,
      leaveTab: closingActiveTab && !nextActive,
    })
    if (!closingActiveTab) return
    onActiveCommitDiffChange?.(nextActive?.key || "")
    if (!nextActive) onActiveTabChange?.("review")
  }

  const closeCommitDiff = (key: string) => {
    closeCommitDiffKeys([key])
  }

  const closeOtherCommitDiffs = (key: string) => {
    dispatchLocal({ type: "close-other-commit-diffs", key })
    onActiveCommitDiffChange?.(key)
    onActiveTabChange?.("commit-diff")
  }

  const closeCommitDiffsToRight = (key: string) => {
    const index = localState.commitDiffTabs.findIndex((tab) => tab.key === key)
    if (index < 0) return
    closeCommitDiffKeys(
      localState.commitDiffTabs.slice(index + 1).map((tab) => tab.key)
    )
  }

  const closeAllCommitDiffs = () => {
    closeCommitDiffKeys(localState.commitDiffTabs.map((tab) => tab.key))
  }

  const reorderCommitDiffs = (keys: Array<string>) => {
    dispatchLocal({ type: "reorder-commit-diffs", keys })
  }

  // The selected tab of the strip, and a tap on one of its tabs. In the
  // mobile row, a tab of the sidebar is selected only while the page shows
  // the sidebar, and a tap also shows the sidebar.
  const sidebarSelection = {
    sidebarTab: activeTab,
    activeFilePath: currentFilePath,
    activeCommitDiffKey: activeCommitDiffTab?.key || "",
  }
  const selectedTab = tabRow
    ? selectedTabRowItem({ view: tabRow.view, ...sidebarSelection })
    : selectedSidebarItem(sidebarSelection)
  const selectTab = (item: TabRowItem) => {
    applyTabRowChange(
      tabRow ? tabRowItemChange(item) : sidebarItemChange(item),
      {
        setView: tabRow?.onViewChange,
        setSidebarTab: setActiveTab,
        setActiveFile: onActiveFileChange,
        setActiveCommitDiff: (key) => onActiveCommitDiffChange?.(key),
      }
    )
  }

  // The tree shows next to an open file only where both fit. A narrow
  // sidebar shows the file alone, and has no tree toggle.
  const { ref: fileRowRef, width: fileRowWidth } = useElementWidth()
  const fileTreeFits = fileRowWidth >= FILE_WITH_TREE_MIN_WIDTH

  // The mobile row draws Conversation and Changes itself: they are fixed
  // there, and must show before this lazy component loads. Browser and
  // Terminal close, so the strip draws them, also in the row.
  // On desktop, the Browser tab comes by itself when the agent uses its
  // browser or the project has a preview. In the mobile row, it comes only
  // from the + menu, or when the agent needs the user in its browser.
  const showBrowser =
    browserAvailable &&
    (selectedTab === "browser" ||
      Boolean(browserUse.handoff) ||
      (tabRow
        ? mobileBrowserTabOpen
        : !browserClosed && (browserUse.used || Boolean(previewAddress))))
  // The terminal is a view of the page in the mobile layout only. Its tab
  // shows also while the view is shown, for example from the header button.
  const showTerminal =
    Boolean(tabRow) && (terminalTabOpen || selectedTab === "terminal")
  // After its tab closes, the page shows the first tab.
  const leaveClosedTab = (item: TabRowItem) => {
    if (selectedTab === item) selectTab(tabRow ? "conversation" : "review")
  }

  // The Files tab (the tree). It shows after the user adds it, or while the
  // tree is the shown pane (for example from its shortcut). On desktop, the
  // tree shows next to an open file, so there is no Files tab then.
  const treeIsPane = isMobile || !hasOpenFileTabs
  const treeShown = activeTab === "files" && !currentFilePath
  const showFilesTab = treeIsPane && (filesTabOpen || treeShown)
  const githubTabAvailable =
    issuesAvailable && githubRepo.data?.available === true
  const showGithubTab =
    activeTab === "issues" || (githubTabAvailable && githubTabOpen)
  const showLinearTab =
    activeTab === "linear" || (linearAvailable && linearTabOpen)

  React.useEffect(() => {
    dispatchLocal({
      type: "reset-navigation",
      resetActiveTab: !hasControlledActiveTab,
    })
  }, [hasControlledActiveTab, isMobile, normalizedCwd])

  return (
    <div className="h-full min-h-[520px] w-full min-w-0">
      <GitPanelErrorToasts
        viewerContextId={viewerContextId}
        cwd={normalizedCwd}
        active={active}
      />
      <div
        className={cn(
          "flex h-full min-h-[520px] min-w-0 flex-col overflow-hidden bg-card/50",
          panelHasCardChrome
            ? "rounded-xl border border-border/80"
            : "rounded-none border-0"
        )}
      >
        <RightSidebarTabStrip
          cwd={normalizedCwd}
          commitDiffTabs={localState.commitDiffTabs}
          filePreviewPath={filePreviewPath}
          fileTabs={fileTabs}
          rowSlot={tabRow?.slot}
          selected={selectedTab}
          onSelect={selectTab}
          onCloseAllCommitDiffs={closeAllCommitDiffs}
          onCloseAllFiles={onCloseAllFiles}
          onCloseCommitDiff={closeCommitDiff}
          onCloseCommitDiffsToRight={closeCommitDiffsToRight}
          onCloseFile={onCloseFile}
          onCloseFilesToRight={onCloseFilesToRight}
          onCloseOtherCommitDiffs={closeOtherCommitDiffs}
          onCloseOtherFiles={onCloseOtherFiles}
          onOpenFileDialog={() => {
            dispatchLocal({ type: "set-open-file-dialog-open", open: true })
          }}
          onPinFile={(path) => openFile(path, { pin: true })}
          onRevealFile={
            !isMobile && onRevealFileInTree
              ? (path) => {
                  setActiveTab("files")
                  onActiveFileChange?.(path)
                  onRevealFileInTree(path)
                }
              : undefined
          }
          onReorderCommitDiffs={reorderCommitDiffs}
          onReorderFiles={onReorderFiles}
          reviewTabExtra={
            <GitChangesTabCount
              viewerContextId={viewerContextId}
              cwd={normalizedCwd}
            />
          }
          showBrowser={showBrowser}
          onCloseBrowser={() => {
            if (tabRow) setMobileBrowserTabOpen(false)
            else {
              setBrowserClosedFor((current) =>
                new Set(current).add(agentId ?? "")
              )
            }
            leaveClosedTab("browser")
          }}
          onOpenBrowser={
            browserAvailable && !showBrowser
              ? () => {
                  if (tabRow) setMobileBrowserTabOpen(true)
                  else {
                    setBrowserClosedFor((current) => {
                      const next = new Set(current)
                      next.delete(agentId ?? "")
                      return next
                    })
                  }
                  selectTab("browser")
                }
              : undefined
          }
          showTerminal={showTerminal}
          onCloseTerminal={() => {
            setTerminalTabOpen(false)
            leaveClosedTab("terminal")
          }}
          onOpenTerminal={
            tabRow && !showTerminal
              ? () => {
                  setTerminalTabOpen(true)
                  selectTab("terminal")
                }
              : undefined
          }
          browserFavicon={browserUse.favicon}
          browserIndicator={
            browserUse.handoff
              ? "The agent needs you in its browser"
              : undefined
          }
          showFiles={showFilesTab}
          onCloseFiles={() => {
            setFilesTabOpen(false)
            if (treeShown) setActiveTab("review")
          }}
          onOpenFiles={
            treeIsPane && !showFilesTab
              ? () => {
                  setFilesTabOpen(true)
                  selectTab("files")
                }
              : undefined
          }
          showHistory={historyAsTab || activeTab === "history"}
          showIssues={showGithubTab}
          onCloseIssues={() => {
            setGithubTabOpen(false)
            if (activeTab === "issues") setActiveTab("review")
          }}
          onOpenIssues={
            githubTabAvailable && !showGithubTab
              ? () => {
                  setGithubTabOpen(true)
                  selectTab("issues")
                }
              : undefined
          }
          showLinear={showLinearTab}
          linearIcon={<LinearMarkIcon />}
          pluginTabs={pluginTabs}
          closedPluginTabs={closedPluginTabs}
          pluginTabIndicators={pluginTabIndicators}
          onClosePluginTab={(id) => {
            setPluginTabClosed(id, true)
            leaveClosedTab(id)
          }}
          onOpenPluginTab={(id) => {
            setPluginTabClosed(id, false)
            selectTab(id)
          }}
          onCloseLinear={() => {
            setLinearTabOpen(false)
            leaveClosedTab("linear")
          }}
          onOpenLinear={
            linearAvailable && !showLinearTab
              ? () => {
                  setLinearTabOpen(true)
                  selectTab("linear")
                }
              : undefined
          }
          showReview={!tabRow}
        />
        {activeTab === "issues" ? (
          <div className="min-h-0 flex-1 overflow-hidden bg-background">
            <GitHubPanel
              viewerContextId={viewerContextId}
              cwd={normalizedCwd}
              active={active}
            />
          </div>
        ) : null}
        {activeTab === "linear" ? (
          <div className="min-h-0 flex-1 overflow-hidden bg-background">
            <LinearPanel viewerContextId={viewerContextId} active={active} />
          </div>
        ) : null}
        {activeTab === "browser" ? (
          <div className="min-h-0 flex-1 overflow-hidden bg-background pb-(--pane-safe-bottom)">
            <BrowserPanel
              active={active}
              agentId={agentId}
              viewerContextId={viewerContextId}
              cwd={normalizedCwd}
              handoff={Boolean(browserUse.handoff)}
            />
          </div>
        ) : null}
        <div
          className={
            activeTab === "review" ? "min-h-0 flex-1 overflow-hidden" : "hidden"
          }
        >
          <FileReviewContent
            viewerContextId={viewerContextId}
            cwd={normalizedCwd}
            active={active && activeTab === "review"}
            diffLineComments={diffLineComments}
            onMaximizeHistory={() => {
              setHistoryAsTab(true)
              setActiveTab("history")
            }}
            onAddDiffLineComment={onAddDiffLineComment}
            onOpenCommitDiff={openCommitDiff}
            onOpenFile={openFile}
            showEmbeddedHistory={!historyAsTab}
          />
        </div>
        <div
          className={
            activeTab === "history"
              ? "min-h-0 flex-1 overflow-hidden"
              : "hidden"
          }
        >
          <GitCommitsSection
            viewerContextId={viewerContextId}
            cwd={normalizedCwd}
            active={active && activeTab === "history"}
            flush
            onOpenCommitDiff={openCommitDiff}
            onRestoreEmbedded={() => {
              setHistoryAsTab(false)
              setActiveTab("review")
            }}
          />
        </div>
        <div
          className={
            activeTab === "commit-diff"
              ? "min-h-0 flex-1 overflow-hidden"
              : "hidden"
          }
        >
          <CommitDiffContent
            viewerContextId={viewerContextId}
            cwd={normalizedCwd}
            active={active && activeTab === "commit-diff"}
            diffLineComments={diffLineComments}
            onAddDiffLineComment={onAddDiffLineComment}
            tab={activeCommitDiffTab}
          />
        </div>
        <div
          className={
            activeTab === "files" ? "min-h-0 flex-1 overflow-hidden" : "hidden"
          }
        >
          {isMobile ? (
            currentFilePath ? (
              <div className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden">
                <FilePathBreadcrumb path={currentFilePath} />
                <div className="min-h-0 min-w-0 flex-1 overflow-hidden">
                  <ProjectFileContent
                    viewerContextId={viewerContextId}
                    cwd={normalizedCwd}
                    active={active && activeTab === "files"}
                    path={currentFilePath}
                  />
                </div>
              </div>
            ) : (
              <ProjectFilesWorkspace
                viewerContextId={viewerContextId}
                cwd={normalizedCwd}
                active={active && activeTab === "files"}
                activeFilePath={currentFilePath}
                onOpenFile={openFile}
                onTreeHistoryChange={onFileTreeHistoryChange}
                previewMode={previewMode}
                revealNonce={fileTreeReveal}
                treeHistory={fileTreeHistory}
              />
            )
          ) : hasOpenFileTabs ? (
            <div className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden">
              {currentFilePath ? (
                <FilePathBreadcrumb
                  path={currentFilePath}
                  fileTreeCollapsed={fileTreeCollapsed}
                  onFileTreeCollapsedChange={
                    fileTreeFits ? onFileTreeCollapsedChange : undefined
                  }
                  onRevealInTree={onRevealFileInTree}
                />
              ) : null}
              <div
                ref={fileRowRef}
                className="flex min-h-0 flex-1 overflow-hidden"
              >
                {currentFilePath ? (
                  <div className="min-h-0 min-w-0 flex-1 overflow-hidden">
                    <ProjectFileContent
                      viewerContextId={viewerContextId}
                      cwd={normalizedCwd}
                      active={active && activeTab === "files"}
                      path={currentFilePath}
                    />
                  </div>
                ) : null}
                {fileTreeCollapsed || !fileTreeFits ? null : (
                  <ProjectFileTreePane
                    viewerContextId={viewerContextId}
                    cwd={normalizedCwd}
                    active={active && activeTab === "files"}
                    activeFilePath={currentFilePath}
                    onOpenFile={openFile}
                    onTreeHistoryChange={onFileTreeHistoryChange}
                    previewMode={previewMode}
                    revealNonce={fileTreeReveal}
                    treeHistory={fileTreeHistory}
                  />
                )}
              </div>
            </div>
          ) : (
            <ProjectFilesWorkspace
              viewerContextId={viewerContextId}
              cwd={normalizedCwd}
              active={active && activeTab === "files"}
              activeFilePath={currentFilePath}
              onOpenFile={openFile}
              onTreeHistoryChange={onFileTreeHistoryChange}
              previewMode={previewMode}
              revealNonce={fileTreeReveal}
              treeHistory={fileTreeHistory}
            />
          )}
        </div>
        {pluginTabs.map((tab) => {
          const Panel = tab.Component
          return (
            <div
              key={tab.id}
              className={
                activeTab === tab.id
                  ? "min-h-0 flex-1 overflow-hidden bg-background"
                  : "hidden"
              }
            >
              <Panel
                active={active && activeTab === tab.id}
                agentId={agentId}
                cwd={normalizedCwd}
                draftModel={draftModel}
                onOpenFile={(path) => openFile(path, { pin: true })}
                viewerContextId={viewerContextId}
              />
            </div>
          )
        })}
        <ProjectOpenFileDialog
          open={localState.openFileDialogOpen}
          onOpenChange={(open) =>
            dispatchLocal({ type: "set-open-file-dialog-open", open })
          }
          paths={fileDialogPaths}
          onOpenFile={(path) => {
            openFile(path, { pin: true })
          }}
        />
      </div>
    </div>
  )
}
