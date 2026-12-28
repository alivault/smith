/**
 * The sidebar of the phone (compact) layout: one shown tab, without panes.
 * It draws its tabs into the one tab row of the page. The desktop layout has
 * panes (right-sidebar.tsx) and its own state.
 */
import * as React from "react"
import { useQuery } from "@tanstack/react-query"

import type { ComposerDiffLineComment } from "@/features/smith/app-shell-composer-state"
import { sameStringArray } from "@/features/smith/app-shell-common"
import { BrowserTabIcon } from "@/features/smith/pane-tab"
import {
  selectRightSidebarVisibleFileTabs,
  setRightSidebarActiveTab,
  setRightSidebarFileTreeHistory,
  type PhoneSidebarState,
} from "@/features/smith/phone-sidebar-state"
import {
  PhoneSidebarTabStrip,
  type PhoneToolTab,
} from "@/features/smith/phone-sidebar-tab-strip"
import {
  CommitDiffContent,
  createGitCommitDiffTab,
} from "@/features/smith/right-sidebar-commit-diff"
import { GitCommitsSection } from "@/features/smith/right-sidebar-git-commits"
import { FileReviewContent } from "@/features/smith/right-sidebar-git-review"
import { GitPanelErrorToasts } from "@/features/smith/right-sidebar-git-toolbar"
import { GitHubPanel } from "@/features/smith/right-sidebar-github"
import {
  readClosedPluginTabs,
  readToolTabOrder,
} from "@/features/smith/right-sidebar-layout-storage"
import { LinearPanel } from "@/features/smith/right-sidebar-linear"
import {
  FilePathBreadcrumb,
  ProjectFileContent,
  ProjectFilesWorkspace,
  ProjectOpenFileDialog,
  projectFileTreeQueryOptions,
} from "@/features/smith/right-sidebar-project-files"
import { normalizeCwd } from "@/features/smith/right-sidebar-shared"
import {
  ADDABLE_TOOL_TABS,
  TOOL_TABS,
  useSidebarTabSupport,
  type ToolTab,
} from "@/features/smith/right-sidebar-tabs"
import {
  isPluginRightSidebarTab,
  type GitCommitDiffTab,
  type GitCommitDiffTabRequest,
  type OpenProjectFileOptions,
  type RightSidebarPluginTabId,
  type RightSidebarTabValue,
} from "@/features/smith/right-sidebar-types"
import {
  applyTabRowChange,
  mobileSidebarTab,
  selectedTabRowItem,
  tabRowItemChange,
  type MobileView,
  type SidebarTabItem,
  type TabRowItem,
} from "@/features/smith/tab-row"
import {
  setStoreField,
  useSelector,
  type SmithStore,
} from "@/features/smith/tanstack-store-utils"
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
import { useMachineId } from "@/lib/smith/machine-context"

/** An open tab or another choice that the phone layout keeps for the window. */
function useStoredFlag(key: string) {
  const [on, setOnState] = React.useState(
    () => safeLocalStorageGetItem(key) === "1"
  )
  const setOn = (next: boolean) => {
    setOnState(next)
    safeLocalStorageSetItem(key, next ? "1" : "0")
  }
  return [on, setOn] as const
}

export type PhoneSidebarProps = {
  active: boolean
  agentId?: string
  cwd?: string
  diffLineComments: Array<ComposerDiffLineComment>
  /** The model of the draft, as `provider/id`, for the system prompt preview. */
  draftModel?: string
  onAddDiffLineComment: (
    comment: Omit<ComposerDiffLineComment, "cwd" | "id">
  ) => void
  onCloseAllFiles: () => void
  onCloseFile: (path: string) => void
  onCloseFilesToRight: (path: string) => void
  onCloseOtherFiles: (path: string) => void
  onOpenFile: (path: string, options?: OpenProjectFileOptions) => void
  onViewChange: (view: MobileView) => void
  /** The element of the page's tab row for the tabs of the sidebar. */
  rowSlot: HTMLElement | null
  store: SmithStore<PhoneSidebarState>
  /** The view that the page shows; the sidebar is the "git" view. */
  view: string
  viewerContextId: string
}

