/**
 * What the tools of the desktop panes draw: the tab strips and the bodies of
 * the tabs. `PaneArea` (pane-area.tsx) places them, and loads this code when
 * a tool first shows.
 *
 * The bodies of the tabs are one flat list over the pane area. Each body is
 * placed by the rectangle of its pane, so a tab that moves to another pane
 * keeps its DOM node: a page in an iframe does not load again, and a
 * terminal, an editor and a list keep their screen and scroll position. The
 * list only grows at its end, because a keyed node that changes its place
 * among its siblings would be put into the page again.
 */
import * as React from "react"
import { DragOverlay } from "@dnd-kit/core"
import { useQuery } from "@tanstack/react-query"

import { Spinner } from "@/components/ui/spinner"
import { BrowserPanel } from "@/features/smith/agent/browser-panel"
import { sameStringArray } from "@/features/smith/app-shell-common"
import { usePreviewAddress } from "@/features/smith/agent/browser-preview"
import { useLatestRef } from "@/features/smith/app-shell-common"
import type { ComposerDiffLineComment } from "@/features/smith/app-shell-composer-state"
import { ProjectFileIconSprite } from "@/features/smith/right-sidebar-file-icons"
import { GitHubPanel } from "@/features/smith/right-sidebar-github"
import {
  activeFileOf,
  arriveTab,
  canSplitWithTab,
  closeTabs,
  focusedPane,
  moveTab,
  nextPane,
  openDocumentTab,
  openTab,
  openTabWithRoom,
  paneOfItem,
  PANE_STRIP_HEIGHT,
  pinTab,
  pixelsOf,
  selectTab,
  setPaneTree,
  splitWithTab,
  type LayoutPane,
  type SidebarLayout,
  type Size,
} from "@/features/smith/right-sidebar-layout"
import {
  changeLayout,
  revealFileInTree,
  type DesktopSidebarStore,
} from "@/features/smith/right-sidebar-layout-state"
import {
  placeOf,
  usePaneFocus,
  type PaneDrop,
  type PlacedPane,
} from "@/features/smith/pane-area"
import {
  rightSidebarDocumentKinds,
  requestedPluginTabIds,
  rightSidebarPluginTabs,
} from "@/features/smith/plugins/registry"
import { LinearPanel } from "@/features/smith/right-sidebar-linear"
import {
  PaneTabStrip,
  SidebarTab,
  type PaneActions,
} from "@/features/smith/right-sidebar-pane-strip"
import {
  FilePathBreadcrumb,
  ProjectFileContent,
  ProjectFilesWorkspace,
  ProjectFileTreePane,
  ProjectOpenFileDialog,
  projectFileTreeQueryOptions,
  useProjectFileTreePaneWidth,
} from "@/features/smith/right-sidebar-project-files"
import { normalizeCwd } from "@/features/smith/right-sidebar-shared"
import {
  addableSidebarTabs,
  type SidebarTabSupport,
  type ToolTab,
} from "@/features/smith/right-sidebar-tabs"
import {
  isPluginRightSidebarTab,
  type OpenProjectFileOptions,
} from "@/features/smith/right-sidebar-types"
import {
  documentIdOfTabRowItem,
  filePathOfTabRowItem,
  sidebarDocumentId,
  type SidebarTabItem,
  type TabRowItem,
} from "@/features/smith/tab-row"
import {
  setStoreField,
  useSelector,
  type SmithStore,
} from "@/features/smith/tanstack-store-utils"
import type { AgentState } from "@/lib/smith"
import { useMachineId } from "@/lib/smith/machine-context"
import { cn } from "@/lib/utils"
export { preloadProjectFileEditor } from "@/features/smith/right-sidebar-project-files"

const TerminalPanel = React.lazy(async () => {
  const module = await import("@/features/smith/terminal-panel")
  return { default: module.TerminalPanel }
})

// The narrowest file view next to the narrowest tree (220 px).
const FILE_WITH_TREE_MIN_WIDTH = 280 + 220
/** The height of the path bar of a file, above the file and the tree. */
const FILE_PATH_BAR_HEIGHT = 40

