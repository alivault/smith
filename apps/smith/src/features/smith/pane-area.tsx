/**
 * The area to the right of the agent list on the desktop: panes with tabs
 * (right-sidebar-layout.ts), with the conversation in one of them.
 *
 * The conversation and the bodies of the tools are children of the area,
 * each placed by the rectangle of its pane. So a tab that moves keeps its
 * DOM nodes: the conversation keeps its scroll position, its draft and its
 * open rows. It comes as a prop, so no change of the panes renders it. A
 * pane or a tab that hides it leaves it in place with `visibility`: it keeps
 * its size, so it follows the end of an answer as if it showed, and it shows
 * again without a new layout of its rows.
 *
 * The code of the tools loads when one first shows (right-sidebar.tsx).
 */
import * as React from "react"
import { flushSync } from "react-dom"
import {
  closestCenter,
  DndContext,
  type CollisionDetection,
  type DragEndEvent,
} from "@dnd-kit/core"
import { arrayMove } from "@dnd-kit/sortable"

import { useLatestRef } from "@/features/smith/app-shell-common"
import { useDragSensors } from "@/features/smith/drag-sensors"
import { ConversationReadPosition } from "@/features/smith/conversation-read-position"
import { usePaneMotion, type ScenePart } from "@/features/smith/pane-motion"
import {
  ConversationRowProvider,
  type PaneRow,
} from "@/features/smith/pane-row"
import { slideTabs } from "@/features/smith/tab-motion"
import {
  applyTabsChanges,
  describeTabs,
  type TabsChange,
  type TabsWindow,
} from "@/features/smith/tabs-request"
import type { DesktopSidebarProps } from "@/features/smith/right-sidebar"
import {
  adjacentTab,
  besideConversation,
  clampDividerDelta,
  dropTargetAt,
  expandPane,
  fitLayout,
  focusedPane,
  focusPane,
  moveTab,
  nextPane,
  openSidePane,
  paneOfItem,
  panesByFocus,
  PANE_STRIP_HEIGHT,
  pixelsOf,
  placeLayout,
  resizePanes,
  selectTab,
  showConversationAlone,
  shownPanes,
  shrinkPane,
  splitWithTab,
  stepOfShownTab,
  tabToClose,
  visibleLayout,
  WHOLE_AREA,
  type DropTarget,
  type LayoutDivider,
  type LayoutPane,
  type LayoutRect,
  type SidebarLayout,
  type Size,
} from "@/features/smith/right-sidebar-layout"
import {
  changeLayout,
  showPanes,
  type DesktopSidebarStore,
} from "@/features/smith/right-sidebar-layout-state"
import { PaneDivider } from "@/features/smith/right-sidebar-pane-divider"
import { normalizeCwd } from "@/features/smith/right-sidebar-shared"
import {
  TOOL_TABS,
  useSidebarTabSupport,
  type SidebarTabSupport,
  type ToolTab,
} from "@/features/smith/right-sidebar-tabs"
import { leadingPluginTabIds } from "@/features/smith/plugins/registry"
import { isPluginRightSidebarTab } from "@/features/smith/right-sidebar-types"
import {
  documentIdOfTabRowItem,
  type SidebarTabItem,
  type TabRowItem,
} from "@/features/smith/tab-row"
import { useSelector } from "@/features/smith/tanstack-store-utils"
import {
  focusShellSide,
  getShellLayout,
  updateShellLayout,
  useShellLayout,
} from "@/hooks/use-shell-layout"
import { cn } from "@/lib/utils"

export type PlacedPane = {
  pane: LayoutPane
  rect: LayoutRect
  /** Not while another pane shows alone. */
  onScreen: boolean
  /** A lone conversation has its header as its row. */
  hasStrip: boolean
  row: PaneRow
}

/** Where a dragged tab lands. */
export type PaneDrop =
  | Exclude<DropTarget, { type: "strip" }>
  | { type: "strip"; paneId: string; before?: TabRowItem }

export type PaneAreaHandle = {
  /** Hide the panes beside the conversation, or show them again. */
  toggleSidePanes: () => void
  /** Show the pane with the focus alone, or show all panes again. */
  toggleFocusedPane: () => void
  /**
   * Show the next (1) or previous (-1) tab of the pane that the user used
   * last. Gives the tab, or undefined when no pane has another one.
   */
  showAdjacentTab: (offset: -1 | 1) => TabRowItem | undefined
  /**
   * Move that tab one place in its pane. False when no pane has more than
   * one tab.
   */
  moveShownTab: (offset: -1 | 1) => boolean
  /** The shown tab of that pane, when it can close. */
  tabToClose: () => SidebarTabItem | undefined
  /**
   * Change the tabs for an agent, and give the new layout as text. Throws,
   * and changes nothing, when one of the changes is not possible.
   */
  arrangeTabs: (
    changes: ReadonlyArray<TabsChange>,
    options: Pick<TabsWindow, "hasUnsavedEdits" | "openable">
  ) => string
}

