import * as React from "react"
import {
  horizontalListSortingStrategy,
  SortableContext,
  useSortable,
} from "@dnd-kit/sortable"
import { CSS } from "@dnd-kit/utilities"
import { MessageSquareIcon } from "lucide-react"

import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu"
import { useSidebar } from "@/components/ui/sidebar"
import { Spinner } from "@/components/ui/spinner"
import {
  PaneRowStart,
  PaneViewButton,
  type PaneRow,
} from "@/features/smith/pane-row"
import {
  BrowserTabIcon,
  PaneTab,
  revealTabInRow,
} from "@/features/smith/pane-tab"
import { useDirtyProjectFilePaths } from "@/features/smith/project-file-edits"
import {
  isDocument,
  type LayoutPane,
  type PaneSide,
} from "@/features/smith/right-sidebar-layout"
import {
  TOOL_TABS,
  type SidebarTabSupport,
  type ToolTab,
} from "@/features/smith/right-sidebar-tabs"
import {
  isPluginRightSidebarTab,
  type SidebarDocument,
} from "@/features/smith/right-sidebar-types"
import {
  AddTabButton,
  DocumentTab,
  FileTab,
  TabSeparator,
  type AddableTab,
} from "@/features/smith/sidebar-document-tabs"
import {
  documentIdOfTabRowItem,
  filePathOfTabRowItem,
  sidebarDocumentId,
  type SidebarTabItem,
  type TabRowItem,
} from "@/features/smith/tab-row"
import {
  useSelector,
  type SmithStore,
} from "@/features/smith/tanstack-store-utils"
import type { AgentState } from "@/lib/smith"
import { useMachineId } from "@/lib/smith/machine-context"
import { cn } from "@/lib/utils"

type TabViewContext = {
  agentStore: SmithStore<AgentState>
  cwd: string
  documents: ReadonlyArray<SidebarDocument>
  support: SidebarTabSupport
  viewerContextId: string
}

/**
 * The tab of the conversation. Its header has the title, so the tab has a
 * short name, and tells only whether the agent works.
 */
function ConversationTab({
  active,
  agentStore,
  onSelect,
}: {
  active: boolean
  agentStore: SmithStore<AgentState>
  onSelect: () => void
}) {
  const working = useSelector(agentStore, (state) => state.streaming)
  return (
    <PaneTab
      active={active}
      icon={working ? <Spinner /> : <MessageSquareIcon />}
      label="Conversation"
      onSelect={onSelect}
    />
  )
}

/** The width of the gradient at the left end of the tabs (`w-8`). */
const START_FADE_WIDTH = 32

/** One tab as the strip and the drag preview draw it. */
export function SidebarTab({
  active,
  context: { agentStore, cwd, documents, support, viewerContextId },
  item,
  onClose,
  onPin,
  onSelect,
  preview,
}: {
  active: boolean
  context: TabViewContext
  item: TabRowItem
  onClose?: () => void
  onPin?: () => void
  onSelect: () => void
  preview: boolean
}) {
  const machineId = useMachineId()
  const dirtyFilePaths = useDirtyProjectFilePaths(machineId, cwd)
  if (item === "conversation")
    return (
      <ConversationTab
        active={active}
        agentStore={agentStore}
        onSelect={onSelect}
      />
    )
  const path = filePathOfTabRowItem(item)
  if (path)
    return (
      <FileTab
        active={active}
        dirty={dirtyFilePaths.includes(path)}
        onClose={onClose}
        onPin={onPin}
        onSelect={onSelect}
        path={path}
        preview={preview}
      />
    )
  const documentId = documentIdOfTabRowItem(item)
  if (documentId) {
    const document = documents.find(
      (other) => sidebarDocumentId(other) === documentId
    )
    return document ? (
      <DocumentTab
        active={active}
        document={document}
        icon={support.documentKinds.get(document.kind)?.icon(document)}
        onClose={onClose}
        onSelect={onSelect}
      />
    ) : null
  }
  const common = {
    active,
    onClose: onClose ?? (() => {}),
    onSelect,
  }
  if (isPluginRightSidebarTab(item)) {
    const plugin = support.plugins.find((tab) => tab.id === item)
    return plugin ? (
      <PaneTab
        {...common}
        extra={
          plugin.Extra ? (
            <plugin.Extra cwd={cwd} viewerContextId={viewerContextId} />
          ) : undefined
        }
        icon={plugin.icon}
        indicator={support.pluginIndicators.get(item)}
        label={plugin.title}
      />
    ) : null
  }
  const tool = TOOL_TABS[item as ToolTab]
  if (item === "browser")
    return (
      <PaneTab
        {...common}
        icon={<BrowserTabIcon favicon={support.browser.favicon} />}
        indicator={
          support.browser.handoff
            ? { label: "The agent needs you in its browser" }
            : undefined
        }
        label={tool.label}
      />
    )
  return <PaneTab {...common} icon={tool.icon} label={tool.label} />
}