/** Views that load their data again each time they show, so they unmount. */
const UNMOUNTED_WHEN_HIDDEN = new Set<SidebarTabItem>([
  "browser",
  "issues",
  "linear",
])

export type DesktopSidebarProps = {
  agentId?: string
  agentStore: SmithStore<AgentState>
  cwd?: string
  diffLineComments: Array<ComposerDiffLineComment>
  draftModel?: string
  newAgentButton: React.ReactNode
  /**
   * The rest of the page shows the agent of the layout. Not while another
   * agent loads: then the page still has the state of the agent before.
   */
  settled: boolean
  store: DesktopSidebarStore
  /** The agent of the terminals; a draft has one too. */
  terminalAgentId?: string
  viewerContextId: string
  onAddDiffLineComment: (
    comment: Omit<ComposerDiffLineComment, "cwd" | "id">
  ) => void
  /** A change of the layout that is not a change of the user. */
  onChangeQuietly: (change: () => void) => void
  /** Close tabs. False: the user keeps files with unsaved changes. */
  onCloseTabs: (items: Array<TabRowItem>) => boolean
  onHideTerminal: () => void
  onOpenFile: (path: string, options?: OpenProjectFileOptions) => void
}

/** The tabs of the tools whose bodies are in the page, the oldest first. */
function useMountedTabs(
  panes: ReadonlyArray<PlacedPane>,
  agentId: string | undefined
) {
  const [mounted, setMounted] = React.useState<{
    agentId: string | undefined
    items: Array<SidebarTabItem>
  }>({ agentId, items: [] })
  const shown = new Set<TabRowItem>(panes.map(({ pane }) => pane.shown))
  const open = new Set(panes.flatMap(({ pane }) => pane.tabs))
  // A tab mounts when it is first on the screen. A hidden tab stays, without
  // work, until it closes. The terminals of another agent wait until they
  // show.
  const items = [
    ...mounted.items.filter(
      (item) =>
        shown.has(item) ||
        (open.has(item) &&
          !UNMOUNTED_WHEN_HIDDEN.has(item) &&
          (item !== "terminal" || mounted.agentId === agentId))
    ),
    ...panes.flatMap(({ onScreen, pane: { shown: item } }) =>
      onScreen && item !== "conversation" && !mounted.items.includes(item)
        ? [item]
        : []
    ),
  ]
  const same =
    mounted.agentId === agentId &&
    items.length === mounted.items.length &&
    items.every((item, index) => item === mounted.items[index])
  if (!same) setMounted({ agentId, items })
  return same ? mounted.items : items
}

