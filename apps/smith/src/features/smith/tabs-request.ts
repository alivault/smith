/**
 * An agent asks for a change of the tabs and panes beside its conversation
 * (the `tabs` tool; server: `services/window-tabs.ts`). Pure: the changes
 * give a new layout, with the same functions as the drags and shortcuts of
 * the user, and the layout as text for the agent.
 */
import {
  ALL_PANES,
  canSplitWithTab,
  clampDividerDelta,
  closeTabs,
  expandPane,
  fitLayout,
  layoutPanes,
  moveTab,
  openSidePane,
  openTab,
  openTabWithRoom,
  paneOfItem,
  pixelsOf,
  placeLayout,
  resizePanes,
  selectTab,
  shrinkPane,
  splitWithTab,
  visibleLayout,
  type LayoutNode,
  type LayoutPane,
  type PaneSide,
  type SidebarLayout,
  type Size,
  type SplitDirection,
} from "@/features/smith/right-sidebar-layout"
import {
  documentIdOfTabRowItem,
  filePathOfTabRowItem,
  fileTabRowItem,
  sidebarDocumentId,
  type SidebarTabItem,
  type TabRowItem,
} from "@/features/smith/tab-row"

export type TabsChange = {
  action: "open" | "close" | "expand" | "restore" | "resize"
  tab?: string
  /** The file that `tab` names, when the server found one. */
  file?: string
  side?: "left" | "right" | "above" | "below"
  /** A tab of the pane to split, or "all". */
  of?: string
  with?: string
  before?: string
  /** Percent of the whole area. */
  width?: number
  height?: number
}

/** A tool or a plugin tab that can open now. */
export type OpenableTab = {
  item: SidebarTabItem
  label: string
  keywords?: ReadonlyArray<string>
}

export type TabsWindow = {
  /** The size of all panes on the screen. */
  area: Size
  openable: ReadonlyArray<OpenableTab>
  isVisible: (item: SidebarTabItem, shown: boolean) => boolean
  hasUnsavedEdits: (path: string) => boolean
  /** The tabs that open beside a conversation that never had one. */
  defaults: ReadonlyArray<SidebarTabItem>
}

const SIDES = {
  left: "left",
  right: "right",
  above: "top",
  below: "bottom",
} satisfies Record<NonNullable<TabsChange["side"]>, PaneSide>

// Names.

/** The name of a tab for the agent; `findTab` finds the tab by it. */
export function tabNameOf(
  item: TabRowItem,
  openable: ReadonlyArray<OpenableTab>,
  layout: SidebarLayout
): string {
  const path = filePathOfTabRowItem(item)
  if (path) return path
  const documentId = documentIdOfTabRowItem(item)
  const document = layout.documents.find(
    (other) => sidebarDocumentId(other) === documentId
  )
  if (document) return document.title
  const tab = openable.find((other) => other.item === item)
  return tab ? tab.label.toLowerCase() : lastPart(item)
}

/** `plugin:git:changes` is also "changes". */
function lastPart(item: string) {
  return item.split(":").at(-1) ?? item
}

/** The tab with this name, open or not; of a file, only an open one. */
export function findTab(
  name: string,
  { openable }: Pick<TabsWindow, "openable">,
  layout: SidebarLayout
): TabRowItem | undefined {
  const wanted = name.trim().toLowerCase()
  if (wanted === "conversation" || wanted === "chat") return "conversation"
  const open = layoutPanes(layout.root).flatMap(({ tabs }) => tabs)
  const items = [...openable.map(({ item }) => item), ...open]
  const only = (matches: (item: TabRowItem) => boolean) => {
    const found = [...new Set(items.filter(matches))]
    return found.length === 1 ? found[0] : undefined
  }
  return (
    items.find(
      (item) => tabNameOf(item, openable, layout).toLowerCase() === wanted
    ) ??
    items.find((item) => item.toLowerCase() === wanted) ??
    only((item) => !isFile(item) && lastPart(item).toLowerCase() === wanted) ??
    only((item) =>
      filePathOfTabRowItem(item).toLowerCase().endsWith(`/${wanted}`)
    ) ??
    openable.find(({ keywords }) => keywords?.includes(wanted))?.item
  )
}

function isFile(item: TabRowItem) {
  return filePathOfTabRowItem(item) !== ""
}

// Changes.

/** The layout after all changes. Throws when one of them is not possible. */
export function applyTabsChanges(
  layout: SidebarLayout,
  changes: ReadonlyArray<TabsChange>,
  window: TabsWindow
): SidebarLayout {
  return changes.reduce((current, change, index) => {
    try {
      return applyChange(current, change, window)
    } catch (error) {
      const place = changes.length > 1 ? `Change ${index + 1}, ` : ""
      const what = [change.action, change.tab].filter(Boolean).join(" ")
      throw new Error(
        `${place}${what}: ${error instanceof Error ? error.message : String(error)} Nothing changed.`,
        { cause: error }
      )
    }
  }, layout)
}