export function PhoneSidebar({
  active,
  agentId,
  cwd,
  diffLineComments,
  draftModel,
  onAddDiffLineComment,
  onCloseAllFiles,
  onCloseFile,
  onCloseFilesToRight,
  onCloseOtherFiles,
  onOpenFile,
  onViewChange,
  rowSlot,
  store,
  view,
  viewerContextId,
}: PhoneSidebarProps) {
  const machineId = useMachineId()
  const normalizedCwd = normalizeCwd(cwd)
  // The browser is a view of the page here, not a tab of the sidebar.
  const activeTab = useSelector(store, (state) =>
    mobileSidebarTab(state.activeTab)
  )
  const activeFilePath = useSelector(store, (state) => state.fileActivePath)
  const activeCommitDiffKey = useSelector(
    store,
    (state) => state.activeCommitDiffKey
  )
  const filePreviewPath = useSelector(store, (state) => state.filePreviewPath)
  const fileTabs = useSelector(store, selectRightSidebarVisibleFileTabs, {
    compare: sameStringArray,
  })
  const fileTreeHistory = useSelector(store, (state) => state.fileTreeHistory)
  const support = useSidebarTabSupport({
    active,
    agentId,
    cwd: normalizedCwd,
    viewerContextId,
  })
  const [filesTabOpen, setFilesTabOpen] = useStoredFlag(
    RIGHT_SIDEBAR_FILES_TAB_STORAGE_KEY
  )
  const [githubTabOpen, setGithubTabOpen] = useStoredFlag(
    RIGHT_SIDEBAR_GITHUB_TAB_STORAGE_KEY
  )
  const [linearTabOpen, setLinearTabOpen] = useStoredFlag(
    RIGHT_SIDEBAR_LINEAR_TAB_STORAGE_KEY
  )
  const [terminalTabOpen, setTerminalTabOpen] = useStoredFlag(
    MOBILE_TERMINAL_TAB_STORAGE_KEY
  )
  const [browserTabOpen, setBrowserTabOpen] = useStoredFlag(
    MOBILE_BROWSER_TAB_STORAGE_KEY
  )
  const [historyAsTab, setHistoryAsTab] = useStoredFlag(
    RIGHT_SIDEBAR_HISTORY_TAB_STORAGE_KEY
  )
  const [closedPlugins, setClosedPlugins] = React.useState(readClosedPluginTabs)
  const setPluginClosed = (id: RightSidebarPluginTabId, closed: boolean) => {
    const others = closedPlugins.filter((other) => other !== id)
    const next = closed ? [...others, id] : others
    setClosedPlugins(next)
    safeLocalStorageSetItem(
      RIGHT_SIDEBAR_CLOSED_PLUGIN_TABS_STORAGE_KEY,
      JSON.stringify(next)
    )
  }
  const [openFileDialogOpen, setOpenFileDialogOpen] = React.useState(false)
  const [commitDiffTabs, setCommitDiffTabs] = React.useState<
    Array<GitCommitDiffTab>
  >([])
  React.useEffect(() => {
    setCommitDiffTabs([])
  }, [normalizedCwd])

  const setActiveTab = (tab: RightSidebarTabValue) =>
    setRightSidebarActiveTab(store, tab)
  const setActiveCommitDiff = (key: string) =>
    setStoreField(store, "activeCommitDiffKey", key)
  const setActiveFile = (path: string) =>
    setStoreField(store, "fileActivePath", path)

  // An event can show a plugin tab that the user closed: it opens again.
  const reopenPlugin = React.useEffectEvent(() => {
    if (isPluginRightSidebarTab(activeTab)) setPluginClosed(activeTab, false)
  })
  const shownPluginClosed =
    isPluginRightSidebarTab(activeTab) && closedPlugins.includes(activeTab)
  React.useEffect(() => {
    if (shownPluginClosed) reopenPlugin()
  }, [shownPluginClosed])

  // A commit diff that closed, or that another folder had, and a plugin tab
  // that this agent does not have, cannot stay the shown tab.
  const activeCommitDiffTab = commitDiffTabs.find(
    (tab) => tab.key === activeCommitDiffKey
  )
  const shownTabGone =
    (activeTab === "commit-diff" && !activeCommitDiffTab) ||
    (isPluginRightSidebarTab(activeTab) &&
      !support.plugins.some((tab) => tab.id === activeTab))
  React.useLayoutEffect(() => {
    if (shownTabGone) setRightSidebarActiveTab(store, "review")
  }, [shownTabGone, store])

  const fileDialogTreeQuery = useQuery({
    ...projectFileTreeQueryOptions({
      machineId,
      viewerContextId,
      cwd: normalizedCwd,
    }),
    enabled: Boolean(
      ((active && fileTabs.length > 0) || openFileDialogOpen) &&
      viewerContextId &&
      normalizedCwd
    ),
    select: (data) => data.paths,
    notifyOnChangeProps: ["data"],
  })

  const openFile = (path: string, options?: OpenProjectFileOptions) => {
    if (!path) return
    setActiveTab("files")
    onOpenFile(path, options)
    setActiveFile(path)
  }

  const openCommitDiff = (request: GitCommitDiffTabRequest) => {
    if (!request.commit) return
    const tab = createGitCommitDiffTab(request)
    setCommitDiffTabs((tabs) =>
      tabs.some((existing) => existing.key === tab.key)
        ? tabs.map((existing) => (existing.key === tab.key ? tab : existing))
        : [...tabs, tab]
    )
    setActiveCommitDiff(tab.key)
    setActiveTab("commit-diff")
  }

  const closeCommitDiffs = (keys: Array<string>) => {
    const nextTabs = commitDiffTabs.filter((tab) => !keys.includes(tab.key))
    setCommitDiffTabs(nextTabs)
    if (!keys.includes(activeCommitDiffKey)) return
    const firstClosed = commitDiffTabs.findIndex((tab) =>
      keys.includes(tab.key)
    )
    const next = nextTabs[Math.max(0, firstClosed - 1)] ?? nextTabs[0]
    setActiveCommitDiff(next?.key ?? "")
    if (!next) setActiveTab("review")
  }

  // A tab of the sidebar is selected only while the page shows the sidebar,
  // and a tap on it also shows the sidebar.
  const selected = selectedTabRowItem({
    view,
    sidebarTab: activeTab,
    activeFilePath,
    activeCommitDiffKey: activeCommitDiffTab?.key || "",
  })
  const selectTab = (item: TabRowItem) => {
    applyTabRowChange(tabRowItemChange(item), {
      setView: onViewChange,
      setSidebarTab: setActiveTab,
      setActiveFile,
      setActiveCommitDiff,
    })
  }
  // After its tab closes, the page shows the first tab.
  const leaveClosedTab = (item: TabRowItem) => {
    if (selected === item) selectTab("conversation")
  }

  // Each tool shows after the user adds it, or while it is the shown tab,
  // for example from a shortcut. The Browser also comes when the agent needs
  // the user in it.
  const treeShown = activeTab === "files" && !activeFilePath
  const open: Record<ToolTab, boolean> = {
    review: false,
    history: historyAsTab || activeTab === "history",
    issues: activeTab === "issues" || (support.tools.issues && githubTabOpen),
    linear: activeTab === "linear" || (support.tools.linear && linearTabOpen),
    browser:
      support.tools.browser &&
      (selected === "browser" ||
        Boolean(support.browser.handoff) ||
        browserTabOpen),
    terminal: terminalTabOpen || selected === "terminal",
    files: filesTabOpen || treeShown,
  }
  const setToolOpen: Partial<Record<ToolTab, (open: boolean) => void>> = {
    issues: setGithubTabOpen,
    linear: setLinearTabOpen,
    browser: setBrowserTabOpen,
    terminal: setTerminalTabOpen,
    files: setFilesTabOpen,
  }
  const closeTool = (tool: ToolTab) => {
    setToolOpen[tool]?.(false)
    if (tool === "issues" || tool === "files") {
      if (tool === "files" ? treeShown : activeTab === tool)
        setActiveTab("review")
    } else leaveClosedTab(tool)
  }

  const plugins = support.plugins.filter(
    (tab) => !closedPlugins.includes(tab.id)
  )
  const toolTab = (tool: ToolTab): PhoneToolTab => ({
    item: tool,
    ...TOOL_TABS[tool],
    ...(tool === "browser"
      ? {
          icon: <BrowserTabIcon favicon={support.browser.favicon} />,
          indicator: support.browser.handoff
            ? "The agent needs you in its browser"
            : undefined,
        }
      : {}),
    onClose: tool === "history" ? undefined : () => closeTool(tool),
  })
  const pluginTab = (tab: (typeof plugins)[number]): PhoneToolTab => ({
    item: tab.id,
    icon: tab.icon,
    label: tab.title,
    indicator: support.pluginIndicators.get(tab.id),
    onClose: () => {
      setPluginClosed(tab.id, true)
      leaveClosedTab(tab.id)
    },
  })
  // Browser and Terminal are views of the page here, so they come first,
  // after the row's fixed tabs.
  const order: ReadonlyArray<SidebarTabItem> = [
    ...new Set<SidebarTabItem>([
      "browser",
      "terminal",
      ...readToolTabOrder(),
      ...plugins.map((tab) => tab.id),
    ]),
  ]
  const toolTabs = order.flatMap((item) => {
    if (isPluginRightSidebarTab(item)) {
      const tab = plugins.find((plugin) => plugin.id === item)
      return tab ? [pluginTab(tab)] : []
    }
    return open[item as ToolTab] ? [toolTab(item as ToolTab)] : []
  })
  const addableTabs = [
    ...ADDABLE_TOOL_TABS.filter(
      (tool) => !open[tool] && (tool === "terminal" || support.tools[tool])
    ).map((tool) => ({ item: tool, ...TOOL_TABS[tool] })),
    ...support.plugins
      .filter((tab) => closedPlugins.includes(tab.id))
      .map((tab) => ({ item: tab.id, icon: tab.icon, label: tab.title })),
  ]
  const paneClassName = (tab: RightSidebarTabValue) =>
    activeTab === tab ? "min-h-0 flex-1 overflow-hidden" : "hidden"

  return (
    <div className="h-full min-h-[520px] w-full min-w-0">
      <GitPanelErrorToasts
        viewerContextId={viewerContextId}
        cwd={normalizedCwd}
        active={active}
      />
      <div className="flex h-full min-h-[520px] min-w-0 flex-col overflow-hidden bg-card/50">
        <PhoneSidebarTabStrip
          addableTabs={addableTabs}
          commitDiffTabs={commitDiffTabs}
          cwd={normalizedCwd}
          filePreviewPath={filePreviewPath}
          fileTabs={fileTabs}
          onAdd={(item) => {
            if (isPluginRightSidebarTab(item)) setPluginClosed(item, false)
            else setToolOpen[item as ToolTab]?.(true)
            selectTab(item)
          }}
          onCloseAllCommitDiffs={() =>
            closeCommitDiffs(commitDiffTabs.map((tab) => tab.key))
          }
          onCloseAllFiles={onCloseAllFiles}
          onCloseCommitDiff={(key) => closeCommitDiffs([key])}
          onCloseCommitDiffsToRight={(key) => {
            const index = commitDiffTabs.findIndex((tab) => tab.key === key)
            closeCommitDiffs(
              commitDiffTabs.slice(index + 1).map((tab) => tab.key)
            )
          }}
          onCloseFile={onCloseFile}
          onCloseFilesToRight={onCloseFilesToRight}
          onCloseOtherCommitDiffs={(key) => {
            setCommitDiffTabs((tabs) => tabs.filter((tab) => tab.key === key))
            setActiveCommitDiff(key)
            setActiveTab("commit-diff")
          }}
          onCloseOtherFiles={onCloseOtherFiles}
          onOpenFileDialog={() => setOpenFileDialogOpen(true)}
          onPinFile={(path) => openFile(path, { pin: true })}
          onSelect={selectTab}
          rowSlot={rowSlot}
          selected={selected}
          toolTabs={toolTabs}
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
        <div className={paneClassName("review")}>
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
        <div className={paneClassName("history")}>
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
        <div className={paneClassName("commit-diff")}>
          <CommitDiffContent
            viewerContextId={viewerContextId}
            cwd={normalizedCwd}
            active={active && activeTab === "commit-diff"}
            diffLineComments={diffLineComments}
            onAddDiffLineComment={onAddDiffLineComment}
            tab={activeCommitDiffTab}
          />
        </div>
        <div className={paneClassName("files")}>
          {activeFilePath ? (
            <div className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden">
              <FilePathBreadcrumb path={activeFilePath} />
              <div className="min-h-0 min-w-0 flex-1 overflow-hidden">
                <ProjectFileContent
                  viewerContextId={viewerContextId}
                  cwd={normalizedCwd}
                  active={active && activeTab === "files"}
                  path={activeFilePath}
                />
              </div>
            </div>
          ) : (
            <ProjectFilesWorkspace
              viewerContextId={viewerContextId}
              cwd={normalizedCwd}
              active={active && activeTab === "files"}
              activeFilePath=""
              onOpenFile={openFile}
              onTreeHistoryChange={(history) =>
                setRightSidebarFileTreeHistory(store, history)
              }
              treeHistory={fileTreeHistory}
            />
          )}
        </div>
        {plugins.map((tab) => {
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
          open={openFileDialogOpen}
          onOpenChange={setOpenFileDialogOpen}
          paths={fileDialogTreeQuery.data ?? []}
          onOpenFile={(path) => openFile(path, { pin: true })}
        />
      </div>
    </div>
  )
}