export function RightSidebar({
  agentId,
  agentStore,
  area,
  cwd,
  diffLineComments,
  draftModel,
  drag,
  newAgentButton,
  onAddDiffLineComment,
  onChangeQuietly,
  onCloseTabs,
  onHideTerminal,
  onOpenFile,
  panes,
  settled,
  store,
  support,
  terminalAgentId,
  viewerContextId,
  visible,
}: DesktopSidebarProps & {
  area: Size
  /** The tab that the pointer drags, its pane, and where it lands. */
  drag: { item: TabRowItem; pane?: LayoutPane; drop: PaneDrop | null } | null
  panes: ReadonlyArray<PlacedPane>
  support: SidebarTabSupport
  /** The layout with only the tabs that can show now. */
  visible: SidebarLayout
}) {
  const machineId = useMachineId()
  const normalizedCwd = normalizeCwd(cwd)
  const layout = useSelector(store, (state) => state.layout)
  const change = (next: (layout: SidebarLayout) => SidebarLayout) =>
    changeLayout(store, next)

  // The Browser tab comes by itself when the agent uses its browser or the
  // project has a preview, and always when the agent needs the user in it.
  const previewAddress = usePreviewAddress(machineId, normalizedCwd)
  const browserArrives =
    settled &&
    support.tools.browser &&
    !paneOfItem(layout, "browser") &&
    (Boolean(support.browser.handoff) ||
      (layout.browser !== "closed" &&
        (support.browser.used || Boolean(previewAddress))))
  const showArrivedBrowser = React.useEffectEvent(() =>
    onChangeQuietly(() => change((current) => arriveTab(current, "browser")))
  )
  React.useEffect(() => {
    if (browserArrives) showArrivedBrowser()
  }, [browserArrives])

  const mountedTabs = useMountedTabs(panes, terminalAgentId)
  const focusedId = focusedPane(visible).id
  // The files of the layout are in the folder of its agent. While another
  // agent loads, `cwd` is still the folder of the agent before.
  const filesReady = !layout.cwd || layout.cwd === normalizedCwd

  // The Open File dialog, for the pane that asked for it.
  const [fileDialog, setFileDialog] = React.useState({
    open: false,
    paneId: undefined as string | undefined,
  })
  const hasFiles = activeFileOf(visible) !== ""
  const fileDialogPaths = useQuery({
    ...projectFileTreeQueryOptions({
      machineId,
      viewerContextId,
      cwd: normalizedCwd,
    }),
    enabled: Boolean(
      (hasFiles || fileDialog.open) && viewerContextId && normalizedCwd
    ),
    select: (data) => data.paths,
    notifyOnChangeProps: ["data"],
  }).data

  const select = (item: TabRowItem) => {
    change((current) => selectTab(current, item))
    if (item === "terminal")
      setStoreField(store, "terminalFocusRequested", true)
  }

  const addableTabs = addableSidebarTabs(support, (item) =>
    Boolean(paneOfItem(visible, item))
  )
  const tabContext = {
    agentStore,
    cwd: normalizedCwd,
    documents: layout.documents,
    support,
    viewerContextId,
  }
  const revealFile = (path: string, paneId: string) => {
    const rect = panes.find((entry) => entry.pane.id === paneId)?.rect
    revealFileInTree(
      store,
      path,
      rect !== undefined &&
        pixelsOf(rect, area).width >= FILE_WITH_TREE_MIN_WIDTH
    )
  }
  const paneActions = (pane: LayoutPane): PaneActions => ({
    canSplit: (item, side) =>
      canSplitWithTab(visible, item, pane.id, side, area),
    onAdd: (item) => {
      change((current) =>
        openTabWithRoom(current, item, area.width, { paneId: pane.id })
      )
      select(item)
    },
    onClose: (items, keep) => {
      if (onCloseTabs(items) && keep) select(keep)
    },
    onMoveToNextPane: nextPane(visible, pane.id)
      ? (item) => {
          const next = nextPane(visible, pane.id)
          if (next) change((current) => moveTab(current, item, next.id, area))
        }
      : undefined,
    onOpenFileDialog: () => setFileDialog({ open: true, paneId: pane.id }),
    onPin: (item) => change((current) => pinTab(current, item)),
    onReveal: (path) => revealFile(path, pane.id),
    onSelect: select,
    onSplit: (item, side) =>
      change((current) => splitWithTab(current, item, pane.id, side, area)),
  })
  const focusOnUse = usePaneFocus(store)
  const bodyActionsRef = useLatestRef<TabBodyActions>({
    onAddDiffLineComment,
    onHideTerminal,
    onOpenFile,
    onRevealFile: revealFile,
  })
  // In the order of their IDs, so a pane never moves among its siblings.
  const stablePanes = panes.toSorted((left, right) =>
    left.pane.id.localeCompare(right.pane.id, undefined, { numeric: true })
  )

  return (
    <>
      <ProjectFileIconSprite />
      {stablePanes.map(({ hasStrip, onScreen, pane, rect, row }) =>
        hasStrip ? (
          <PaneTabStrip
            key={pane.id}
            actions={paneActions(pane)}
            addableTabs={addableTabs}
            className={cn(
              "pointer-events-auto absolute",
              !onScreen && "invisible"
            )}
            context={tabContext}
            data-focused={panes.length > 1 && pane.id === focusedId}
            drop={
              drag?.drop?.type === "strip" &&
              drag.drop.paneId === pane.id &&
              pane.id !== drag.pane?.id
                ? drag.drop
                : undefined
            }
            newAgentButton={newAgentButton}
            pane={pane}
            row={row}
            style={placeOf(rect, 0, PANE_STRIP_HEIGHT)}
            {...focusOnUse(pane.id)}
          />
        ) : null
      )}
      <DragOverlay dropAnimation={null} className="cursor-grabbing">
        {drag ? (
          <div className="w-fit rounded-md bg-background shadow-md ring-1 ring-border/70">
            <SidebarTab
              active
              context={tabContext}
              item={drag.item}
              onSelect={() => {}}
              preview={drag.pane?.preview === drag.item}
            />
          </div>
        ) : null}
      </DragOverlay>

      {mountedTabs.map((item) => {
        const entry = panes.find(({ pane }) => pane.tabs.includes(item))
        if (!entry) return null
        const { onScreen, pane, rect } = entry
        const shown = pane.shown === item
        return (
          <div
            key={item}
            data-pane-body={pane.id}
            data-tab-body={item}
            className={
              shown
                ? cn(
                    "pointer-events-auto absolute min-h-0 overflow-hidden bg-background",
                    !onScreen && "invisible"
                  )
                : "hidden"
            }
            style={shown ? placeOf(rect, PANE_STRIP_HEIGHT) : undefined}
            {...focusOnUse(pane.id)}
          >
            <TabBody
              actionsRef={bodyActionsRef}
              active={onScreen && shown}
              agentId={agentId}
              browserHandoff={
                item === "browser" && Boolean(support.browser.handoff)
              }
              cwd={cwd}
              diffLineComments={diffLineComments}
              draftModel={draftModel}
              filesReady={filesReady}
              item={item}
              paneId={pane.id}
              store={store}
              terminalAgentId={terminalAgentId}
              treeShown={pane.tree === true}
              viewerContextId={viewerContextId}
            />
          </div>
        )
      })}

      {stablePanes.map(({ onScreen, pane, rect }) =>
        pane.tree && pane.tabs.some(filePathOfTabRowItem) ? (
          <div
            key={pane.id}
            data-pane-body={pane.id}
            className={
              filePathOfTabRowItem(pane.shown)
                ? cn("pointer-events-none absolute", !onScreen && "invisible")
                : "hidden"
            }
            style={placeOf(rect, PANE_STRIP_HEIGHT + FILE_PATH_BAR_HEIGHT)}
            {...focusOnUse(pane.id)}
          >
            <PaneFileTree
              actionsRef={bodyActionsRef}
              active={onScreen && filePathOfTabRowItem(pane.shown) !== ""}
              activeFilePath={
                filesReady ? filePathOfTabRowItem(pane.shown) : ""
              }
              cwd={normalizedCwd}
              paneId={pane.id}
              store={store}
              viewerContextId={viewerContextId}
            />
          </div>
        ) : null
      )}

      <ProjectOpenFileDialog
        open={fileDialog.open}
        onOpenChange={(open) =>
          setFileDialog((current) => ({ ...current, open }))
        }
        paths={fileDialogPaths ?? []}
        onOpenFile={(path) =>
          onOpenFile(path, { pin: true, paneId: fileDialog.paneId })
        }
      />
    </>
  )
}