function applyChange(
  layout: SidebarLayout,
  change: TabsChange,
  window: TabsWindow
): SidebarLayout {
  const visible = () => visibleLayout(layout, window.isVisible)
  if (change.action === "restore") {
    const { root } = visible()
    return root.type === "pane" && root.tabs.length === 1
      ? openSidePane(
          layout,
          (item) => window.isVisible(item, false),
          window.defaults,
          window.area.width
        )
      : shrinkPane(layout)
  }

  if (!change.tab) throw new Error("tab is missing.")
  if (change.action === "open") return openChange(layout, change, window)

  const item = openTabNamed(change.tab, window, layout)
  switch (change.action) {
    case "close": {
      if (item === "conversation")
        throw new Error("the conversation cannot close.")
      if (window.hasUnsavedEdits(filePathOfTabRowItem(item)))
        throw new Error(
          "the file has unsaved changes of the user, who must save or discard them."
        )
      return closeTabs(layout, [item])
    }
    case "expand": {
      const next = selectTab(layout, item)
      return expandPane(next, paneOfItem(next, item)?.id ?? "")
    }
    case "resize":
      return resizeTab(shrinkPane(layout), item, change, window)
  }
}

/** An open tab that can show. */
function openTabNamed(name: string, window: TabsWindow, layout: SidebarLayout) {
  const item = findTab(name, window, layout)
  if (!item || !paneOfItem(visibleLayout(layout, window.isVisible), item))
    throw new Error(`the tab "${name}" is not open.`)
  return item
}

function openChange(
  layout: SidebarLayout,
  { before, file, of, side, tab = "", with: beside }: TabsChange,
  window: TabsWindow
): SidebarLayout {
  const { area } = window
  const item =
    findTab(tab, window, layout) ?? (file ? fileTabRowItem(file) : undefined)
  if (!item)
    throw new Error("there is no tab with this name, and no file to open.")
  if (side && (beside || before))
    throw new Error("use side, or with and before, not both.")
  if (of && !side) throw new Error("of needs a side.")

  let next = openAt(layout, item, area, side !== undefined)
  const visible = visibleLayout(next, window.isVisible)
  if (!paneOfItem(visible, item)) throw new Error("this tab cannot show now.")

  if (side) {
    const all = of?.trim().toLowerCase() === ALL_PANES
    const other = all ? undefined : (of ?? "conversation")
    const target = other ? openTabNamed(other, window, next) : undefined
    if (target === item)
      throw new Error("side needs another tab in of, or all.")
    const paneId = target ? paneOfItem(visible, target)!.id : ALL_PANES
    if (!isAtSide(visible.root, item, paneId, SIDES[side])) {
      if (!canSplitWithTab(visible, item, paneId, SIDES[side], area))
        throw new Error(
          "there is not enough space there: a pane needs 220 × 160 px, and the conversation 440 × 280 px."
        )
      next = splitWithTab(next, item, paneId, SIDES[side], area)
    }
  } else if (beside || before) {
    const mark = before ? openTabNamed(before, window, next) : undefined
    const target = beside ? openTabNamed(beside, window, next) : mark!
    const pane = paneOfItem(next, target)!
    if (mark && !pane.tabs.includes(mark))
      throw new Error("the tabs of with and before are in two panes.")
    // Without `before`, a tab that is in the pane keeps its place.
    if (mark || !pane.tabs.includes(item))
      next = moveTab(next, item, pane.id, area, mark)
  }
  return selectTab(next, item)
}

function openAt(
  layout: SidebarLayout,
  item: TabRowItem,
  area: Size,
  splits: boolean
) {
  if (item === "conversation") return layout
  const options = { pin: true }
  const opened = openTab(layout, item, options)
  // The pane that the tab goes away from again must not get wider for it.
  return splits && paneOfItem(opened, item)!.tabs.length > 1
    ? opened
    : openTabWithRoom(layout, item, area.width, options)
}

/**
 * The tab has a pane of its own, at this side of the other pane already, also
 * with more panes above or below it. For all panes, it has the whole side.
 */
function isAtSide(
  root: LayoutNode,
  item: TabRowItem,
  paneId: string,
  side: PaneSide
): boolean {
  if (root.type === "pane") return false
  const { children } = root
  const direction = side === "left" || side === "right" ? "row" : "column"
  const first = side === "left" || side === "top"
  const isOwn = (pane: LayoutPane) =>
    pane.tabs.length === 1 && pane.shown === item
  if (paneId === ALL_PANES) {
    const edge = children.at(first ? 0 : -1)
    return root.direction === direction && edge?.type === "pane" && isOwn(edge)
  }
  const target = children.findIndex((child) => child.id === paneId)
  if (target < 0)
    return children.some((child) => isAtSide(child, item, paneId, side))
  const beside = children[target + (first ? -1 : 1)]
  return (
    root.direction === direction &&
    beside !== undefined &&
    layoutPanes(beside).some(isOwn)
  )
}