export type PaneActions = {
  onAdd: (item: SidebarTabItem) => void
  /**
   * Close tabs; the conversation stays. With `keep`, the pane then shows
   * that tab.
   */
  onClose: (items: Array<TabRowItem>, keep?: TabRowItem) => void
  onMoveToNextPane?: (item: TabRowItem) => void
  onOpenFileDialog: () => void
  onPin: (item: TabRowItem) => void
  onReveal: (path: string) => void
  onSelect: (item: TabRowItem) => void
  onSplit: (item: TabRowItem, side: PaneSide) => void
  /** Whether a split at this side keeps the least size of a pane. */
  canSplit: (item: TabRowItem, side: PaneSide) => boolean
}

function PaneStripTab({
  actions,
  context,
  dropBefore,
  item,
  pane,
}: {
  actions: PaneActions
  context: TabViewContext
  /** A tab of another pane would land before this tab. */
  dropBefore: boolean
  item: TabRowItem
  pane: LayoutPane
}) {
  const { isDragging, listeners, over, setNodeRef, transform, transition } =
    useSortable({ id: item })
  const [splits, setSplits] = React.useState({ right: false, bottom: false })
  const index = pane.tabs.indexOf(item)
  const closable = (tab: TabRowItem) => tab !== "conversation"
  const others = pane.tabs.filter((tab) => tab !== item && closable(tab))
  const toRight = pane.tabs.slice(index + 1).filter(closable)
  const path = filePathOfTabRowItem(item)
  const close = () => actions.onClose([item])

  return (
    <ContextMenu
      onOpenChange={(open) => {
        // The size of the area is known at this time only.
        if (open)
          setSplits({
            right: actions.canSplit(item, "right"),
            bottom: actions.canSplit(item, "bottom"),
          })
      }}
    >
      <ContextMenuTrigger
        render={
          <div
            ref={setNodeRef}
            data-tab-item={item}
            style={{ transform: CSS.Translate.toString(transform), transition }}
            className={cn(
              "relative shrink-0",
              // The tab leaves a gap where it lands in its own strip.
              isDragging && (over ? "opacity-0" : "opacity-40"),
              dropBefore &&
                "before:absolute before:inset-y-0.5 before:-left-[5px] before:w-0.5 before:rounded-full before:bg-primary"
            )}
            {...listeners}
          />
        }
      >
        <SidebarTab
          active={pane.shown === item}
          context={context}
          item={item}
          onClose={close}
          onPin={() => actions.onPin(item)}
          onSelect={() => actions.onSelect(item)}
          preview={pane.preview === item}
        />
      </ContextMenuTrigger>
      <ContextMenuContent className="w-48">
        {closable(item) ? (
          <ContextMenuItem onClick={close}>Close</ContextMenuItem>
        ) : null}
        <ContextMenuItem
          disabled={others.length === 0}
          onClick={() => actions.onClose(others, item)}
        >
          Close others
        </ContextMenuItem>
        <ContextMenuItem
          disabled={toRight.length === 0}
          onClick={() => actions.onClose(toRight)}
        >
          Close to the right
        </ContextMenuItem>
        {closable(item) ? (
          <ContextMenuItem onClick={() => actions.onClose(pane.tabs)}>
            Close all
          </ContextMenuItem>
        ) : null}
        <ContextMenuSeparator />
        <ContextMenuItem
          disabled={!splits.right}
          onClick={() => actions.onSplit(item, "right")}
        >
          Split Right
        </ContextMenuItem>
        <ContextMenuItem
          disabled={!splits.bottom}
          onClick={() => actions.onSplit(item, "bottom")}
        >
          Split Down
        </ContextMenuItem>
        {actions.onMoveToNextPane ? (
          <ContextMenuItem onClick={() => actions.onMoveToNextPane?.(item)}>
            Move to Next Pane
          </ContextMenuItem>
        ) : null}
        {path ? (
          <>
            <ContextMenuSeparator />
            <ContextMenuItem onClick={() => actions.onReveal(path)}>
              Reveal in Tree
            </ContextMenuItem>
          </>
        ) : null}
      </ContextMenuContent>
    </ContextMenu>
  )
}