type TabBodyActions = Pick<
  DesktopSidebarProps,
  "onAddDiffLineComment" | "onHideTerminal" | "onOpenFile"
> & { onRevealFile: (path: string, paneId: string) => void }

/**
 * The view of a tab. It gets no size and no place, so a move of the panes
 * and of the lines between them does not render it.
 */
const TabBody = React.memo(function TabBody({
  actionsRef,
  active,
  agentId,
  browserHandoff,
  cwd,
  diffLineComments,
  draftModel,
  filesReady,
  item,
  paneId,
  store,
  terminalAgentId,
  treeShown,
  viewerContextId,
}: {
  actionsRef: React.RefObject<TabBodyActions>
  active: boolean
  agentId: string | undefined
  browserHandoff: boolean
  cwd: string | undefined
  diffLineComments: Array<ComposerDiffLineComment>
  draftModel: string | undefined
  filesReady: boolean
  item: SidebarTabItem
  paneId: string
  store: DesktopSidebarStore
  terminalAgentId: string | undefined
  treeShown: boolean
  viewerContextId: string
}) {
  const normalizedCwd = normalizeCwd(cwd)
  const documents = useSelector(store, (state) => state.layout.documents)
  const openedTabs = useSelector(
    store,
    ({ layout }) =>
      requestedPluginTabIds().filter((tab) => paneOfItem(layout, tab)),
    { compare: sameStringArray }
  )
  const change = (next: (layout: SidebarLayout) => SidebarLayout) =>
    changeLayout(store, next)
  const viewProps = {
    active,
    cwd: normalizedCwd,
    diffLineComments,
    onAddDiffLineComment: (
      comment: Omit<ComposerDiffLineComment, "cwd" | "id">
    ) => actionsRef.current.onAddDiffLineComment(comment),
    viewerContextId,
  }

  const path = filePathOfTabRowItem(item)
  if (path)
    return filesReady ? (
      <FileBody
        active={active}
        cwd={normalizedCwd}
        onRevealInTree={(file) => actionsRef.current.onRevealFile(file, paneId)}
        onTreeShownChange={(tree) =>
          change((current) => setPaneTree(current, paneId, tree))
        }
        path={path}
        treeShown={treeShown}
        viewerContextId={viewerContextId}
      />
    ) : null
  const documentId = documentIdOfTabRowItem(item)
  if (documentId) {
    const document = documents.find(
      (other) => sidebarDocumentId(other) === documentId
    )
    const View = rightSidebarDocumentKinds().find(
      ({ kind }) => kind === document?.kind
    )?.Component
    return filesReady && document && View ? (
      <View {...viewProps} document={document} />
    ) : null
  }
  if (isPluginRightSidebarTab(item)) {
    const View = rightSidebarPluginTabs().find(
      (tab) => tab.id === item
    )?.Component
    return View ? (
      <View
        {...viewProps}
        agentId={agentId}
        draftModel={draftModel}
        onOpenDocument={(document) =>
          change((current) => openDocumentTab(current, document))
        }
        onOpenFile={(file, options = { pin: true }) =>
          actionsRef.current.onOpenFile(file, options)
        }
        onOpenTab={(tab) =>
          change((current) => openTab(current, tab, { paneId }))
        }
        openedTabs={openedTabs}
      />
    ) : null
  }
  switch (item as ToolTab) {
    case "issues":
      return (
        <GitHubPanel
          viewerContextId={viewerContextId}
          cwd={normalizedCwd}
          active={active}
        />
      )
    case "linear":
      return <LinearPanel viewerContextId={viewerContextId} active={active} />
    case "browser":
      return (
        <BrowserPanel
          active={active}
          agentId={agentId}
          viewerContextId={viewerContextId}
          cwd={normalizedCwd}
          handoff={browserHandoff}
        />
      )
    case "files":
      return (
        <FilesBody
          actionsRef={actionsRef}
          active={active}
          cwd={normalizedCwd}
          filesReady={filesReady}
          store={store}
          viewerContextId={viewerContextId}
        />
      )
    case "terminal":
      return (
        <TerminalBody
          active={active}
          actionsRef={actionsRef}
          agentId={terminalAgentId}
          cwd={cwd}
          store={store}
          viewerContextId={viewerContextId}
        />
      )
  }
})

