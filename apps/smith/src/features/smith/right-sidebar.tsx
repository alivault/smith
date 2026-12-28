/**
 * The desktop sidebar: panes with tabs (right-sidebar-layout.ts).
 *
 * The bodies of the tabs are one flat list over the pane area. Each body is
 * placed by the rectangle of its pane, so a tab that moves to another pane
 * keeps its DOM node: a page in an iframe does not load again, and a
 * terminal, an editor and a list keep their screen and scroll position. The
 * list only grows at its end, because a keyed node that changes its place
 * among its siblings would be put into the page again.
 */
import * as React from "react"
import {
  closestCenter,
  DndContext,
  DragOverlay,
  PointerSensor,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
} from "@dnd-kit/core"
import { arrayMove } from "@dnd-kit/sortable"
import { useQuery } from "@tanstack/react-query"

import { Spinner } from "@/components/ui/spinner"
import { BrowserPanel } from "@/features/smith/agent/browser-panel"
import { usePreviewAddress } from "@/features/smith/agent/browser-preview"
import type { ComposerDiffLineComment } from "@/features/smith/app-shell-composer-state"
import {
  CommitDiffContent,
  createGitCommitDiffTab,
} from "@/features/smith/right-sidebar-commit-diff"
import { ProjectFileIconSprite } from "@/features/smith/right-sidebar-file-icons"
import { GitCommitsSection } from "@/features/smith/right-sidebar-git-commits"
import { FileReviewContent } from "@/features/smith/right-sidebar-git-review"
import { GitPanelErrorToasts } from "@/features/smith/right-sidebar-git-toolbar"
import { GitHubPanel } from "@/features/smith/right-sidebar-github"
import {
  activeFileOf,
  arriveTab,
  canSplitWithTab,
  clampDividerShare,
  closeTabs,
  dropTargetAt,
  focusedPane,
  focusPane,
  layoutPanes,
  layoutRects,
  moveTab,
  nextPane,
  openCommitDiffTab,
  openTab,
  paneOfItem,
  PANE_STRIP_HEIGHT,
  pinTab,
  resizePanes,
  selectTab,
  setPaneTree,
  splitWithTab,
  visibleLayout,
  type DropTarget,
  type LayoutPane,
  type Rect,
  type SidebarLayout,
} from "@/features/smith/right-sidebar-layout"
import {
  changeLayout,
  revealFileInTree,
  type DesktopSidebarStore,
} from "@/features/smith/right-sidebar-layout-state"
import { LinearPanel } from "@/features/smith/right-sidebar-linear"
import { PaneDivider } from "@/features/smith/right-sidebar-pane-divider"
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
  ADDABLE_TOOL_TABS,
  TOOL_TABS,
  useSidebarTabSupport,
  type SidebarTabSupport,
  type ToolTab,
} from "@/features/smith/right-sidebar-tabs"
import {
  isPluginRightSidebarTab,
  type GitCommitDiffTabRequest,
  type OpenProjectFileOptions,
  type RightSidebarPluginTabId,
} from "@/features/smith/right-sidebar-types"
import {
  commitDiffKeyOfTabRowItem,
  filePathOfTabRowItem,
  type SidebarTabItem,
} from "@/features/smith/tab-row"
import {
  setStoreField,
  useSelector,
} from "@/features/smith/tanstack-store-utils"
import { useElementWidth } from "@/hooks/use-element-width"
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
  /** The sidebar is open and shows. */
  active: boolean
  agentId?: string
  cwd?: string
  diffLineComments: Array<ComposerDiffLineComment>
  draftModel?: string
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
  onCloseTabs: (items: Array<SidebarTabItem>) => boolean
  onHideTerminal: () => void
  onOpenFile: (path: string, options?: OpenProjectFileOptions) => void
}

/** Whether a tab of the layout can show now. */
function isTabVisible(
  support: SidebarTabSupport,
  item: SidebarTabItem,
  shown: boolean
) {
  if (isPluginRightSidebarTab(item))
    return support.plugins.some((tab) => tab.id === item)
  if (!(item in TOOL_TABS)) return true
  // The view of a shown tool tells why it has nothing to show. The terminal
  // has no such view.
  return support.tools[item as ToolTab] || (shown && item !== "terminal")
}

