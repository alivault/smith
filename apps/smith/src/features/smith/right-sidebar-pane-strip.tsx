import * as React from "react"
import {
  horizontalListSortingStrategy,
  SortableContext,
  useSortable,
} from "@dnd-kit/sortable"
import { CSS } from "@dnd-kit/utilities"

import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu"
import {
  BrowserTabIcon,
  PaneTab,
  revealTabInRow,
} from "@/features/smith/pane-tab"
import { useDirtyProjectFilePaths } from "@/features/smith/project-file-edits"
import { GitChangesTabCount } from "@/features/smith/right-sidebar-git-header-actions"
import {
  canCloseTab,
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
  type GitCommitDiffTab,
} from "@/features/smith/right-sidebar-types"
import {
  AddTabButton,
  CommitDiffTab,
  FileTab,
  TabSeparator,
  type AddableTab,
} from "@/features/smith/sidebar-document-tabs"
import {
  commitDiffKeyOfTabRowItem,
  filePathOfTabRowItem,
  type SidebarTabItem,
} from "@/features/smith/tab-row"
import { useMachineId } from "@/lib/smith/machine-context"
import { cn } from "@/lib/utils"

type TabViewContext = {
  cwd: string
  diffs: ReadonlyArray<GitCommitDiffTab>
  support: SidebarTabSupport
  viewerContextId: string
}

/** One tab as the strip and the drag preview draw it. */
export function SidebarTab({
  active,
  context: { cwd, diffs, support, viewerContextId },
  item,
  onClose,
  onPin,
  onSelect,
  preview,
}: {
  active: boolean
  context: TabViewContext
  item: SidebarTabItem
  onClose?: () => void
  onPin?: () => void
  onSelect: () => void
  preview: boolean
}) {
  const machineId = useMachineId()
  const dirtyFilePaths = useDirtyProjectFilePaths(machineId, cwd)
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
  const diffKey = commitDiffKeyOfTabRowItem(item)
  if (diffKey) {
    const tab = diffs.find((diff) => diff.key === diffKey)
    return tab ? (
      <CommitDiffTab
        active={active}
        onClose={onClose}
        onSelect={onSelect}
        tab={tab}
      />
    ) : null
  }
  const common = {
    active,
    onClose: canCloseTab(item) ? (onClose ?? (() => {})) : undefined,
    onSelect,
  }
  if (isPluginRightSidebarTab(item)) {
    const plugin = support.plugins.find((tab) => tab.id === item)
    return plugin ? (
      <PaneTab
        {...common}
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
            ? "The agent needs you in its browser"
            : undefined
        }
        label={tool.label}
      />
    )
  return (
    <PaneTab
      {...common}
      extra={
        item === "review" ? (
          <GitChangesTabCount viewerContextId={viewerContextId} cwd={cwd} />
        ) : undefined
      }
      icon={tool.icon}
      label={tool.label}
    />
  )
}

export type PaneActions = {
  onAdd: (item: SidebarTabItem) => void
  /** Close tabs. With `keep`, the pane then shows that tab. */
  onClose: (items: Array<SidebarTabItem>, keep?: SidebarTabItem) => void
  onMoveToNextPane?: (item: SidebarTabItem) => void
  onOpenFileDialog: () => void
  onPin: (item: SidebarTabItem) => void
  onReveal: (path: string) => void
  onSelect: (item: SidebarTabItem) => void
  onSplit: (item: SidebarTabItem, side: PaneSide) => void
  /** Whether a split at this side keeps the least size of a pane. */
  canSplit: (item: SidebarTabItem, side: PaneSide) => boolean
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
  item: SidebarTabItem
  pane: LayoutPane
}) {
  const { isDragging, listeners, over, setNodeRef, transform, transition } =
    useSortable({ id: item })
  const [splits, setSplits] = React.useState({ right: false, bottom: false })
  const index = pane.tabs.indexOf(item)
  const others = pane.tabs.filter((tab) => tab !== item && canCloseTab(tab))
  const toRight = pane.tabs.slice(index + 1).filter(canCloseTab)
  const all = pane.tabs.filter(canCloseTab)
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
        {canCloseTab(item) ? (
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
        <ContextMenuItem
          disabled={all.length === 0}
          onClick={() => actions.onClose(all)}
        >
          Close all
        </ContextMenuItem>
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

/** The tabs of a pane, and its "+" button. */
export function PaneTabStrip({
  actions,
  addableTabs,
  className,
  context,
  drop,
  pane,
  ...rootProps
}: {
  actions: PaneActions
  addableTabs: ReadonlyArray<AddableTab>
  context: TabViewContext
  /** Where a dragged tab of another pane would land in this strip. */
  drop?: { before?: SidebarTabItem }
  pane: LayoutPane
} & Omit<React.ComponentProps<"div">, "children" | "ref">) {
  const {
    element,
    hidesEnd: stripHidesTabs,
    ref: stripRef,
  } = useScrollEndHidden()

  // A tab that starts to show is in view, also in a narrow pane.
  React.useEffect(() => {
    const tab = [
      ...(element?.querySelectorAll<HTMLElement>("[data-tab-item]") ?? []),
    ].find((candidate) => candidate.dataset.tabItem === pane.shown)
    if (element && tab) revealTabInRow(tab, element)
  }, [element, pane.shown])

  return (
    <div
      {...rootProps}
      ref={stripRef}
      data-pane-strip={pane.id}
      className={cn(
        "flex h-12 shrink-0 items-center gap-2 overflow-x-auto border-b border-border/70 bg-background px-2 select-none",
        className
      )}
    >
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
      {/* The "+" sticks to the right end, in a backing that reaches the
          strip's edge, and the tabs fade out under a gradient at its left,
          so no tab shows beside or behind it. A sticky inset counts from
          inside the strip's padding, so the backing sticks at -right-2 to
          cover the padding too. */}
      <div
        data-fade={stripHidesTabs ? "" : undefined}
        className="sticky -right-2 -mr-2 flex shrink-0 items-center self-stretch bg-background pr-2 pl-1 before:pointer-events-none before:absolute before:inset-y-0 before:right-full before:w-8 before:bg-linear-to-l before:from-background before:to-transparent before:opacity-0 before:transition-opacity data-[fade]:before:opacity-100"
      >
        <AddTabButton
          onAdd={actions.onAdd}
          onOpenFileDialog={actions.onOpenFileDialog}
          tabs={addableTabs}
        />
      </div>
    </div>
  )
}

/**
 * Whether a sideways scroller hides content past its right end: it
 * overflows and is not scrolled to the end.
 */
function useScrollEndHidden() {
  const [element, setElement] = React.useState<HTMLElement | null>(null)
  const [hidesEnd, setHidesEnd] = React.useState(false)
  React.useLayoutEffect(() => {
    if (!element) return
    const update = () =>
      setHidesEnd(
        element.scrollLeft + element.clientWidth < element.scrollWidth - 1
      )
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
  return { element, ref: setElement, hidesEnd }
}