type BodyProps = {
  actionsRef: React.RefObject<TabBodyActions>
  active: boolean
  store: DesktopSidebarStore
  viewerContextId: string
}

/** The file tree as a tab. */
function FilesBody({
  actionsRef,
  active,
  cwd,
  filesReady,
  store,
  viewerContextId,
}: BodyProps & { cwd: string; filesReady: boolean }) {
  const activeFile = useSelector(store, (state) => activeFileOf(state.layout))
  const treeHistory = useSelector(store, (state) => state.layout.treeHistory)
  const treeReveal = useSelector(store, (state) => state.treeReveal)
  return (
    <ProjectFilesWorkspace
      viewerContextId={viewerContextId}
      cwd={cwd}
      active={active}
      activeFilePath={filesReady ? activeFile : ""}
      onOpenFile={(path, options) =>
        actionsRef.current.onOpenFile(path, options)
      }
      onTreeHistoryChange={(next) =>
        changeLayout(store, (current) => ({ ...current, treeHistory: next }))
      }
      revealActiveFileOnMount={treeReveal > 0}
      revealNonce={treeReveal}
      treeHistory={treeHistory}
    />
  )
}

function TerminalBody({
  actionsRef,
  active,
  agentId,
  cwd,
  store,
  viewerContextId,
}: BodyProps & { agentId: string | undefined; cwd: string | undefined }) {
  const focusRequested = useSelector(
    store,
    (state) => state.terminalFocusRequested
  )
  return (
    <React.Suspense
      fallback={
        <div className="flex h-full items-center justify-center gap-2 text-sm text-muted-foreground">
          <Spinner />
          <span>Loading terminal…</span>
        </div>
      }
    >
      <TerminalPanel
        active={active}
        agentId={agentId}
        cwd={cwd}
        focusRequested={focusRequested}
        onClose={() =>
          changeLayout(store, (current) => closeTabs(current, ["terminal"]))
        }
        onFocusTaken={() =>
          setStoreField(store, "terminalFocusRequested", false)
        }
        onHide={() => actionsRef.current.onHideTerminal()}
        viewerContextId={viewerContextId}
      />
    </React.Suspense>
  )
}