/** Whether a tab of the layout can show now. */
function isTabVisible(
  support: SidebarTabSupport,
  item: SidebarTabItem,
  shown: boolean
) {
  if (isPluginRightSidebarTab(item))
    return support.plugins.some((tab) => tab.id === item)
  const kind = documentIdOfTabRowItem(item).split(":")[0]
  if (kind) return support.documentKinds.has(kind)
  if (!(item in TOOL_TABS)) return true
  // The view of a shown tool tells why it has nothing to show. The terminal
  // has no such view.
  return support.tools[item as ToolTab] || (shown && item !== "terminal")
}

/**
 * The place of a part of a pane, inside its divider lines, from `top` pixels
 * below its top edge. Without a height, it reaches the bottom edge.
 */
export function placeOf(
  { x, y, width, height }: LayoutRect,
  top: number,
  fixedHeight?: number
): React.CSSProperties {
  const line = (at: LayoutRect["x"]) => (at.part !== 0 || at.px > 0 ? 1 : 0)
  const left = line(x)
  const above = line(y) + top
  const css = (part: number, pixels: number) =>
    `calc(${part * 100}% + ${pixels}px)`
  const rest = (start: LayoutRect["x"], length: LayoutRect["x"]) =>
    css(1 - start.part - length.part, -start.px - length.px)
  // The edges, and not the width: pane-motion.ts moves each of them.
  return {
    left: css(x.part, x.px + left),
    right: rest(x, width),
    top: css(y.part, y.px + above),
    ...(fixedHeight ? { height: fixedHeight } : { bottom: rest(y, height) }),
  }
}

/** Use of a pane, with the pointer or the keyboard, focuses it. */
export function usePaneFocus(store: DesktopSidebarStore) {
  return (paneId: string) => {
    // A dialog that a pane opened is not inside its element.
    const onUse = (event: React.SyntheticEvent<HTMLElement>) => {
      if (event.currentTarget.contains(event.target as Node))
        changeLayout(store, (current) => focusPane(current, paneId))
    }
    return { onFocusCapture: onUse, onPointerDownCapture: onUse }
  }
}

/** The height of an element, kept current. */
function useHeight(ref: React.RefObject<HTMLElement | null>) {
  const [height, setHeight] = React.useState(() => window.innerHeight)
  React.useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    setHeight(element.clientHeight)
    const observer = new ResizeObserver(() => setHeight(element.clientHeight))
    observer.observe(element)
    return () => observer.disconnect()
  }, [ref])
  return height
}

/**
 * An iframe takes the events of a drag that goes over it. So while a pointer
 * is down in the area, its iframes do not get the pointer.
 */
function releaseIframes(area: HTMLElement) {
  const frames = [...area.querySelectorAll("iframe")]
  if (frames.length === 0) return
  for (const frame of frames) frame.style.pointerEvents = "none"
  const end = new AbortController()
  for (const type of ["pointerup", "pointercancel", "blur"])
    window.addEventListener(
      type,
      () => {
        end.abort()
        for (const frame of frames) frame.style.pointerEvents = ""
      },
      { capture: true, signal: end.signal }
    )
}