/** The place of the strip or the body of a pane, inside its divider lines. */
function placeOf(rect: Rect, part: "strip" | "body"): React.CSSProperties {
  const left = rect.x > 0 ? 1 : 0
  const top = (rect.y > 0 ? 1 : 0) + (part === "body" ? PANE_STRIP_HEIGHT : 0)
  return {
    left: `calc(${rect.x * 100}% + ${left}px)`,
    top: `calc(${rect.y * 100}% + ${top}px)`,
    width: `calc(${rect.width * 100}% - ${left}px)`,
    ...(part === "body"
      ? { height: `calc(${rect.height * 100}% - ${top}px)` }
      : {}),
  }
}

/** The tabs whose bodies are in the page, the oldest first. */
function useMountedTabs(layout: SidebarLayout, agentId: string | undefined) {
  const [mounted, setMounted] = React.useState<{
    agentId: string | undefined
    items: Array<SidebarTabItem>
  }>({ agentId, items: [] })
  const panes = layoutPanes(layout.root)
  const shown = panes.map((pane) => pane.shown)
  const open = new Set(panes.flatMap((pane) => pane.tabs))
  // A tab mounts when it first shows. A hidden tab stays, without work,
  // until it closes. The terminals of another agent wait until they show.
  const items = [
    ...mounted.items.filter(
      (item) =>
        shown.includes(item) ||
        (open.has(item) &&
          !UNMOUNTED_WHEN_HIDDEN.has(item) &&
          (item !== "terminal" || mounted.agentId === agentId))
    ),
    ...shown.filter((item) => !mounted.items.includes(item)),
  ]
  const same =
    mounted.agentId === agentId &&
    items.length === mounted.items.length &&
    items.every((item, index) => item === mounted.items[index])
  if (!same) setMounted({ agentId, items })
  return same ? mounted.items : items
}

type Drop =
  | Exclude<DropTarget, { type: "strip" }>
  | { type: "strip"; paneId: string; before?: SidebarTabItem }