/**
 * Whether the tree fits next to a file in an element. A hidden element has
 * no width: it keeps the answer.
 */
function useTreeFits() {
  const [element, setElement] = React.useState<HTMLElement | null>(null)
  const [fits, setFits] = React.useState(false)
  React.useLayoutEffect(() => {
    if (!element) return
    const update = (width: number) => {
      if (width > 0) setFits(width >= FILE_WITH_TREE_MIN_WIDTH)
    }
    update(element.getBoundingClientRect().width)
    const observer = new ResizeObserver(([entry]) =>
      update(entry.contentRect.width)
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [element])
  return { ref: setElement, fits }
}

/** A file. The tree next to it is a view of the pane (`PaneFileTree`). */
function FileBody({
  active,
  cwd,
  onRevealInTree,
  onTreeShownChange,
  path,
  treeShown,
  viewerContextId,
}: {
  active: boolean
  cwd: string
  onRevealInTree: (path: string) => void
  onTreeShownChange: (shown: boolean) => void
  path: string
  treeShown: boolean
  viewerContextId: string
}) {
  // The tree shows next to the file only where both fit. A narrow pane
  // shows the file alone, and has no tree toggle.
  const { ref, fits: treeFits } = useTreeFits()
  const treeWidth = useProjectFileTreePaneWidth()
  return (
    <div
      ref={ref}
      className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden"
    >
      <FilePathBreadcrumb
        path={path}
        fileTreeCollapsed={!treeShown}
        onFileTreeCollapsedChange={
          treeFits ? (collapsed) => onTreeShownChange(!collapsed) : undefined
        }
        onRevealInTree={onRevealInTree}
      />
      <div
        className="min-h-0 min-w-0 flex-1 overflow-hidden"
        style={{ paddingRight: treeShown && treeFits ? treeWidth : undefined }}
      >
        <ProjectFileContent
          viewerContextId={viewerContextId}
          cwd={cwd}
          active={active}
          path={path}
        />
      </div>
    </div>
  )
}

/**
 * The file tree next to the open files of a pane, over the space that
 * `FileBody` leaves for it. It is one view for all files of the pane, so it
 * keeps its open folders when another file shows.
 */
const PaneFileTree = React.memo(function PaneFileTree({
  actionsRef,
  active,
  activeFilePath,
  cwd,
  paneId,
  store,
  viewerContextId,
}: BodyProps & { activeFilePath: string; cwd: string; paneId: string }) {
  const { ref, fits } = useTreeFits()
  const treeHistory = useSelector(store, (state) => state.layout.treeHistory)
  const treeReveal = useSelector(store, (state) => state.treeReveal)
  return (
    <div ref={ref} className="flex h-full justify-end">
      {fits ? (
        <ProjectFileTreePane
          viewerContextId={viewerContextId}
          cwd={cwd}
          active={active}
          activeFilePath={activeFilePath}
          onOpenFile={(path, options) =>
            actionsRef.current.onOpenFile(path, { ...options, paneId })
          }
          onTreeHistoryChange={(next) =>
            changeLayout(store, (current) => ({
              ...current,
              treeHistory: next,
            }))
          }
          previewMode="external"
          revealNonce={treeReveal}
          treeHistory={treeHistory}
        />
      ) : null}
    </div>
  )
})