/** The row of a pane: its tabs, the "+" button, and the button of its view. */
export function PaneTabStrip({
  actions,
  addableTabs,
  className,
  context,
  drop,
  newAgentButton,
  pane,
  row,
  ...rootProps
}: {
  actions: PaneActions
  addableTabs: ReadonlyArray<AddableTab>
  context: TabViewContext
  /** Where a dragged tab of another pane would land in this strip. */
  drop?: { before?: TabRowItem }
  newAgentButton: React.ReactNode
  pane: LayoutPane
  row: PaneRow
} & Omit<React.ComponentProps<"div">, "children" | "ref">) {
  const { element, hidesEnd, hidesStart, ref: stripRef } = useHiddenEnds()
  // The tabs scroll to the edge of the pane, over the padding of the row, or
  // to the buttons that start the row (`SidebarPaneRowStart`; closed, it has
  // a margin of -1).
  const { hasStrip, state: sidebarState } = useSidebar()
  const toEdge =
    hasStrip || !row.corner
      ? "-ml-2"
      : sidebarState === "expanded"
        ? "-ml-1"
        : "ml-0"

  // A tab that starts to show is in view, also in a narrow pane.
  React.useEffect(() => {
    const tab = [
      ...(element?.querySelectorAll<HTMLElement>("[data-tab-item]") ?? []),
    ].find((candidate) => candidate.dataset.tabItem === pane.shown)
    if (element && tab) revealTabInRow(tab, element, START_FADE_WIDTH)
  }, [element, pane.shown])

  return (
    <div
      {...rootProps}
      data-pane-strip={pane.id}
      className={cn(
        "flex h-12 items-center border-b border-border/70 bg-background p-(--sidebar-gutter) select-none",
        className
      )}
    >
      <PaneRowStart row={row}>{newAgentButton}</PaneRowStart>
      <div
        ref={stripRef}
        className={cn(
          "-my-2 no-scrollbar flex min-w-0 flex-1 items-center gap-2 self-stretch overflow-x-auto transition-[margin] duration-200 ease-linear",
          toEdge
        )}
      >
        {/* The space before the first tab. It sticks to the left end, and the
          tabs fade out under its gradient. */}
        <div
          aria-hidden="true"
          data-fade={hidesStart ? "" : undefined}
          className="pointer-events-none sticky left-0 z-10 -mr-2 w-2 shrink-0 self-stretch before:absolute before:inset-y-0 before:left-0 before:w-8 before:bg-linear-to-r before:from-background before:to-transparent before:opacity-0 before:transition-opacity data-[fade]:before:opacity-100"
        />
        <SortableContext
          items={pane.tabs}
          strategy={horizontalListSortingStrategy}
        >
          {pane.tabs.map((item, index) => {
            const previous = pane.tabs[index - 1]
            return (
              <React.Fragment key={item}>
                {previous && isDocument(previous) !== isDocument(item) ? (
                  <TabSeparator />
                ) : null}
                <PaneStripTab
                  actions={actions}
                  context={context}
                  dropBefore={drop?.before === item}
                  item={item}
                  pane={pane}
                />
              </React.Fragment>
            )
          })}
        </SortableContext>
        {drop && !drop.before ? (
          <span
            aria-hidden="true"
            className="-mr-0.5 -ml-1 h-7 w-0.5 shrink-0 rounded-full bg-primary"
          />
        ) : null}
        {/* The "+" sticks to the right end of the tabs, which fade out under
          a gradient at its left. */}
        <div
          data-fade={hidesEnd ? "" : undefined}
          className="sticky right-0 flex shrink-0 items-center self-stretch bg-background px-1 before:pointer-events-none before:absolute before:inset-y-0 before:right-full before:w-8 before:bg-linear-to-l before:from-background before:to-transparent before:opacity-0 before:transition-opacity data-[fade]:before:opacity-100"
        >
          <AddTabButton
            onAdd={actions.onAdd}
            onOpenFileDialog={actions.onOpenFileDialog}
            tabs={addableTabs}
          />
        </div>
      </div>
      <PaneViewButton row={row} />
    </div>
  )
}

/** Whether a sideways scroller hides content past its left and right ends. */
function useHiddenEnds() {
  const [element, setElement] = React.useState<HTMLElement | null>(null)
  const [hidesStart, setHidesStart] = React.useState(false)
  const [hidesEnd, setHidesEnd] = React.useState(false)
  React.useLayoutEffect(() => {
    if (!element) return
    const update = () => {
      setHidesStart(element.scrollLeft > 1)
      setHidesEnd(
        element.scrollLeft + element.clientWidth < element.scrollWidth - 1
      )
    }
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
  return { element, ref: setElement, hidesStart, hidesEnd }
}