export function RightSidebar({
  active,
  agentId,
  cwd,
  diffLineComments,
  draftModel,
  onAddDiffLineComment,
  onChangeQuietly,
  onCloseTabs,
  onHideTerminal,
  onOpenFile,
  settled,
  store,
  terminalAgentId,
  viewerContextId,
}: DesktopSidebarProps) {
  const machineId = useMachineId()
  const normalizedCwd = normalizeCwd(cwd)
  const layout = useSelector(store, (state) => state.layout)
  const treeReveal = useSelector(store, (state) => state.treeReveal)
  const terminalFocusRequested = useSelector(
    store,
    (state) => state.terminalFocusRequested
  )
  const change = (next: (layout: SidebarLayout) => SidebarLayout) =>
    changeLayout(store, next)
  const support = useSidebarTabSupport({
    active,
    agentId,
    cwd: normalizedCwd,
    viewerContextId,
  })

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

  const visible = visibleLayout(layout, (item, shown) =>
    isTabVisible(support, item, shown)
  )
  // A divider that the pointer drags changes the layout at the end only.
  const [resizing, setResizing] = React.useState<{
    beforeId: string
    afterId: string
    share: number
  } | null>(null)
  const shownLayout = resizing
    ? resizePanes(visible, resizing.beforeId, resizing.afterId, resizing.share)
    : visible
  const { panes, dividers } = layoutRects(shownLayout)
  const mountedTabs = useMountedTabs(visible, terminalAgentId)
  const focusedId = focusedPane(visible).id
  const activeFile = activeFileOf(visible)
  // The files of the layout are in the folder of its agent. While another
  // agent loads, `cwd` is still the folder of the agent before.
  const filesReady = !layout.cwd || layout.cwd === normalizedCwd

  const areaRef = React.useRef<HTMLDivElement>(null)
  const readArea = () => {
    const rect = areaRef.current?.getBoundingClientRect()
    return { width: rect?.width ?? 0, height: rect?.height ?? 0 }
  }

  // Drag of a tab.
  const [dragItem, setDragItem] = React.useState<SidebarTabItem | null>(null)
  const [drop, setDrop] = React.useState<Drop | null>(null)
  const dragPane = dragItem ? paneOfItem(visible, dragItem) : undefined
  const sensors = useSensors(
    // A short move still clicks.
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } })
  )
  const findStrip = (paneId: string | undefined) =>
    areaRef.current?.querySelector<HTMLElement>(
      `[data-pane-strip="${paneId}"]`
    ) ?? undefined
  const dropAt = (clientX: number, clientY: number): Drop | null => {
    const area = areaRef.current?.getBoundingClientRect()
    if (!area || !dragItem) return null
    const target = dropTargetAt(
      visible,
      dragItem,
      { x: clientX - area.left, y: clientY - area.top },
      area
    )
    if (target?.type !== "strip") return target
    // Its own strip shows the drop itself (`ownStripCollision`).
    if (target.paneId === dragPane?.id) return null
    const tabs = findStrip(target.paneId)?.querySelectorAll<HTMLElement>(
      "[data-tab-item]"
    )
    const before = [...(tabs ?? [])].find((tab) => {
      const rect = tab.getBoundingClientRect()
      return clientX < rect.left + rect.width / 2
    })
    return {
      ...target,
      before: before?.dataset.tabItem as SidebarTabItem | undefined,
    }
  }
  const trackDrag = React.useEffectEvent((event: PointerEvent) => {
    const next = dropAt(event.clientX, event.clientY)
    setDrop((current) =>
      JSON.stringify(current) === JSON.stringify(next) ? current : next
    )
  })
  React.useEffect(() => {
    if (!dragItem) return
    const onPointerMove = (event: PointerEvent) => trackDrag(event)
    // Escape cancels the drag (dnd-kit), and does not also stop the agent.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") event.preventDefault()
    }
    window.addEventListener("pointermove", onPointerMove, true)
    window.addEventListener("keydown", onKeyDown, true)
    return () => {
      window.removeEventListener("pointermove", onPointerMove, true)
      window.removeEventListener("keydown", onKeyDown, true)
    }
  }, [dragItem])
  // In its own strip, the tabs make room for the dragged tab.
  const ownStripCollision: CollisionDetection = (args) => {
    const strip = findStrip(dragPane?.id)?.getBoundingClientRect()
    const point = args.pointerCoordinates
    if (
      !dragPane ||
      !strip ||
      !point ||
      point.x < strip.left ||
      point.x > strip.right ||
      point.y < strip.top ||
      point.y > strip.bottom
    )
      return []
    const tabs = new Set<string>(dragPane.tabs)
    return closestCenter({
      ...args,
      droppableContainers: args.droppableContainers.filter((container) =>
        tabs.has(String(container.id))
      ),
    })
  }
  const endDrag = () => {
    setDragItem(null)
    setDrop(null)
  }
  const dropTab = ({ over }: DragEndEvent) => {
    const item = dragItem
    endDrag()
    if (!item || !dragPane) return
    if (over) {
      const from = dragPane.tabs.indexOf(item)
      const to = dragPane.tabs.indexOf(String(over.id) as SidebarTabItem)
      if (from === to || to < 0) return
      const before = arrayMove(dragPane.tabs, from, to)[to + 1]
      change((current) => moveTab(current, item, dragPane.id, before))
    } else if (drop?.type === "split") {
      change((current) => splitWithTab(current, item, drop.paneId, drop.side))
    } else if (drop && drop.paneId !== dragPane.id) {
      change((current) =>
        moveTab(
          current,
          item,
          drop.paneId,
          "before" in drop ? drop.before : undefined
        )
      )
    }
  }

  // The Open File dialog, for the pane that asked for it.
  const [fileDialog, setFileDialog] = React.useState({
    open: false,
    paneId: undefined as string | undefined,
  })
  const hasFiles = activeFile !== ""
  const fileDialogPaths = useQuery({
    ...projectFileTreeQueryOptions({
      machineId,
      viewerContextId,
      cwd: normalizedCwd,
    }),
    enabled: Boolean(
      ((active && hasFiles) || fileDialog.open) &&
      viewerContextId &&
      normalizedCwd
    ),
    select: (data) => data.paths,
    notifyOnChangeProps: ["data"],
  }).data

  const openCommitDiff = (request: GitCommitDiffTabRequest) => {
    if (!request.commit) return
    change((current) =>
      openCommitDiffTab(current, createGitCommitDiffTab(request))
    )
  }
  const select = (item: SidebarTabItem) => {
    change((current) => selectTab(current, item))
    if (item === "terminal")
      setStoreField(store, "terminalFocusRequested", true)
  }

  const addableTabs = [
    ...ADDABLE_TOOL_TABS.filter(
      (tool) => support.tools[tool] && !paneOfItem(visible, tool)
    ).map((tool) => ({
      item: tool as SidebarTabItem,
      ...TOOL_TABS[tool],
    })),
    ...support.plugins
      .filter((tab) => !paneOfItem(visible, tab.id))
      .map((tab) => ({
        item: tab.id as SidebarTabItem,
        icon: tab.icon,
        label: tab.title,
      })),
  ]
  const tabContext = {
    cwd: normalizedCwd,
    diffs: layout.diffs,
    support,
    viewerContextId,
  }
  const paneActions = (pane: LayoutPane): PaneActions => ({
    canSplit: (item, side) =>
      canSplitWithTab(visible, item, pane.id, side, readArea()),
    onAdd: (item) => {
      change((current) => openTab(current, item, { paneId: pane.id }))
      select(item)
    },
    onClose: (items, keep) => {
      if (onCloseTabs(items) && keep) select(keep)
    },
    onMoveToNextPane: nextPane(visible, pane.id)
      ? (item) => {
          const next = nextPane(visible, pane.id)
          if (next) change((current) => moveTab(current, item, next.id))
        }
      : undefined,
    onOpenFileDialog: () => setFileDialog({ open: true, paneId: pane.id }),
    onPin: (item) => change((current) => pinTab(current, item)),
    onReveal: (path) => {
      const rect = panes.find((entry) => entry.pane.id === pane.id)?.rect
      revealFileInTree(
        store,
        path,
        (rect?.width ?? 0) * readArea().width >= FILE_WITH_TREE_MIN_WIDTH
      )
    },
    onSelect: select,
    onSplit: (item, side) =>
      change((current) => splitWithTab(current, item, pane.id, side)),
  })
  const focusOnUse = (paneId: string) => ({
    onFocusCapture: () => change((current) => focusPane(current, paneId)),
    onPointerDownCapture: () => change((current) => focusPane(current, paneId)),
  })
  // A click into a page in an iframe gives this window no pointer event.
  const focusFramePane = React.useEffectEvent(() => {
    const frame = document.activeElement
    if (!(frame instanceof HTMLIFrameElement)) return
    if (!areaRef.current?.contains(frame)) return
    const paneId =
      frame.closest<HTMLElement>("[data-pane-body]")?.dataset.paneBody
    if (paneId) change((current) => focusPane(current, paneId))
  })
  React.useEffect(() => {
    const onBlur = () => focusFramePane()
    window.addEventListener("blur", onBlur)
    return () => window.removeEventListener("blur", onBlur)
  }, [])

  const renderBody = (item: SidebarTabItem, pane: LayoutPane) => {
    const shown = active && pane.shown === item
    const path = filePathOfTabRowItem(item)
    if (path)
      return filesReady ? (
        <FileBody
          active={shown}
          cwd={normalizedCwd}
          onRevealInTree={paneActions(pane).onReveal}
          onTreeShownChange={(tree) =>
            change((current) => setPaneTree(current, pane.id, tree))
          }
          path={path}
          treeShown={pane.tree === true}
          viewerContextId={viewerContextId}
        />
      ) : null
    const diffKey = commitDiffKeyOfTabRowItem(item)
    if (diffKey)
      return filesReady ? (
        <CommitDiffContent
          active={shown}
          cwd={normalizedCwd}
          diffLineComments={diffLineComments}
          onAddDiffLineComment={onAddDiffLineComment}
          tab={layout.diffs.find((diff) => diff.key === diffKey)}
          viewerContextId={viewerContextId}
        />
      ) : null
    if (isPluginRightSidebarTab(item))
      return (
        <PluginBody
          active={shown}
          agentId={agentId}
          cwd={normalizedCwd}
          draftModel={draftModel}
          id={item}
          onOpenFile={(file) => onOpenFile(file, { pin: true })}
          support={support}
          viewerContextId={viewerContextId}
        />
      )
    switch (item as ToolTab) {
      case "review":
        return (
          <FileReviewContent
            viewerContextId={viewerContextId}
            cwd={normalizedCwd}
            active={shown}
            diffLineComments={diffLineComments}
            onMaximizeHistory={() =>
              change((current) =>
                openTab(current, "history", { paneId: pane.id })
              )
            }
            onAddDiffLineComment={onAddDiffLineComment}
            onOpenCommitDiff={openCommitDiff}
            onOpenFile={onOpenFile}
            showEmbeddedHistory={!paneOfItem(layout, "history")}
          />
        )
      case "history":
        return (
          <GitCommitsSection
            viewerContextId={viewerContextId}
            cwd={normalizedCwd}
            active={shown}
            flush
            onOpenCommitDiff={openCommitDiff}
            onRestoreEmbedded={() =>
              change((current) =>
                selectTab(closeTabs(current, ["history"]), "review")
              )
            }
          />
        )
      case "issues":
        return (
          <GitHubPanel
            viewerContextId={viewerContextId}
            cwd={normalizedCwd}
            active={shown}
          />
        )
      case "linear":
        return <LinearPanel viewerContextId={viewerContextId} active={shown} />
      case "browser":
        return (
          <BrowserPanel
            active={shown}
            agentId={agentId}
            viewerContextId={viewerContextId}
            cwd={normalizedCwd}
            handoff={Boolean(support.browser.handoff)}
          />
        )
      case "files":
        return (
          <ProjectFilesWorkspace
            viewerContextId={viewerContextId}
            cwd={normalizedCwd}
            active={shown}
            activeFilePath={filesReady ? activeFile : ""}
            onOpenFile={onOpenFile}
            onTreeHistoryChange={(treeHistory) =>
              change((current) => ({ ...current, treeHistory }))
            }
            revealActiveFileOnMount={treeReveal > 0}
            revealNonce={treeReveal}
            treeHistory={layout.treeHistory}
          />
        )
      case "terminal":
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
              active={shown}
              agentId={terminalAgentId}
              cwd={cwd}
              focusRequested={terminalFocusRequested}
              onClose={() =>
                change((current) => closeTabs(current, ["terminal"]))
              }
              onFocusTaken={() =>
                setStoreField(store, "terminalFocusRequested", false)
              }
              onHide={onHideTerminal}
              viewerContextId={viewerContextId}
            />
          </React.Suspense>
        )
    }
  }

  const highlight = drop && "rect" in drop ? drop.rect : null
  // In the order of their IDs, so a pane never moves among its siblings.
  const stablePanes = panes.toSorted((left, right) =>
    left.pane.id.localeCompare(right.pane.id, undefined, { numeric: true })
  )

  return (
    <div className="h-full min-h-0 w-full min-w-0 bg-card/50">
      <GitPanelErrorToasts
        viewerContextId={viewerContextId}
        cwd={normalizedCwd}
        active={active}
      />
      <ProjectFileIconSprite />
      <div
        ref={areaRef}
        data-pane-area=""
        className="relative h-full w-full overflow-hidden"
      >
        <DndContext
          sensors={sensors}
          collisionDetection={ownStripCollision}
          onDragStart={(event) =>
            setDragItem(String(event.active.id) as SidebarTabItem)
          }
          onDragCancel={endDrag}
          onDragEnd={dropTab}
        >
          {stablePanes.map(({ pane, rect }) => (
            <PaneTabStrip
              key={pane.id}
              actions={paneActions(pane)}
              addableTabs={addableTabs}
              className="absolute"
              context={tabContext}
              data-focused={panes.length > 1 && pane.id === focusedId}
              drop={
                drop?.type === "strip" &&
                drop.paneId === pane.id &&
                pane.id !== dragPane?.id
                  ? drop
                  : undefined
              }
              pane={pane}
              style={placeOf(rect, "strip")}
              {...focusOnUse(pane.id)}
            />
          ))}
          <DragOverlay dropAnimation={null} className="cursor-grabbing">
            {dragItem ? (
              <div className="w-fit rounded-md bg-background shadow-md ring-1 ring-border/70">
                <SidebarTab
                  active
                  context={tabContext}
                  item={dragItem}
                  onSelect={() => {}}
                  preview={dragPane?.preview === dragItem}
                />
              </div>
            ) : null}
          </DragOverlay>
        </DndContext>

        {mountedTabs.map((item) => {
          const entry = panes.find(({ pane }) => pane.tabs.includes(item))
          if (!entry) return null
          const { pane, rect } = entry
          return (
            <div
              key={item}
              data-pane-body={pane.id}
              data-tab-body={item}
              className={cn(
                pane.shown === item
                  ? "absolute min-h-0 overflow-hidden bg-background"
                  : "hidden",
                // An iframe would take the events of the drag.
                (dragItem || resizing) && "pointer-events-none"
              )}
              style={pane.shown === item ? placeOf(rect, "body") : undefined}
              {...focusOnUse(pane.id)}
            >
              {renderBody(item, pane)}
            </div>
          )
        })}

        {stablePanes.map(({ pane, rect }) =>
          pane.tree && pane.tabs.some(filePathOfTabRowItem) ? (
            <PaneFileTree
              key={pane.id}
              active={active && filePathOfTabRowItem(pane.shown) !== ""}
              hidden={filePathOfTabRowItem(pane.shown) === ""}
              paneId={pane.id}
              style={placeOf(rect, "body")}
              {...focusOnUse(pane.id)}
            >
              {(treeActive) => (
                <ProjectFileTreePane
                  viewerContextId={viewerContextId}
                  cwd={normalizedCwd}
                  active={treeActive}
                  activeFilePath={
                    filesReady ? filePathOfTabRowItem(pane.shown) : ""
                  }
                  onOpenFile={(path, options) =>
                    onOpenFile(path, { ...options, paneId: pane.id })
                  }
                  onTreeHistoryChange={(treeHistory) =>
                    change((current) => ({ ...current, treeHistory }))
                  }
                  previewMode="external"
                  revealNonce={treeReveal}
                  treeHistory={layout.treeHistory}
                />
              )}
            </PaneFileTree>
          ) : null
        )}

        {dividers.map((divider) => (
          <PaneDivider
            key={`${divider.beforeId}:${divider.afterId}`}
            clampShare={(share) =>
              clampDividerShare(visible, divider, share, readArea())
            }
            divider={divider}
            onCommit={(share) =>
              change((current) =>
                resizePanes(current, divider.beforeId, divider.afterId, share)
              )
            }
            onPreview={(share) =>
              setResizing(
                share === null
                  ? null
                  : {
                      beforeId: divider.beforeId,
                      afterId: divider.afterId,
                      share,
                    }
              )
            }
            readSpace={() => {
              const area = readArea()
              return (
                divider.span *
                (divider.direction === "row" ? area.width : area.height)
              )
            }}
          />
        ))}

        {highlight ? (
          <div
            aria-hidden="true"
            data-drop-highlight=""
            className="pointer-events-none absolute z-30 p-1 transition-[left,top,width,height] duration-100 ease-out motion-reduce:transition-none"
            style={{
              left: highlight.x,
              top: highlight.y,
              width: highlight.width,
              height: highlight.height,
            }}
          >
            <div className="h-full w-full rounded-md border border-primary/50 bg-primary/10" />
          </div>
        ) : null}
      </div>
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
    </div>
  )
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
  const { ref, width } = useElementWidth()
  const treeFits = width >= FILE_WITH_TREE_MIN_WIDTH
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
function PaneFileTree({
  active,
  children,
  hidden,
  paneId,
  style,
  ...rootProps
}: {
  active: boolean
  children: (active: boolean) => React.ReactNode
  hidden: boolean
  paneId: string
} & Omit<React.ComponentProps<"div">, "children" | "ref">) {
  const { ref, width } = useElementWidth()
  // Without a width, it is not measured yet or hidden: keep the tree.
  const fits = width === 0 || width >= FILE_WITH_TREE_MIN_WIDTH
  return (
    <div
      {...rootProps}
      ref={ref}
      data-pane-body={paneId}
      className={
        hidden ? "hidden" : "pointer-events-none absolute flex justify-end"
      }
      style={
        hidden ? undefined : { ...style, paddingTop: FILE_PATH_BAR_HEIGHT }
      }
    >
      {fits ? children(active) : null}
    </div>
  )
}

function PluginBody({
  id,
  support,
  ...props
}: {
  active: boolean
  agentId: string | undefined
  cwd: string
  draftModel: string | undefined
  id: RightSidebarPluginTabId
  onOpenFile: (path: string) => void
  support: SidebarTabSupport
  viewerContextId: string
}) {
  const Panel = support.plugins.find((tab) => tab.id === id)?.Component
  return Panel ? <Panel {...props} /> : null
}