function hasPane(node: LayoutNode, paneId: string) {
  return layoutPanes(node).some(({ id }) => id === paneId)
}

/** The innermost split in this direction that has the pane. */
function splitAround(
  node: LayoutNode,
  paneId: string,
  direction: SplitDirection
): { children: Array<LayoutNode>; index: number } | undefined {
  if (node.type === "pane") return undefined
  const index = node.children.findIndex((child) => hasPane(child, paneId))
  if (index < 0) return undefined
  return (
    splitAround(node.children[index], paneId, direction) ??
    (node.direction === direction
      ? { children: node.children, index }
      : undefined)
  )
}

function resizeTab(
  layout: SidebarLayout,
  item: TabRowItem,
  change: TabsChange,
  window: TabsWindow
): SidebarLayout {
  const { area } = window
  if (!change.width && !change.height)
    throw new Error("width or height is missing.")
  const resizeIn = (
    layout: SidebarLayout,
    extent: "width" | "height",
    percent: number | undefined
  ) => {
    if (!percent) return layout
    const { root } = visibleLayout(layout, window.isVisible)
    const pane = paneOfItem({ ...layout, root }, item)!
    const split = splitAround(
      root,
      pane.id,
      extent === "width" ? "row" : "column"
    )
    if (!split) throw new Error(`its pane has the whole ${extent}.`)
    const { children, index } = split
    const hasConversation = (at: number) =>
      layoutPanes(children[at]).some(({ tabs }) =>
        tabs.includes("conversation")
      )
    // The conversation gives and takes the space, when it is next to the
    // pane; the other neighbour gives what is missing then.
    return [index + 1, index - 1]
      .filter((at) => children[at])
      .sort(
        (left, right) =>
          Number(hasConversation(right)) - Number(hasConversation(left))
      )
      .reduce((current, other) => {
        const visible = visibleLayout(current, window.isVisible)
        const placed = placeLayout(fitLayout(visible, area))
        const [before, after] = other > index ? [index, other] : [other, index]
        const divider = placed.dividers.find(
          ({ afterId, beforeId }) =>
            beforeId === children[before].id && afterId === children[after].id
        )
        const rect = placed.panes.find(
          (entry) => entry.pane.id === pane.id
        )?.rect
        if (!divider || !rect) return current
        const more =
          (area[extent] * percent) / 100 - pixelsOf(rect, area)[extent]
        if (Math.abs(more) < 1) return current
        const delta = clampDividerDelta(
          visible,
          divider,
          other > index ? more : -more,
          area
        )
        return resizePanes(current, divider, delta, area)
      }, layout)
  }
  return resizeIn(
    resizeIn(layout, "width", change.width),
    "height",
    change.height
  )
}

// The text for the agent.

/** The panes with their tabs and sizes, and what else can open. */
export function describeTabs(
  layout: SidebarLayout,
  window: Pick<TabsWindow, "area" | "isVisible" | "openable">,
  /** The panes on the screen: a small window shows only one. */
  onScreen: ReadonlyArray<LayoutPane>
): string {
  const { area, openable } = window
  const visible = visibleLayout(layout, window.isVisible)
  const rects = new Map(
    placeLayout(fitLayout(visible, area)).panes.map(({ pane, rect }) => [
      pane.id,
      pixelsOf(rect, area),
    ])
  )
  const nameOf = (item: TabRowItem) => tabNameOf(item, openable, visible)
  const lines: Array<string> = []
  const visit = (node: LayoutNode, indent: string) => {
    if (node.type === "split") {
      lines.push(
        `${indent}- ${node.direction === "row" ? "side by side, from the left" : "one above the other, from the top"}:`
      )
      for (const child of node.children) visit(child, `${indent}  `)
      return
    }
    const rect = rects.get(node.id)
    const tabs = node.tabs.map(
      (item) => `${nameOf(item)}${item === node.shown ? "*" : ""}`
    )
    const size = rect
      ? ` (${Math.round(rect.width)} × ${Math.round(rect.height)} px)`
      : ""
    lines.push(`${indent}- ${tabs.join(", ")}${size}`)
  }
  visit(visible.root, "")
  const panes = layoutPanes(visible.root)
  const open = panes.flatMap(({ tabs }) => tabs)
  const more = openable.filter(({ item }) => !open.includes(item))
  return [
    `Panes, with their tabs (* the tab that a pane shows); the whole area is ${Math.round(area.width)} × ${Math.round(area.height)} px:`,
    ...lines,
    onScreen.length < panes.length
      ? `Now only the pane with ${onScreen.map(({ shown }) => nameOf(shown)).join(", ")} is on the screen${layout.expanded ? "; restore shows all" : ": the window is too narrow for all"}.`
      : "",
    more.length > 0
      ? `Can also open: ${more.map(({ item }) => nameOf(item)).join(", ")}, and files by path.`
      : "",
  ]
    .filter(Boolean)
    .join("\n")
}
