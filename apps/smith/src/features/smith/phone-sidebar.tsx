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
  phoneHomeTab,
  requestedPluginTabIds,
} from "@/features/smith/plugins/registry"
import { GitHubPanel } from "@/features/smith/right-sidebar-github"
import {
  readClosedPluginTabs,
  readOpenedPluginTabs,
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
  addableSidebarTabs,
  TOOL_TABS,
  useSidebarTabSupport,
  type ToolTab,
} from "@/features/smith/right-sidebar-tabs"
import {
  isPluginRightSidebarTab,
  type OpenProjectFileOptions,
  type RightSidebarPluginTabId,
  type RightSidebarTabValue,
  type SidebarDocument,
} from "@/features/smith/right-sidebar-types"
import {
  applyTabRowChange,
  selectedTabRowItem,
  sidebarDocumentId,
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
  RIGHT_SIDEBAR_LINEAR_TAB_STORAGE_KEY,
  RIGHT_SIDEBAR_OPENED_PLUGIN_TABS_STORAGE_KEY,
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
  const activeTab = useSelector(store, (state) => state.activeTab)
  const activeFilePath = useSelector(store, (state) => state.fileActivePath)
  const activeDocumentId = useSelector(store, (state) => state.activeDocumentId)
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
  const [closedPlugins, setClosedPlugins] = React.useState(readClosedPluginTabs)
  const [openedTabs, setOpenedTabs] = React.useState(readOpenedPluginTabs)
  const isPluginClosed = (id: RightSidebarPluginTabId) =>
    requestedPluginTabIds().includes(id)
      ? !openedTabs.includes(id)
      : closedPlugins.includes(id)
  const setPluginClosed = (id: RightSidebarPluginTabId, closed: boolean) => {
    if (requestedPluginTabIds().includes(id)) {
      const others = openedTabs.filter((other) => other !== id)
      const next = closed ? others : [...others, id]
      setOpenedTabs(next)
      safeLocalStorageSetItem(
        RIGHT_SIDEBAR_OPENED_PLUGIN_TABS_STORAGE_KEY,
        JSON.stringify(next)
      )
      return
    }
    const others = closedPlugins.filter((other) => other !== id)
    const next = closed ? [...others, id] : others
    setClosedPlugins(next)
    safeLocalStorageSetItem(
      RIGHT_SIDEBAR_CLOSED_PLUGIN_TABS_STORAGE_KEY,
      JSON.stringify(next)
    )
  }
  const [openFileDialogOpen, setOpenFileDialogOpen] = React.useState(false)
  const [openDocuments, setDocuments] = React.useState<Array<SidebarDocument>>(
    []
  )
  React.useEffect(() => {
    setDocuments([])
  }, [normalizedCwd])
  const documents = openDocuments.filter(({ kind }) =>
    support.documentKinds.has(kind)
  )

  const setActiveTab = (tab: RightSidebarTabValue) =>
    setRightSidebarActiveTab(store, tab)
  const setActiveDocument = (id: string) =>
    setStoreField(store, "activeDocumentId", id)
  const setActiveFile = (path: string) =>
    setStoreField(store, "fileActivePath", path)

  // An event can show a plugin tab that the user closed: it opens again.
  const reopenPlugin = React.useEffectEvent(() => {
    if (isPluginRightSidebarTab(activeTab)) setPluginClosed(activeTab, false)
  })
  const shownPluginClosed =
    isPluginRightSidebarTab(activeTab) && isPluginClosed(activeTab)
  React.useEffect(() => {
    if (shownPluginClosed) reopenPlugin()
  }, [shownPluginClosed])

  const hasPluginTab = (tab: RightSidebarTabValue) =>
    support.plugins.some((plugin) => plugin.id === tab)
  const homeTab = phoneHomeTab()
  const homeAvailable =
    !isPluginRightSidebarTab(homeTab) || hasPluginTab(homeTab)

  // A document that closed, or that another folder had, and a plugin tab
  // that this agent does not have, cannot stay the shown tab. Without a home
  // tab (its plugin is off), the page shows the conversation.
  const activeDocument = documents.find(
    (document) => sidebarDocumentId(document) === activeDocumentId
  )
  const shownTabGone =
    (activeTab === "document" && !activeDocument) ||
    (isPluginRightSidebarTab(activeTab) && !hasPluginTab(activeTab))
  const showOtherTab = React.useEffectEvent(() => {
    setRightSidebarActiveTab(store, homeTab)
    if (!homeAvailable && view === "git") onViewChange("conversation")
  })
  React.useLayoutEffect(() => {
    if (shownTabGone) showOtherTab()
  }, [shownTabGone, view])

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

  const openDocument = (document: SidebarDocument) => {
    const id = sidebarDocumentId(document)
    setDocuments((current) =>
      current.some((other) => sidebarDocumentId(other) === id)
        ? current.map((other) =>
            sidebarDocumentId(other) === id ? document : other
          )
        : [...current, document]
    )
    setActiveDocument(id)
    setActiveTab("document")
  }

  const closeDocuments = (ids: Array<string>) => {
    const closes = (document: SidebarDocument) =>
      ids.includes(sidebarDocumentId(document))
    const rest = documents.filter((document) => !closes(document))
    setDocuments(rest)
    if (!ids.includes(activeDocumentId)) return
    const next = rest[Math.max(0, documents.findIndex(closes) - 1)] ?? rest[0]
    setActiveDocument(next ? sidebarDocumentId(next) : "")
    if (!next) setActiveTab(homeTab)
  }

  // A tab of the sidebar is selected only while the page shows the sidebar,
  // and a tap on it also shows the sidebar.
  const selected = selectedTabRowItem({
    view,
    sidebarTab: activeTab,
    activeFilePath,
    activeDocumentId: activeDocument ? activeDocumentId : "",
  })
  const selectTab = (item: TabRowItem) => {
    applyTabRowChange(tabRowItemChange(item), {
      setView: onViewChange,
      setSidebarTab: setActiveTab,
      setActiveFile,
      setActiveDocument,
    })
  }
  const openPluginTab = (id: RightSidebarPluginTabId) => {
    setPluginClosed(id, false)
    selectTab(id)
  }
  // After its tab closes, the page shows the first tab. The closed tab is
  // also no longer the tab of the sidebar: that tab counts as open.
  const leaveClosedTab = (item: TabRowItem) => {
    if (activeTab === item) setActiveTab(homeTab)
    if (selected === item) selectTab("conversation")
  }

  // Each tool shows after the user adds it, or while it is the shown tab,
  // for example from a shortcut. The Browser also comes when the agent needs
  // the user in it.
  const treeShown = activeTab === "files" && !activeFilePath
  const open: Record<ToolTab, boolean> = {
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
        setActiveTab(homeTab)
    } else leaveClosedTab(tool)
  }

  // The page draws the fixed tabs itself.
  const plugins = support.plugins.filter(
    (tab) => tab.fixedOnPhone || !isPluginClosed(tab.id)
  )
  const rowPlugins = plugins.filter((tab) => !tab.fixedOnPhone)
  const toolTab = (tool: ToolTab): PhoneToolTab => ({
    item: tool,
    ...TOOL_TABS[tool],
    ...(tool === "browser"
      ? {
          icon: <BrowserTabIcon favicon={support.browser.favicon} />,
          indicator: support.browser.handoff
            ? { label: "The agent needs you in its browser" }
            : undefined,
        }
      : {}),
    onClose: () => closeTool(tool),
  })
  const pluginTab = (tab: (typeof plugins)[number]): PhoneToolTab => ({
    item: tab.id,
    icon: tab.icon,
    label: tab.title,
    extra: tab.Extra ? (
      <tab.Extra cwd={normalizedCwd} viewerContextId={viewerContextId} />
    ) : undefined,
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
      ...rowPlugins.map((tab) => tab.id),
    ]),
  ]
  const toolTabs = order.flatMap((item) => {
    if (isPluginRightSidebarTab(item)) {
      const tab = rowPlugins.find((plugin) => plugin.id === item)
      return tab ? [pluginTab(tab)] : []
    }
    return open[item as ToolTab] ? [toolTab(item as ToolTab)] : []
  })
  const addableTabs = addableSidebarTabs(support, (item) =>
    isPluginRightSidebarTab(item)
      ? plugins.some((tab) => tab.id === item)
      : open[item as ToolTab]
  )
  const viewProps = {
    cwd: normalizedCwd,
    diffLineComments,
    onAddDiffLineComment,
    viewerContextId,
  }
  const DocumentView =
    activeDocument && support.documentKinds.get(activeDocument.kind)?.Component
  const paneClassName = (tab: RightSidebarTabValue) =>
    activeTab === tab ? "min-h-0 flex-1 overflow-hidden" : "hidden"

  return (
    <div className="h-full min-h-[520px] w-full min-w-0">
      <div className="flex h-full min-h-[520px] min-w-0 flex-col overflow-hidden bg-card/50">
        <PhoneSidebarTabStrip
          addableTabs={addableTabs}
          documentIcon={(document) =>
            support.documentKinds.get(document.kind)?.icon(document)
          }
          documents={documents}
          cwd={normalizedCwd}
          filePreviewPath={filePreviewPath}
          fileTabs={fileTabs}
          onAdd={(item) => {
            if (isPluginRightSidebarTab(item)) openPluginTab(item)
            else {
              setToolOpen[item as ToolTab]?.(true)
              selectTab(item)
            }
          }}
          onCloseAllDocuments={() =>
            closeDocuments(documents.map(sidebarDocumentId))
          }
          onCloseAllFiles={onCloseAllFiles}
          onCloseDocument={(id) => closeDocuments([id])}
          onCloseDocumentsToRight={(id) => {
            const ids = documents.map(sidebarDocumentId)
            closeDocuments(ids.slice(ids.indexOf(id) + 1))
          }}
          onCloseFile={onCloseFile}
          onCloseFilesToRight={onCloseFilesToRight}
          onCloseOtherDocuments={(id) => {
            setDocuments(
              documents.filter((document) => sidebarDocumentId(document) === id)
            )
            setActiveDocument(id)
            setActiveTab("document")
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
        {activeDocument && DocumentView ? (
          <div className={paneClassName("document")}>
            <DocumentView
              {...viewProps}
              active={active && activeTab === "document"}
              document={activeDocument}
            />
          </div>
        ) : null}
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
                {...viewProps}
                active={active && activeTab === tab.id}
                agentId={agentId}
                draftModel={draftModel}
                onOpenDocument={openDocument}
                onOpenFile={(path, options = { pin: true }) =>
                  openFile(path, options)
                }
                onOpenTab={openPluginTab}
                openedTabs={openedTabs}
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