export function PaneArea({
  conversation,
  ref,
  Tools,
  routeAgentId,
  ...tools
}: Omit<DesktopSidebarProps, "settled"> & {
  conversation: React.ReactNode
  ref: React.Ref<PaneAreaHandle>
  /** `RightSidebar`, lazy. */
  Tools: React.ComponentType<
    React.ComponentProps<
      typeof import("@/features/smith/right-sidebar").RightSidebar
    >
  >
  /** The agent that the user selected; the layout is this agent's. */
  routeAgentId: string | undefined
}) {
  const { agentId, cwd, store, viewerContextId } = tools
  const layout = useSelector(store, (state) => state.layout)
  const change = (next: (layout: SidebarLayout) => SidebarLayout) =>
    changeLayout(store, next)
  const areaRef = React.useRef<HTMLDivElement>(null)

  // The panes on the screen.
  const [toolsShown, setToolsShown] = React.useState(false)
  const support = useSidebarTabSupport({
    active: toolsShown,
    agentId,
    cwd: normalizeCwd(cwd),
    viewerContextId,
  })
  const visible = visibleLayout(layout, (item, shown) =>
    isTabVisible(support, item, shown)
  )
  // A line that the pointer drags changes the layout at the end only.
  const [resizing, setResizing] = React.useState<{
    divider: LayoutDivider
    delta: number
  } | null>(null)
  const area: Size = {
    width: useShellLayout((shell) => shell.panesWidth),
    height: useHeight(areaRef),
  }
  const sized = resizing
    ? resizePanes(visible, resizing.divider, resizing.delta, area)
    : visible
  const several = visible.root.type === "split" && !visible.expanded
  const beside = besideConversation(sized.root)
  React.useLayoutEffect(() => {
    updateShellLayout({
      rightOpen: several,
      rightWidth: beside.chosen,
      rightMinWidth: beside.least,
    })
  }, [beside.chosen, beside.least, several])
  const fits = useShellLayout((shell) => shell.rightShown)
  const placed = placeLayout(fitLayout(sized, area))
  const onScreen = shownPanes(visible, fits).map((pane) => pane.id)
  const alone = onScreen.length === 1

  const showOthers = () => {
    if (visible.expanded) {
      showPanes(store, shrinkPane)
      return
    }
    // The window is too narrow. The left sidebar gives its space; without
    // enough of it, the next pane shows.
    focusShellSide("right")
    const next = nextPane(visible, onScreen[0])
    if (!getShellLayout().rightShown && next)
      change((current) => focusPane(current, next.id))
  }
  // One plugin tab, or the tool that is always there.
  const sideDefaults = (): Array<SidebarTabItem> => [
    leadingPluginTabIds().find((id) => isTabVisible(support, id, false)) ??
      "files",
  ]
  const openSide = () =>
    showPanes(store, (current) =>
      openSidePane(
        current,
        (item) => isTabVisible(support, item, false),
        sideDefaults(),
        getShellLayout().panesWidth
      )
    )
  const isLone = visible.root.type === "pane"
  const viewOf = (pane: LayoutPane): PaneRow["view"] =>
    isLone
      ? pane.tabs.length === 1
        ? "open"
        : undefined
      : alone
        ? "minimize"
        : "maximize"
  const setView = (view: PaneRow["view"], paneId: string) => {
    if (view === "open") openSide()
    else if (view === "minimize") showOthers()
    else if (view === "maximize")
      showPanes(store, (current) => expandPane(current, paneId))
  }
  const usedPanes = () =>
    panesByFocus(visible).filter((pane) => onScreen.includes(pane.id))
  React.useImperativeHandle(ref, () => ({
    toggleSidePanes: () => {
      const [pane] = shownPanes(visible, fits)
      if (alone && viewOf(pane)) setView(viewOf(pane), pane.id)
      else showPanes(store, showConversationAlone)
    },
    toggleFocusedPane: () => {
      const pane = focusedPane(visible)
      setView(viewOf(pane), pane.id)
    },
    showAdjacentTab: (offset) => {
      const item = adjacentTab(usedPanes(), offset)
      if (item) change((current) => selectTab(current, item))
      return item
    },
    moveShownTab: (offset) => {
      const step = stepOfShownTab(usedPanes(), offset)
      if (!step) return usedPanes().some(({ tabs }) => tabs.length > 1)
      const { item, paneId, before } = step
      const move = () =>
        flushSync(() =>
          change((current) => moveTab(current, item, paneId, area, before))
        )
      const strip = areaRef.current?.querySelector<HTMLElement>(
        `[data-pane-strip="${paneId}"] [data-pane-tabs]`
      )
      if (strip) slideTabs(strip, item, move)
      else move()
      return true
    },
    tabToClose: () => tabToClose(usedPanes()),
    arrangeTabs: (changes, { hasUnsavedEdits, openable }) => {
      const target: TabsWindow = {
        area,
        defaults: sideDefaults(),
        hasUnsavedEdits,
        // The tools have not asked yet what they can show while they are
        // hidden (`support`).
        isVisible: (item, shown) =>
          openable.some((tab) => tab.item === item) ||
          isTabVisible(support, item, shown),
        openable,
      }
      const before = store.state.layout
      const next = applyTabsChanges(before, changes, target)
      if (next !== before) flushSync(() => showPanes(store, () => next))
      const { panesWidth, rightShown } = getShellLayout()
      const after = store.state.layout
      return describeTabs(
        after,
        { ...target, area: { ...area, width: panesWidth } },
        shownPanes(visibleLayout(after, target.isVisible), rightShown)
      )
    },
  }))

  const panes: Array<PlacedPane> = placed.panes.map(({ pane, rect }) => {
    const isOn = onScreen.includes(pane.id)
    const shownRect = isOn && alone ? WHOLE_AREA : rect
    const { x, y } = pixelsOf(shownRect, area)
    const view = viewOf(pane)
    const main = pane.tabs.includes("conversation")
    return {
      pane,
      rect: shownRect,
      onScreen: isOn,
      hasStrip: !main || pane.tabs.length > 1,
      row: {
        corner: isOn && x === 0 && y === 0,
        view,
        main,
        onView: () => setView(view, pane.id),
      },
    }
  })
  const main = panes.find(({ row }) => row.main) ?? panes[0]
  const scene = {
    alone: alone ? onScreen[0] : undefined,
    area,
    parts: new Map<string, ScenePart>([
      ...placed.panes.map(({ pane, rect }): [string, ScenePart] => [
        pane.id,
        { split: pixelsOf(rect, area), onScreen: onScreen.includes(pane.id) },
      ]),
      ...placed.dividers.map(
        ({
          afterId,
          beforeId,
          direction,
          x,
          y,
          length,
        }): [string, ScenePart] => {
          const none = { part: 0, px: 0 }
          const [width, height] =
            direction === "row" ? [none, length] : [length, none]
          return [
            `${beforeId}:${afterId}`,
            {
              split: pixelsOf({ x, y, width, height }, area),
              onScreen: !alone,
            },
          ]
        }
      ),
    ]),
  }
  usePaneMotion(areaRef, {
    agentId: routeAgentId,
    layout,
    resizing: resizing !== null,
    scene,
  })
  // The header of the conversation takes this from a context. The same object
  // while a handle moves, so that the move does not render the conversation.
  const setViewRef = useLatestRef(setView)
  const mainId = main.pane.id
  const { corner, view: mainView } = main.row
  const mainRow = React.useMemo<PaneRow>(
    () => ({
      corner,
      view: mainView,
      main: true,
      onView: () => setViewRef.current(mainView, mainId),
    }),
    [corner, mainId, mainView, setViewRef]
  )
  const mainShown = main.onScreen && main.pane.shown === "conversation"
  const focusOnUse = usePaneFocus(store)

  const needsTools = panes.some((entry) => entry.onScreen && entry.hasStrip)
  if (needsTools !== toolsShown) setToolsShown(needsTools)
  const [mounted, setMounted] = React.useState(needsTools)
  if (needsTools && !mounted) setMounted(true)

  // Drag of a tab. The browser and dnd-kit clear the selected text of the
  // page then: it comes back after the drag.
  const selectionRef = React.useRef<Array<Range>>([])
  const restoreSelection = () => {
    const ranges = selectionRef.current
    if (ranges.length === 0) return
    // dnd-kit clears each new selection until 50 ms after the drag.
    setTimeout(() => {
      const selection = window.getSelection()
      if (!selection || selection.rangeCount > 0) return
      for (const range of ranges) selection.addRange(range)
    }, 60)
  }
  const [dragItem, setDragItem] = React.useState<TabRowItem | null>(null)
  const [drop, setDrop] = React.useState<PaneDrop | null>(null)
  const dragPane = dragItem ? paneOfItem(visible, dragItem) : undefined
  const sensors = useDragSensors()
  const findStrip = (paneId: string | undefined) =>
    areaRef.current?.querySelector<HTMLElement>(
      `[data-pane-strip="${paneId}"]`
    ) ?? undefined
  const dropAt = (clientX: number, clientY: number): PaneDrop | null => {
    const rect = areaRef.current?.getBoundingClientRect()
    // A pane that shows alone has only its own strip.
    if (!rect || !dragItem || (alone && !isLone)) return null
    const target = dropTargetAt(
      visible,
      dragItem,
      { x: clientX - rect.left, y: clientY - rect.top },
      area
    )
    if (target?.type !== "strip") return target
    // Its own strip shows the drop itself (`ownStripCollision`).
    if (target.paneId === dragPane?.id) return null
    const tabs = findStrip(target.paneId)?.querySelectorAll<HTMLElement>(
      "[data-tab-item]"
    )
    const before = [...(tabs ?? [])].find((tab) => {
      const tabRect = tab.getBoundingClientRect()
      return clientX < tabRect.left + tabRect.width / 2
    })
    return {
      ...target,
      before: before?.dataset.tabItem as TabRowItem | undefined,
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
    restoreSelection()
  }
  const dropTab = ({ over }: DragEndEvent) => {
    const item = dragItem
    endDrag()
    if (!item || !dragPane) return
    if (over) {
      const from = dragPane.tabs.indexOf(item)
      const to = dragPane.tabs.indexOf(String(over.id) as TabRowItem)
      if (from === to || to < 0) return
      const before = arrayMove(dragPane.tabs, from, to)[to + 1]
      change((current) => moveTab(current, item, dragPane.id, area, before))
    } else if (drop?.type === "split") {
      change((current) =>
        splitWithTab(current, item, drop.paneId, drop.side, area)
      )
    } else if (drop && drop.paneId !== dragPane.id) {
      change((current) =>
        moveTab(
          current,
          item,
          drop.paneId,
          area,
          "before" in drop ? drop.before : undefined
        )
      )
    }
  }
  const highlight = drop && "rect" in drop ? drop.rect : null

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

  const beginResize = (divider: LayoutDivider) => {
    const { rightWidth } = getShellLayout()
    // Tools that the user makes wider get their space before the left
    // sidebar, which can then get narrower.
    if (divider.grows) focusShellSide("right")
    const growth = divider.grows
      ? getShellLayout().rightMaxWidth - rightWidth
      : 0
    return (delta: number) =>
      clampDividerDelta(visible, divider, delta, area, growth)
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-background pt-[env(safe-area-inset-top)]">
      <div
        ref={areaRef}
        data-pane-area=""
        className="relative min-h-0 flex-1 overflow-hidden"
        onPointerDownCapture={(event) => {
          releaseIframes(event.currentTarget)
          const selection = window.getSelection()
          selectionRef.current = Array.from(
            { length: selection?.rangeCount ?? 0 },
            (_, index) => selection?.getRangeAt(index).cloneRange()
          ).filter((range) => range && !range.collapsed) as Array<Range>
        }}
      >
        <DndContext
          sensors={sensors}
          collisionDetection={ownStripCollision}
          onDragStart={(event) =>
            setDragItem(String(event.active.id) as TabRowItem)
          }
          onDragCancel={endDrag}
          onDragEnd={dropTab}
        >
          <ConversationRowProvider value={main.hasStrip ? null : mainRow}>
            <div
              data-tab-body="conversation"
              data-pane-body={main.pane.id}
              data-conversation-visible={mainShown}
              className={cn(
                "absolute isolate overflow-hidden bg-background",
                !mainShown && "invisible"
              )}
              style={placeOf(main.rect, main.hasStrip ? PANE_STRIP_HEIGHT : 0)}
              {...focusOnUse(main.pane.id)}
            >
              <ConversationReadPosition
                className="size-full"
                width={pixelsOf(main.rect, area).width}
              >
                {conversation}
              </ConversationReadPosition>
            </div>
          </ConversationRowProvider>
          {/* Always in the page, also while it is empty: in WebKit, adding a
              sibling of the conversation made the browser lay out the whole
              conversation again (about 500 ms for a long one). */}
          <div className="pointer-events-none absolute inset-0 isolate">
            {mounted ? (
              <React.Suspense>
                <Tools
                  {...tools}
                  area={area}
                  drag={
                    dragItem ? { item: dragItem, pane: dragPane, drop } : null
                  }
                  panes={panes}
                  settled={agentId === routeAgentId}
                  support={support}
                  visible={visible}
                />
              </React.Suspense>
            ) : null}

            {placed.dividers.map((divider) => {
              const extent =
                divider.direction === "row" ? area.width : area.height
              const [before, after] = [divider.before, divider.after].map(
                ({ part, px }) => part * extent + px
              )
              return (
                <PaneDivider
                  // A drag ends when another agent shows.
                  key={`${routeAgentId}:${divider.beforeId}:${divider.afterId}`}
                  begin={() => beginResize(divider)}
                  divider={divider}
                  hidden={alone}
                  id={`${divider.beforeId}:${divider.afterId}`}
                  onCommit={(delta) =>
                    change((current) =>
                      resizePanes(current, divider, delta, area)
                    )
                  }
                  onDoubleClick={() =>
                    change((current) =>
                      resizePanes(
                        current,
                        divider,
                        clampDividerDelta(
                          visible,
                          divider,
                          (after - before) / 2,
                          area
                        ),
                        area
                      )
                    )
                  }
                  onPreview={(delta) =>
                    setResizing(delta === null ? null : { divider, delta })
                  }
                  share={before / (before + after)}
                />
              )
            })}

            {highlight ? (
              <div
                aria-hidden="true"
                data-drop-highlight=""
                className="absolute z-30 p-1 transition-[left,top,width,height] duration-100 ease-out motion-reduce:transition-none"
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
        </DndContext>
      </div>
    </div>
  )
}
