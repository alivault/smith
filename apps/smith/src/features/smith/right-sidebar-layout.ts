/**
 * The panes to the right of the agent list on the desktop: the conversation
 * and the tools. Plain data and pure functions.
 *
 * A layout is a tree. A split puts its children in a row or a column, with
 * a size for each child. A pane has tabs in order and shows one of them. A
 * tab is in exactly one pane, and a pane without a tab closes. The
 * conversation is a tab as the others, but it is always there, exactly
 * once: no change closes it.
 *
 * Sizes: the conversation takes the space that the others leave. In a split
 * that has the conversation, at any depth, the other children have pixels,
 * so they keep their size when the window changes, on each side of the
 * conversation and also above or below it. The number of the child with the
 * conversation is 0 and has no meaning. A split of tools only has fractions
 * (together 1), so its panes keep their proportions when it gets another
 * size. In an area that is too small, the panes with pixels get narrower on
 * the screen, down to their least size (`fitLayout`); the layout keeps the
 * sizes that the user chose. When the conversation moves, other splits have
 * it: `moveConversation` keeps what the screen shows.
 *
 * One pane can be expanded: it shows alone, and the others keep their places
 * and sizes. A change that shows a tab of another pane ends that.
 *
 * A layout keeps each tab that the user opened, also a tab that cannot show
 * now (the feature of a machine that is away, an agent tab in a draft).
 * `visibleLayout` leaves these tabs out for the screen; a change always
 * applies to the full layout. Both use the same pane and split IDs.
 */
import { leadingPluginTabIds } from "@/features/smith/plugins/registry"
import {
  currentDocuments,
  currentTabItem,
} from "@/features/smith/right-sidebar-layout-migration"
import type {
  RightSidebarPluginTabId,
  SidebarDocument,
} from "@/features/smith/right-sidebar-types"
import {
  documentIdOfTabRowItem,
  documentTabRowItem,
  filePathOfTabRowItem,
  isSidebarTabItem,
  sidebarDocumentId,
  type SidebarTabItem,
  type TabRowItem,
} from "@/features/smith/tab-row"
import { isPluginRightSidebarTab } from "@/features/smith/right-sidebar-types"
import {
  cleanFileTreeHistory,
  type FileTreeHistory,
} from "@/lib/smith/file-tree-nav"
import { SHELL_CENTER_MIN_WIDTH } from "@/hooks/use-shell-layout"

/** In the place of a pane ID: all panes together. */
export const ALL_PANES = "all"

/** The size of a new pane beside the conversation, and in bad storage. */
const DEFAULT_SIZE: Size = { width: 320, height: 240 }
const MAX_PIXELS = 8000
/** The least size of a pane, and of the pane with the conversation. */
const MIN_PANE: Size = { width: 220, height: 160 }
const MIN_CONVERSATION: Size = { width: SHELL_CENTER_MIN_WIDTH, height: 280 }
/** The height of the tab strip of a pane. */
export const PANE_STRIP_HEIGHT = 48

/** Nearer to an edge than this part of the pane, a drop splits the pane. */
const SPLIT_ZONE = 0.3
const RECENT_LIMIT = 20
const MAX_DEPTH = 12

/**
 * The place of a tool tab among the others when it opens. The leading tabs
 * of plugins go before them, and the other tabs of plugins after them.
 */
const TOOL_ORDER: ReadonlyArray<SidebarTabItem> = [
  "issues",
  "linear",
  "browser",
  "terminal",
  "files",
]

export type SplitDirection = "row" | "column"
export type PaneSide = "left" | "right" | "top" | "bottom"
export type Size = { width: number; height: number }
export type Rect = { x: number; y: number } & Size

export type LayoutPane = {
  type: "pane"
  id: string
  tabs: Array<TabRowItem>
  shown: TabRowItem
  /** The tabs that the pane showed before, newest first. */
  recent: Array<TabRowItem>
  /** The file tab that the next opened file replaces. */
  preview?: TabRowItem
  /** The file tree shows next to an open file of this pane. */
  tree?: true
  /** A file or the Browser made the pane wider (`openTabWithRoom`). */
  widened?: {
    /** The pixels before that, of the pane or of the split that has it. */
    from: number
    /** The files and the Browser that the narrow pane had already. */
    had: Array<TabRowItem>
  }
}

type LayoutSplit = {
  type: "split"
  id: string
  direction: SplitDirection
  children: Array<LayoutNode>
  /**
   * Pixels in a split that has the conversation, which takes the rest; else
   * fractions, together 1.
   */
  sizes: Array<number>
}

export type LayoutNode = LayoutPane | LayoutSplit

export type SidebarLayout = {
  root: LayoutNode
  /** The pane IDs, the last focused pane first. */
  focus: Array<string>
  /** The pane that shows alone, while there are others. */
  expanded?: string
  /** The folder of the file and document tabs. */
  cwd: string
  /** What the document tabs show. */
  documents: Array<SidebarDocument>
  /**
   * The Browser tab comes by itself when the agent has a page to show,
   * unless the user closed it. A tab that the user opened also goes to the
   * agents that inherit the layout.
   */
  browser?: "opened" | "closed"
  /** Plugin tabs are open until the user closes them. */
  closedPlugins: Array<RightSidebarPluginTabId>
  /** The folders of the file tree; null shows the agent's folder. */
  treeHistory: FileTreeHistory | null
  /** Where the pane of the Terminal was when its shortcut hid it. */
  terminalPlace?: TerminalPlace
  /** The tabs beside the conversation when the last of them closed. */
  lastSide?: { tabs: Array<SidebarTabItem>; width: number }
}

type TerminalPlace = {
  /** The pane or split that took the space. */
  besideId: string
  side: PaneSide
  /** The part of the two together. */
  share: number
  /** The pixels, beside the conversation. */
  pixels?: number
}

// Reading.

function isConversation(pane: LayoutPane) {
  return pane.tabs.includes("conversation")
}

function hasConversation(node: LayoutNode): boolean {
  return layoutPanes(node).some(isConversation)
}

export function layoutPanes(node: LayoutNode): Array<LayoutPane> {
  return node.type === "split" ? node.children.flatMap(layoutPanes) : [node]
}

function findPane(layout: SidebarLayout, paneId: string) {
  return layoutPanes(layout.root).find((pane) => pane.id === paneId)
}

export function paneOfItem(layout: SidebarLayout, item: string) {
  return layoutPanes(layout.root).find((pane) =>
    (pane.tabs as Array<string>).includes(item)
  )
}

/** The panes, the last focused pane first. */
export function panesByFocus(layout: SidebarLayout) {
  const panes = layoutPanes(layout.root)
  const focused = layout.focus.flatMap(
    (id) => panes.find((pane) => pane.id === id) ?? []
  )
  return [...focused, ...panes.filter((pane) => !focused.includes(pane))]
}

export function focusedPane(layout: SidebarLayout): LayoutPane {
  return panesByFocus(layout)[0]
}

/**
 * The panes that are on the screen. `fits`: the area has room for all of
 * them; else the pane that the user used last shows alone.
 */
export function shownPanes(
  layout: SidebarLayout,
  fits: boolean
): Array<LayoutPane> {
  const alone = layout.expanded
    ? findPane(layout, layout.expanded)
    : fits
      ? undefined
      : focusedPane(layout)
  return alone ? [alone] : layoutPanes(layout.root)
}

/** Whether a pane shows this tab. */
export function isItemShown(layout: SidebarLayout, item: string) {
  return paneOfItem(layout, item)?.shown === item
}

export function layoutFilePaths(layout: SidebarLayout) {
  return layoutPanes(layout.root).flatMap((pane) =>
    pane.tabs.map(filePathOfTabRowItem).filter(Boolean)
  )
}

/**
 * The file of the pane that the user used last, or "". A pane that shows the
 * file tree counts with the file that it showed before the tree.
 */
export function activeFileOf(layout: SidebarLayout) {
  return (
    panesByFocus(layout)
      .map(({ recent, shown }) =>
        filePathOfTabRowItem(
          (shown === "files" && recent.find(filePathOfTabRowItem)) || shown
        )
      )
      .find(Boolean) ?? ""
  )
}

/** The next pane in reading order, or undefined with one pane. */
export function nextPane(layout: SidebarLayout, paneId: string) {
  const panes = layoutPanes(layout.root)
  if (panes.length < 2) return undefined
  const index = panes.findIndex((pane) => pane.id === paneId)
  return panes[(index + 1) % panes.length]
}

/** A file or a document of a plugin: a tab of the agent's folder, not a tool. */
export function isDocument(item: TabRowItem) {
  return item.startsWith("file:") || item.startsWith("document:")
}

// Building.

function newPane(id: string, tabs: Array<TabRowItem>): LayoutPane {
  return { type: "pane", id, tabs, shown: tabs[0], recent: [] }
}

function cleanPixels(value: unknown, fallback: number) {
  return typeof value === "number" && value >= 1
    ? Math.round(Math.min(MAX_PIXELS, value))
    : fallback
}

/** The layout with a new pane at the right of all others. */
function withSidePane(
  layout: SidebarLayout,
  tabs: Array<TabRowItem>
): SidebarLayout {
  const { lastSide, ...rest } = layout
  const pane = newPane(newId("p", layout.root), tabs)
  const pixels = lastSide?.width ?? DEFAULT_SIZE.width
  return {
    ...rest,
    root: insertBeside(layout.root, layout.root.id, pane, "right", {
      share: 0.5,
      pixels,
    }),
  }
}

/** The conversation, with the tools in one pane at its right. */
export function createLayout(
  tabs: ReadonlyArray<SidebarTabItem> = [],
  shown?: SidebarTabItem,
  width = DEFAULT_SIZE.width
): SidebarLayout {
  const all = [...new Set(tabs)]
  const layout: SidebarLayout = {
    root: newPane("p0", ["conversation"]),
    focus: ["p0"],
    cwd: "",
    documents: [],
    closedPlugins: [],
    treeHistory: null,
  }
  if (all.length === 0) return layout
  const lastSide = { tabs: [], width: cleanPixels(width, DEFAULT_SIZE.width) }
  const next = withSidePane({ ...layout, lastSide }, all)
  return shown ? withPane(next, "p1", (pane) => ({ ...pane, shown })) : next
}

function nodeIds(node: LayoutNode): Array<string> {
  return node.type === "pane"
    ? [node.id]
    : [node.id, ...node.children.flatMap(nodeIds)]
}

/** An ID that no node has. The numbers of panes and splits do not repeat. */
function newId(prefix: "p" | "s", ...nodes: Array<LayoutNode>) {
  const used = nodes.flatMap(nodeIds).map((id) => Number(id.slice(1)) || 0)
  return `${prefix}${Math.max(0, ...used) + 1}`
}

export function mapPanes(
  node: LayoutNode,
  change: (pane: LayoutPane) => LayoutPane
): LayoutNode {
  if (node.type === "pane") return change(node)
  const children = node.children.map((child) => mapPanes(child, change))
  return children.every((child, index) => child === node.children[index])
    ? node
    : { ...node, children }
}

function withPane(
  layout: SidebarLayout,
  paneId: string,
  change: (pane: LayoutPane) => LayoutPane
): SidebarLayout {
  const root = mapPanes(layout.root, (pane) =>
    pane.id === paneId ? change(pane) : pane
  )
  return root === layout.root ? layout : { ...layout, root }
}

/** A split with one child is that child; a row in a row is one row. */
function simplify(node: LayoutNode): LayoutNode {
  if (node.type === "pane") return node
  const children: Array<LayoutNode> = []
  const sizes: Array<number> = []
  const pixels = hasConversation(node)
  node.children.forEach((child, index) => {
    const next = simplify(child)
    if (next.type === "split" && next.direction === node.direction) {
      children.push(...next.children)
      // Two splits with the conversation both have pixels.
      const factor = hasConversation(next) ? 1 : node.sizes[index]
      const parts = next.sizes.map((size) => size * factor)
      sizes.push(...(pixels ? parts.map(Math.round) : parts))
    } else {
      children.push(next)
      sizes.push(node.sizes[index])
    }
  })
  return children.length === 1 ? children[0] : { ...node, children, sizes }
}

/**
 * The child that takes the space of the one at `index`: the one before it,
 * else the one after it. A tool goes before the conversation, which gets the
 * rest without a number.
 */
function spaceTaker(children: Array<LayoutNode | null>, index: number) {
  const before = children.findLastIndex((child, at) => child && at < index)
  const after = children.findIndex((child, at) => child && at > index)
  const [first, second] = before < 0 ? [after, before] : [before, after]
  const child = children[first]
  return second >= 0 && child && hasConversation(child) ? second : first
}

/** The tree without the panes that have no tab. A neighbour takes the space. */
function withoutEmptyPanes(node: LayoutNode): LayoutNode | null {
  if (node.type === "pane") return node.tabs.length > 0 ? node : null
  const children = node.children.map(withoutEmptyPanes)
  const sizes = [...node.sizes]
  children.forEach((child, index) => {
    if (child) return
    const taker = spaceTaker(children, index)
    if (taker >= 0) sizes[taker] += node.sizes[index]
  })
  const kept = children.flatMap((child, index) =>
    child ? [{ child, size: sizes[index] }] : []
  )
  if (kept.length === 0) return null
  const pixels = kept.some(({ child }) => hasConversation(child))
  return {
    ...node,
    children: kept.map(({ child }) => child),
    sizes: kept.map(({ child, size }) =>
      pixels && hasConversation(child) ? 0 : size
    ),
  }
}

/** The layout without the panes that have no tab. */
function collapse(layout: SidebarLayout): SidebarLayout {
  return withRoot(
    layout,
    simplify(withoutEmptyPanes(layout.root) ?? layout.root)
  )
}

/** The layout with another tree, and only the pane IDs that the tree has. */
function withRoot(layout: SidebarLayout, root: LayoutNode): SidebarLayout {
  const ids = layoutPanes(root).map((pane) => pane.id)
  const focus = layout.focus.filter((id) => ids.includes(id))
  const { expanded, ...rest } = layout
  return {
    ...rest,
    root,
    focus: focus.length > 0 ? focus : [ids[0]],
    ...(expanded && ids.length > 1 && ids.includes(expanded)
      ? { expanded }
      : {}),
  }
}

/** The size of an added node: of tools a share, beside the conversation pixels. */
type AddedSize = { share: number; pixels: number }

/** Put a node at a side of another node, with a part of its space. */
function insertBeside(
  root: LayoutNode,
  besideId: string,
  added: LayoutNode,
  side: PaneSide,
  { share, pixels }: AddedSize
): LayoutNode {
  const direction = directionOf(side)
  const first = side === "left" || side === "top"
  const pair = <T>(target: T, other: T) =>
    first ? [other, target] : [target, other]
  const id = newId("s", root, added)
  const visit = (node: LayoutNode): LayoutNode => {
    if (node.id === besideId)
      return {
        type: "split",
        id,
        direction,
        children: pair(node, added),
        sizes: hasConversation(node)
          ? pair(0, Math.round(pixels))
          : pair(1 - share, share),
      }
    if (node.type === "pane") return node
    const index = node.children.findIndex((child) => child.id === besideId)
    if (index < 0 || node.direction !== direction)
      return { ...node, children: node.children.map(visit) }
    // A pane beside another in the same row is one more pane of the row.
    const target = node.children[index]
    const size = node.sizes[index]
    const sizes = hasConversation(target)
      ? pair(0, pixels)
      : pair(size * (1 - share), size * share)
    return {
      ...node,
      children: node.children.toSpliced(index, 1, ...pair(target, added)),
      sizes: node.sizes.toSpliced(
        index,
        1,
        ...(hasConversation(node) ? sizes.map(Math.round) : sizes)
      ),
    }
  }
  return visit(root)
}

function directionOf(side: PaneSide): SplitDirection {
  return side === "left" || side === "right" ? "row" : "column"
}

function extentOf(direction: SplitDirection) {
  return direction === "row" ? "width" : "height"
}

// Tabs of one pane.

function showInPane(pane: LayoutPane, item: TabRowItem): LayoutPane {
  if (pane.shown === item || !pane.tabs.includes(item)) return pane
  return {
    ...pane,
    shown: item,
    recent: [
      pane.shown,
      ...pane.recent.filter((other) => other !== pane.shown && other !== item),
    ].slice(0, RECENT_LIMIT),
  }
}

/** The tab to show when `pane` cannot show its tab: the one before it. */
function fallbackTab(
  pane: LayoutPane,
  tabs: ReadonlyArray<TabRowItem>
): TabRowItem | undefined {
  const recent = pane.recent.find((item) => tabs.includes(item))
  if (recent) return recent
  const left = pane.tabs
    .slice(0, pane.tabs.indexOf(pane.shown))
    .findLast((item) => tabs.includes(item))
  return left ?? tabs[0]
}

function withoutTabs(
  pane: LayoutPane,
  gone: (item: TabRowItem) => boolean
): LayoutPane {
  const tabs = pane.tabs.filter((item) => !gone(item))
  if (tabs.length === pane.tabs.length) return pane
  const { preview, widened, ...rest } = pane
  return {
    ...rest,
    ...(widened
      ? { widened: { ...widened, had: widened.had.filter((i) => !gone(i)) } }
      : {}),
    tabs,
    shown: tabs.includes(pane.shown)
      ? pane.shown
      : (fallbackTab(pane, tabs) ?? pane.shown),
    recent: pane.recent.filter((item) => tabs.includes(item)),
    ...(preview && tabs.includes(preview) ? { preview } : {}),
  }
}

function withTab(
  pane: LayoutPane,
  item: TabRowItem,
  index: number
): LayoutPane {
  return { ...pane, tabs: pane.tabs.toSpliced(index, 0, item) }
}

function toolRank(item: TabRowItem) {
  if (item === "conversation") return Number.NEGATIVE_INFINITY
  if (isDocument(item)) return Number.POSITIVE_INFINITY
  if (isPluginRightSidebarTab(item)) {
    const leading = leadingPluginTabIds()
    const index = leading.indexOf(item)
    return index < 0 ? TOOL_ORDER.length : index - leading.length
  }
  return TOOL_ORDER.indexOf(item as SidebarTabItem)
}

/**
 * Where a tab goes in a pane when the user does not choose the place: after
 * the tabs that belong before it.
 */
function newTabIndex(pane: LayoutPane, item: SidebarTabItem) {
  const rank = toolRank(item)
  return pane.tabs.findLastIndex((other) => toolRank(other) <= rank) + 1
}

// Changes.

/** Focus a pane. One that an expanded pane hides shows again. */
export function focusPane(
  layout: SidebarLayout,
  paneId: string
): SidebarLayout {
  if (!findPane(layout, paneId)) return layout
  const next =
    layout.expanded && layout.expanded !== paneId ? shrinkPane(layout) : layout
  if (next.focus[0] === paneId) return next
  return {
    ...next,
    focus: [paneId, ...next.focus.filter((id) => id !== paneId)],
  }
}

/** Show a pane alone. The others keep their places. */
export function expandPane(
  layout: SidebarLayout,
  paneId: string
): SidebarLayout {
  if (layout.root.type === "pane" || !findPane(layout, paneId)) return layout
  return { ...focusPane(layout, paneId), expanded: paneId }
}

/** Show all panes again. */
export function shrinkPane(layout: SidebarLayout): SidebarLayout {
  const { expanded, ...rest } = layout
  return expanded ? rest : layout
}

/** Show the conversation, and no other pane. */
export function showConversationAlone(layout: SidebarLayout): SidebarLayout {
  const next = selectTab(layout, "conversation")
  return expandPane(next, next.focus[0])
}

/**
 * Bring back the tabs that were beside the conversation, or `defaults`.
 * `canOpen` tells whether a tab can show now.
 */
export function openSidePane(
  layout: SidebarLayout,
  canOpen: (item: SidebarTabItem) => boolean,
  defaults: ReadonlyArray<SidebarTabItem>,
  areaWidth: number
): SidebarLayout {
  const last = layout.lastSide?.tabs.filter(canOpen) ?? []
  const [first, ...others] = last.length > 0 ? last : defaults.filter(canOpen)
  if (!first) return layout
  const opened = openTabWithRoom(layout, first, areaWidth, { pin: true })
  const paneId = paneOfItem(opened, first)?.id
  return selectTab(
    others.reduce(
      (next, item) => openTab(next, item, { paneId, pin: true }),
      opened
    ),
    first
  )
}

/** Show an open tab, and focus its pane. */
export function selectTab(
  layout: SidebarLayout,
  item: TabRowItem
): SidebarLayout {
  const pane = paneOfItem(layout, item)
  if (!pane) return layout
  return focusPane(
    withPane(layout, pane.id, (current) => showInPane(current, item)),
    pane.id
  )
}

/**
 * The tab after (1) or before (-1) the shown one, round and round, in the
 * first of `panes` that has more than one tab. Give them by focus: with the
 * focus in a conversation that is alone in its pane, the tabs beside it
 * change.
 */
export function adjacentTab(
  panes: ReadonlyArray<LayoutPane>,
  offset: -1 | 1
): TabRowItem | undefined {
  const pane = panes.find(({ tabs }) => tabs.length > 1)
  if (!pane) return undefined
  const { tabs, shown } = pane
  return tabs[(tabs.indexOf(shown) + offset + tabs.length) % tabs.length]
}

/**
 * The move of the shown tab one place to the right (1) or left (-1), in the
 * same pane as `adjacentTab`; undefined at the end of the row.
 */
export function stepOfShownTab(
  panes: ReadonlyArray<LayoutPane>,
  offset: -1 | 1
): { item: TabRowItem; paneId: string; before?: TabRowItem } | undefined {
  const pane = panes.find(({ tabs }) => tabs.length > 1)
  if (!pane) return undefined
  const { id: paneId, tabs, shown: item } = pane
  const to = tabs.indexOf(item) + offset
  if (to < 0 || to >= tabs.length) return undefined
  return { item, paneId, before: tabs[offset < 0 ? to : to + 1] }
}

/**
 * The tab that the shortcut closes: the shown one in the first of `panes`,
 * by focus. A conversation that is alone in its pane does not count, as for
 * `adjacentTab`; beside other tabs it does, and then nothing closes.
 */
export function tabToClose(
  panes: ReadonlyArray<LayoutPane>
): SidebarTabItem | undefined {
  const pane = panes.find(
    ({ tabs, shown }) => tabs.length > 1 || shown !== "conversation"
  )
  return pane && pane.shown !== "conversation" ? pane.shown : undefined
}

/** Keep the preview tab of a file. */
export function pinTab(layout: SidebarLayout, item: TabRowItem): SidebarLayout {
  const pane = paneOfItem(layout, item)
  if (!pane || pane.preview !== item) return layout
  return withPane(layout, pane.id, ({ preview: _preview, ...rest }) => rest)
}

/** What the layout remembers about a tab that opens or closes. */
function markTab(
  layout: SidebarLayout,
  item: SidebarTabItem,
  state: "opened" | "closed"
): SidebarLayout {
  if (item === "browser") return { ...layout, browser: state }
  if (isPluginRightSidebarTab(item)) {
    const others = layout.closedPlugins.filter((id) => id !== item)
    return {
      ...layout,
      closedPlugins: state === "closed" ? [...others, item] : others,
    }
  }
  return layout
}

export type OpenTabOptions = {
  /** The pane for a new tab, for example of its "+" menu. */
  paneId?: string
  /** Not a preview tab. Only files have a preview tab. */
  pin?: boolean
}

/**
 * Show a tab. An open tab is selected where it is. A new file or document
 * goes to the last used pane that has one, another new tab to the last used
 * pane of tools. A tool does not go into the pane of the conversation while
 * that has no other tab: it gets a new pane at the right.
 */
export function openTab(
  layout: SidebarLayout,
  item: SidebarTabItem,
  { paneId, pin = false }: OpenTabOptions = {}
): SidebarLayout {
  if (paneOfItem(layout, item)) {
    const next = selectTab(pin ? pinTab(layout, item) : layout, item)
    return item === "browser" && next.browser !== "opened"
      ? markTab(next, item, "opened")
      : next
  }

  if (item === "terminal") layout = withoutTerminalPlace(layout)
  const preview = filePathOfTabRowItem(item) !== "" && !pin
  const panes = panesByFocus(layout)
  const target =
    (paneId ? findPane(layout, paneId) : undefined) ??
    (isDocument(item)
      ? panes.find((pane) => pane.tabs.some(isDocument))
      : undefined) ??
    panes.find((pane) => !isConversation(pane)) ??
    panes.find((pane) => pane.tabs.length > 1)
  const next = target
    ? withPane(layout, target.id, (pane) => {
        const old = preview ? pane.preview : undefined
        const index = old ? pane.tabs.indexOf(old) : newTabIndex(pane, item)
        const added = showInPane(withTab(pane, item, index), item)
        return {
          ...(old ? withoutTabs(added, (other) => other === old) : added),
          ...(preview ? { preview: item } : {}),
        }
      })
    : withSidePane(layout, [item])
  const paneOf = paneOfItem(next, item)
  if (!paneOf) return layout
  return focusPane(
    markTab(
      target || !preview
        ? next
        : withPane(next, paneOf.id, (pane) => ({ ...pane, preview: item })),
      item,
      "opened"
    ),
    paneOf.id
  )
}

/** The width for a file or a web page, when there is room for it. */
const ROOMY_WIDTH = 840

/** Whether a tab needs more width than a list. */
function isRoomy(item: TabRowItem) {
  return item === "browser" || filePathOfTabRowItem(item) !== ""
}

/**
 * Open a tab that the user asked for. A pane that starts to show a file or
 * the Browser gets wide enough for it. The space comes only from the
 * conversation, which keeps half of the area. A pane that shows one already
 * has the width that the user wants for it. The pane gets its width back when
 * they close (`withoutWideTabs`). No other change of the tabs changes a width.
 */
export function openTabWithRoom(
  layout: SidebarLayout,
  item: SidebarTabItem,
  areaWidth: number,
  options?: OpenTabOptions
): SidebarLayout {
  const next = openTab(layout, item, options)
  const pane = paneOfItem(next, item)
  if (!pane || !isRoomy(item) || next.expanded) return next
  const before = layout.expanded ? undefined : findPane(layout, pane.id)
  if (before && isRoomy(before.shown)) return next
  const { root, from } = withRoomFor(next.root, pane.id, areaWidth)
  if (from === undefined) return next
  return withPane({ ...next, root }, pane.id, (current) =>
    current.widened
      ? current
      : {
          ...current,
          widened: {
            from,
            had: current.tabs.filter((tab) => tab !== item && isRoomy(tab)),
          },
        }
  )
}

function withRoomFor(
  root: LayoutNode,
  paneId: string,
  areaWidth: number
): { root: LayoutNode; from?: number } {
  let from: number | undefined
  // The height does not change a width.
  const shown = shownNodeSizes(root, { width: areaWidth, height: MAX_PIXELS })
  const widthOf = (id: string) => shown.get(id)?.width ?? 0
  const visit = (node: LayoutNode): LayoutNode => {
    if (node.type === "pane") return node
    const index = node.children.findIndex((child) => findNode(child, paneId))
    const rest = node.children.find(hasConversation)
    const child = node.children[index]
    if (!child || !rest) return node
    if (child === rest) {
      const inner = visit(child)
      return inner === child
        ? node
        : { ...node, children: node.children.with(index, inner) }
    }
    if (node.direction === "column") return node
    const width = widthOf(child.id)
    // The pane can be a part of a split of tools.
    const wanted = (width * ROOMY_WIDTH) / widthOf(paneId)
    const free =
      widthOf(rest.id) - Math.max(leastSize(rest, "row"), areaWidth / 2)
    const more = Math.min(wanted - width, free)
    if (!(more >= 1)) return node
    from = node.sizes[index]
    return {
      ...node,
      sizes: node.sizes.with(
        index,
        Math.max(node.sizes[index], Math.round(width + more))
      ),
    }
  }
  return { root: visit(root), from }
}

/** A file or the Browser for which the pane is wide is still open. */
function needsWidth({ tabs, shown, widened }: LayoutPane) {
  return tabs.some(
    (tab) => isRoomy(tab) && (tab === shown || !widened?.had.includes(tab))
  )
}

/**
 * After tabs went, before their empty panes go: a pane that a file or the
 * Browser made wider, and that has none now, gets the width that it had
 * before ("restore", when they closed), or keeps this one ("keep", when they
 * moved to another place). "restore" also undoes what the user did to the
 * width while one of them showed.
 */
function withoutWideTabs(root: LayoutNode, width: "restore" | "keep") {
  const visit = (node: LayoutNode): LayoutNode => {
    if (node.type === "pane" || !hasConversation(node)) return node
    const sizes = [...node.sizes]
    const children = node.children.map((child, index) => {
      if (hasConversation(child)) return visit(child)
      const widened = layoutPanes(child).flatMap((pane) => pane.widened ?? [])
      if (node.direction === "column" || widened.length === 0) return child
      if (layoutPanes(child).some(needsWidth)) return child
      if (width === "restore")
        sizes[index] = Math.min(...widened.map(({ from }) => from))
      return withoutWidened(child)
    })
    return { ...node, children, sizes }
  }
  return visit(root)
}

/** The panes of a node keep the width that they have now. */
function withoutWidened(
  node: LayoutNode,
  when: (pane: LayoutPane) => boolean = () => true
) {
  return mapPanes(node, (pane) => {
    if (!pane.widened || !when(pane)) return pane
    const { widened: _widened, ...rest } = pane
    return rest
  })
}

export function openDocumentTab(
  layout: SidebarLayout,
  document: SidebarDocument,
  options?: OpenTabOptions
): SidebarLayout {
  const id = sidebarDocumentId(document)
  return openTab(
    {
      ...layout,
      documents: [
        ...layout.documents.filter((other) => sidebarDocumentId(other) !== id),
        document,
      ],
    },
    documentTabRowItem(id),
    options
  )
}

/**
 * Add a tab that comes by itself, to the pane of the first tool (Changes,
 * unless the user closed it). It does not show, and does not take the focus.
 * Without a pane for it, it waits in a pane beside the conversation, which
 * still shows alone.
 */
export function arriveTab(
  layout: SidebarLayout,
  item: SidebarTabItem
): SidebarLayout {
  if (paneOfItem(layout, item)) return layout
  const [first] = layoutPanes(layout.root)
    .flatMap((pane) => pane.tabs)
    .filter((tab) => tab !== "conversation")
    .sort((left, right) => toolRank(left) - toolRank(right))
  const target = first ? paneOfItem(layout, first) : undefined
  if (!target)
    return {
      ...withSidePane(layout, [item]),
      expanded: layoutPanes(layout.root)[0].id,
    }
  return withPane(layout, target.id, (pane) =>
    withTab(pane, item, newTabIndex(pane, item))
  )
}

/**
 * Close tabs. A pane without a tab closes too. The conversation stays, also
 * when it is one of `items`.
 */
export function closeTabs(
  layout: SidebarLayout,
  items: ReadonlyArray<TabRowItem>
): SidebarLayout {
  const gone = layoutPanes(layout.root)
    .flatMap((pane) => pane.tabs)
    .filter(
      (item): item is SidebarTabItem =>
        item !== "conversation" && items.includes(item)
    )
  if (gone.length === 0) return layout
  const root = withoutWideTabs(
    mapPanes(layout.root, (pane) =>
      withoutTabs(pane, (item) => (gone as Array<TabRowItem>).includes(item))
    ),
    "restore"
  )
  let next: SidebarLayout = {
    ...(gone.includes("terminal") ? withoutTerminalPlace(layout) : layout),
    root,
    documents: layout.documents.filter(
      (document) =>
        !gone.includes(documentTabRowItem(sidebarDocumentId(document)))
    ),
  }
  for (const item of gone) next = markTab(next, item, "closed")
  next = collapse(next)
  const alone = next.root.type === "pane" && next.root.tabs.length === 1
  return alone
    ? {
        ...next,
        lastSide: {
          tabs: gone.filter((item) => !documentIdOfTabRowItem(item)),
          width: besideConversation(root).chosen || DEFAULT_SIZE.width,
        },
      }
    : next
}

// Moves. `area` is the size of all panes on the screen.

/** The size of each node on the screen, by ID. */
function shownNodeSizes(root: LayoutNode, area: Size) {
  const sizes = new Map<string, Size>()
  const visit = (node: LayoutNode, size: Size) => {
    sizes.set(node.id, size)
    if (node.type === "pane") return
    const extent = extentOf(node.direction)
    const shown = hasConversation(node)
      ? shownSizes(node, size[extent])
      : node.sizes.map((share) => share * size[extent])
    node.children.forEach((child, index) =>
      visit(child, { ...size, [extent]: shown[index] })
    )
  }
  visit(root, area)
  return sizes
}

/**
 * The tree after the conversation went to another place. `put` gets the tree
 * without it, all fractions, and adds it again. Then the panes beside it
 * keep the pixels that they had on the screen, and it takes the rest. The
 * pane that it splits, `splitId`, gives it half when there is no more space.
 */
function moveConversation(
  layout: SidebarLayout,
  area: Size,
  put: (tools: SidebarLayout) => LayoutNode,
  splitId?: string
): LayoutNode {
  const before = shownNodeSizes(layout.root, area)
  const toFractions = (node: LayoutNode): LayoutNode => {
    if (node.type === "pane" || !hasConversation(node)) return node
    const extent = extentOf(node.direction)
    const space = before.get(node.id)?.[extent] ?? area[extent]
    return {
      ...node,
      children: node.children.map(toFractions),
      sizes: node.children.map(
        (child) => (before.get(child.id)?.[extent] ?? 0) / space
      ),
    }
  }
  const toPixels = (node: LayoutNode, size: Size): LayoutNode => {
    if (node.type === "pane" || !hasConversation(node)) return node
    const extent = extentOf(node.direction)
    const space = size[extent]
    const sizes = node.children.map((child, index) =>
      hasConversation(child)
        ? 0
        : (before.get(child.id)?.[extent] ?? node.sizes[index] * space)
    )
    const free = space - sizes.reduce((sum, pixels) => sum + pixels, 0)
    const target = node.children.findIndex((child) => child.id === splitId)
    if (target >= 0 && sizes[target] > 0) {
      const wanted = Math.max(MIN_CONVERSATION[extent], sizes[target] / 2)
      sizes[target] = Math.max(
        Math.min(sizes[target], MIN_PANE[extent]),
        sizes[target] - Math.max(0, wanted - free)
      )
    }
    const rest = space - sizes.reduce((sum, pixels) => sum + pixels, 0)
    return {
      ...node,
      children: node.children.map((child) =>
        toPixels(child, { ...size, [extent]: Math.max(1, rest) })
      ),
      sizes,
    }
  }
  const tools = mapPanes(toFractions(layout.root), (pane) =>
    withoutTabs(pane, (item) => item === "conversation")
  )
  const base = collapse({ ...layout, root: tools })
  if (splitId === ALL_PANES) splitId = base.root.id
  const root = toPixels(put(base), area)
  const round = (node: LayoutNode): LayoutNode =>
    node.type === "pane" || !hasConversation(node)
      ? node
      : {
          ...node,
          children: node.children.map(round),
          sizes: node.sizes.map((pixels, index) =>
            hasConversation(node.children[index])
              ? 0
              : Math.max(1, Math.round(pixels))
          ),
        }
  return round(fitLayout({ ...layout, root }, area).root)
}

/**
 * Move a tab to a pane, before another tab of it or to its end. The tab
 * shows in a pane that it comes to; a move inside a pane only changes the
 * order.
 */
export function moveTab(
  layout: SidebarLayout,
  item: TabRowItem,
  paneId: string,
  area: Size,
  before?: TabRowItem
): SidebarLayout {
  const from = paneOfItem(layout, item)
  const to = findPane(layout, paneId)
  if (!from || !to || before === item) return layout
  const at = (tabs: Array<TabRowItem>) => {
    const index = before ? tabs.indexOf(before) : -1
    return index < 0 ? tabs.length : index
  }
  if (from.id === to.id) {
    const others = to.tabs.filter((other) => other !== item)
    const tabs = others.toSpliced(at(others), 0, item)
    if (tabs.every((tab, index) => tab === to.tabs[index])) return layout
    return withPane(layout, paneId, (pane) => ({ ...pane, tabs }))
  }
  const put = (node: LayoutNode) =>
    mapPanes(node, (pane) =>
      pane.id === to.id
        ? showInPane(withTab(pane, item, at(pane.tabs)), item)
        : pane
    )
  const root =
    item === "conversation"
      ? moveConversation(layout, area, (tools) => put(tools.root))
      : put(
          mapPanes(pinTab(layout, item).root, (pane) =>
            withoutTabs(pane, (tab) => tab === item)
          )
        )
  return focusPane(
    collapse({ ...layout, root: withoutWideTabs(root, "keep") }),
    paneId
  )
}

/**
 * Split a pane, or `ALL_PANES`, and move a tab to the new pane. It gets half
 * of the space.
 * Beside the conversation it gets less when it was smaller as a pane of its
 * own, or when the conversation needs the space.
 */
export function splitWithTab(
  layout: SidebarLayout,
  item: TabRowItem,
  paneId: string,
  side: PaneSide,
  area: Size
): SidebarLayout {
  const from = paneOfItem(layout, item)
  const all = paneId === ALL_PANES
  // With one pane, all panes are that pane.
  const own = from?.id === paneId || (all && layout.root.type === "pane")
  if (!from || (!all && !findPane(layout, paneId))) return layout
  if (own && from.tabs.length < 2) return layout
  const extent = extentOf(directionOf(side))
  const added = newPane(newId("p", layout.root), [item])
  const put = (base: SidebarLayout, pixels: number) =>
    insertBeside(base.root, all ? base.root.id : paneId, added, side, {
      share: 0.5,
      pixels,
    })
  let root: LayoutNode
  if (item === "conversation")
    root = moveConversation(layout, area, (tools) => put(tools, 0), paneId)
  else {
    const base = collapse({
      ...layout,
      root: mapPanes(layout.root, (pane) =>
        pane.id === from.id ? withoutTabs(pane, (tab) => tab === item) : pane
      ),
    })
    const sizeOf = (of: SidebarLayout, id: string) =>
      shownNodeSizes(of.root, area).get(id)?.[extent] ?? 0
    const space = sizeOf(base, all ? base.root.id : paneId)
    root = put(
      base,
      Math.max(
        1,
        Math.min(
          space / 2,
          from.tabs.length === 1 ? sizeOf(layout, from.id) : space,
          space - MIN_CONVERSATION[extent]
        )
      )
    )
  }
  return focusPane(
    collapse({ ...layout, root: withoutWideTabs(root, "keep") }),
    added.id
  )
}

/** Move the line between two neighbours by pixels of the screen. */
export function resizePanes(
  layout: SidebarLayout,
  divider: LayoutDivider,
  delta: number,
  area: Size
): SidebarLayout {
  const extent = extentOf(divider.direction)
  const before = resolve(divider.before, area[extent]) + delta
  const after = resolve(divider.after, area[extent]) - delta
  // A node of the screen can be inside a split that has only hidden tabs
  // besides it (`visibleLayout`), so look for the children that have them.
  const visit = (node: LayoutNode): LayoutNode => {
    if (node.type === "pane") return node
    const childWith = (id: string) =>
      node.children.findIndex((child) => findNode(child, id))
    const first = childWith(divider.beforeId)
    const second = childWith(divider.afterId)
    if (first < 0 || second < 0) return node
    if (first === second)
      return {
        ...node,
        children: node.children.with(first, visit(node.children[first])),
      }
    const both = node.sizes[first] + node.sizes[second]
    const share = before / (before + after)
    const sizes = hasConversation(node)
      ? [before, after].map((size, index) =>
          hasConversation(node.children[index ? second : first])
            ? 0
            : cleanPixels(size, 1)
        )
      : [both * share, both * (1 - share)]
    return {
      ...node,
      // A width that the user gives to other tabs stays.
      children: node.children.map((child, index) =>
        node.direction === "row" && (index === first || index === second)
          ? withoutWidened(child, (pane) => !isRoomy(pane.shown))
          : child
      ),
      sizes: node.sizes.with(first, sizes[0]).with(second, sizes[1]),
    }
  }
  if (!(before > 0 && after > 0)) return layout
  return { ...layout, root: visit(layout.root) }
}

/** Show or hide the tree next to the open files of a pane. */
export function setPaneTree(
  layout: SidebarLayout,
  paneId: string,
  shown: boolean
): SidebarLayout {
  return withPane(layout, paneId, ({ tree: _tree, ...rest }) =>
    shown ? { ...rest, tree: true } : rest
  )
}

// The shortcut of the terminal.

function withoutTerminalPlace(layout: SidebarLayout): SidebarLayout {
  const { terminalPlace: _place, ...rest } = layout
  return rest
}

export function showTerminal(layout: SidebarLayout): SidebarLayout {
  const place = layout.terminalPlace
  if (
    !place ||
    paneOfItem(layout, "terminal") ||
    !nodeIds(layout.root).includes(place.besideId)
  )
    return openTab(layout, "terminal")
  const id = newId("p", layout.root)
  const root = insertBeside(
    layout.root,
    place.besideId,
    newPane(id, ["terminal"]),
    place.side,
    {
      share: place.share,
      pixels: cleanPixels(
        place.pixels,
        DEFAULT_SIZE[extentOf(directionOf(place.side))]
      ),
    }
  )
  const { lastSide: _side, ...rest } = withoutTerminalPlace(layout)
  return focusPane({ ...rest, root: simplify(root) }, id)
}

/**
 * Hide the terminal: its pane shows the tab before it. A pane that has only
 * the terminal closes, and `showTerminal` puts it back at the same place.
 */
export function hideTerminal(layout: SidebarLayout): SidebarLayout {
  const pane = paneOfItem(layout, "terminal")
  if (!pane) return layout
  if (pane.tabs.length > 1) {
    const others = pane.tabs.filter((item) => item !== "terminal")
    const next = fallbackTab(pane, others)
    return next
      ? withPane(layout, pane.id, (current) => showInPane(current, next))
      : layout
  }
  const place = terminalPlace(layout.root, pane.id)
  const next = closeTabs(layout, ["terminal"])
  return place ? { ...next, terminalPlace: place } : next
}

function terminalPlace(
  node: LayoutNode,
  paneId: string
): TerminalPlace | undefined {
  if (node.type === "pane") return undefined
  const index = node.children.findIndex((child) => child.id === paneId)
  if (index < 0)
    return node.children
      .map((child) => terminalPlace(child, paneId))
      .find(Boolean)
  // The one that takes the space of the pane when it closes.
  const beside = spaceTaker(node.children, index)
  const both = node.sizes[index] + node.sizes[beside]
  const row = node.direction === "row"
  return {
    besideId: node.children[beside].id,
    side: beside < index ? (row ? "right" : "bottom") : row ? "left" : "top",
    ...(hasConversation(node.children[beside])
      ? { share: 0.5, pixels: node.sizes[index] }
      : { share: node.sizes[index] / both }),
  }
}

// The folder of the files, and new agents.

/** The layout for a folder: tabs of files in another folder close. */
export function layoutForFolder(
  layout: SidebarLayout,
  cwd: string
): SidebarLayout {
  if (!cwd || layout.cwd === cwd) return layout
  const next = layout.cwd ? withoutDocuments(layout) : layout
  return { ...next, cwd }
}

function withoutDocuments(layout: SidebarLayout): SidebarLayout {
  const documents = layoutPanes(layout.root).flatMap((pane) =>
    pane.tabs.filter(isDocument)
  )
  const { lastSide, ...next } = closeTabs(layout, documents)
  return {
    ...next,
    cwd: "",
    treeHistory: null,
    ...(lastSide
      ? {
          lastSide: {
            ...lastSide,
            tabs: lastSide.tabs.filter((item) => !isDocument(item)),
          },
        }
      : {}),
  }
}

/**
 * The layout that an agent takes from the last used one: without its file
 * and document tabs, and without a Browser that came by itself.
 */
export function inheritedLayout(layout: SidebarLayout): SidebarLayout {
  const next = withoutDocuments(layout)
  if (next.browser === "opened") return next
  const { browser: _browser, ...rest } = closeTabs(next, ["browser"])
  return rest
}

// The screen.

/**
 * The layout without the tabs that cannot show now, and without the panes
 * that have no other tab. `isVisible` also gets whether the pane shows the
 * tab. Fractions keep their proportions.
 */
export function visibleLayout(
  layout: SidebarLayout,
  isVisible: (item: SidebarTabItem, shown: boolean) => boolean
): SidebarLayout {
  const visit = (node: LayoutNode): LayoutNode | null => {
    if (node.type === "pane") {
      const hidden = node.tabs.filter(
        (item) =>
          item !== "conversation" && !isVisible(item, item === node.shown)
      )
      if (hidden.length === 0) return node
      return hidden.length === node.tabs.length
        ? null
        : withoutTabs(node, (item) => hidden.includes(item))
    }
    const kept = node.children.flatMap((child, index) => {
      const next = visit(child)
      return next ? [{ next, size: node.sizes[index] }] : []
    })
    if (kept.length === 0) return null
    if (kept.length === 1) return kept[0].next
    const total = hasConversation(node)
      ? 1
      : kept.reduce((sum, { size }) => sum + size, 0)
    return {
      ...node,
      children: kept.map(({ next }) => next),
      sizes: kept.map(({ size }) => size / total),
    }
  }
  return withRoot(layout, visit(layout.root) ?? layout.root)
}

/** The least size on the screen of a node beside or with the conversation. */
function leastSize(node: LayoutNode, direction: SplitDirection): number {
  const extent = extentOf(direction)
  if (!hasConversation(node)) return MIN_PANE[extent]
  if (node.type === "pane") return MIN_CONVERSATION[extent]
  const sizes = node.children.map((child) => leastSize(child, direction))
  return node.direction === direction
    ? sizes.reduce((sum, size) => sum + size, 0)
    : Math.max(...sizes)
}

/**
 * The width that the tools beside the conversation take from it: as the user
 * chose, and at least.
 */
export function besideConversation(node: LayoutNode): {
  chosen: number
  least: number
} {
  if (node.type === "pane") return { chosen: 0, least: 0 }
  const inner = node.children.find(hasConversation)
  const total = inner ? besideConversation(inner) : { chosen: 0, least: 0 }
  if (node.direction === "column") return total
  return {
    chosen: node.sizes.reduce((sum, size) => sum + size, total.chosen),
    least: total.least + MIN_PANE.width * (node.children.length - 1),
  }
}

/**
 * The pixels of the children of a split with the conversation, in `space`.
 * The conversation gets the rest. When that is less than it needs, the
 * others get smaller, and only then all of them below their least size.
 */
function shownSizes(node: LayoutSplit, space: number) {
  const least = node.children.map((child) => leastSize(child, node.direction))
  const rest = node.children.findIndex(hasConversation)
  const others = (sizes: Array<number>) =>
    sizes.reduce((sum, size, index) => sum + (index === rest ? 0 : size), 0)
  const missing = others(node.sizes) + least[rest] - space
  const slack = node.sizes.map((size, index) =>
    Math.max(0, size - least[index])
  )
  const total = least.reduce((sum, size) => sum + size, 0)
  const sizes =
    missing <= 0
      ? node.sizes
      : total > space
        ? least.map((size) => (size * space) / total)
        : node.sizes.map(
            (size, index) =>
              size - (slack[index] * missing) / (others(slack) || 1)
          )
  return sizes.with(rest, space - others(sizes))
}

/** The layout with the sizes that fit in the area. */
export function fitLayout(layout: SidebarLayout, area: Size): SidebarLayout {
  const visit = (node: LayoutNode, size: Size): LayoutNode => {
    if (node.type === "pane" || !hasConversation(node)) return node
    const extent = extentOf(node.direction)
    const shown = shownSizes(node, size[extent])
    return {
      ...node,
      children: node.children.map((child, index) =>
        visit(child, { ...size, [extent]: shown[index] })
      ),
      sizes: shown.map((pixels, index) =>
        hasConversation(node.children[index]) ? 0 : pixels
      ),
    }
  }
  return { ...layout, root: visit(layout.root, area) }
}

/**
 * A part of the area and pixels, together. For CSS: the area can get another
 * size without a new layout.
 */
export type Length = { part: number; px: number }
export type LayoutRect = Record<"x" | "y" | "width" | "height", Length>

function add(left: Length, right: Length, factor = 1): Length {
  return {
    part: left.part + right.part * factor,
    px: left.px + right.px * factor,
  }
}

function resolve(length: Length, space: number) {
  return length.part * space + length.px
}

export function pixelsOf(rect: LayoutRect, area: Size): Rect {
  return {
    x: resolve(rect.x, area.width),
    y: resolve(rect.y, area.height),
    width: resolve(rect.width, area.width),
    height: resolve(rect.height, area.height),
  }
}

/** A line between two neighbours of a split. */
export type LayoutDivider = {
  beforeId: string
  afterId: string
  /** The direction of the split: a row has vertical lines. */
  direction: SplitDirection
  /** Where the line is. */
  x: Length
  y: Length
  length: Length
  /** The space of each neighbour along the split. */
  before: Length
  after: Length
  /**
   * The conversation is at the left. The panes at its right can also take
   * space from the left sidebar.
   */
  grows: boolean
}

const NONE: Length = { part: 0, px: 0 }
const ALL: Length = { part: 1, px: 0 }
export const WHOLE_AREA: LayoutRect = {
  x: NONE,
  y: NONE,
  width: ALL,
  height: ALL,
}

/** Where each pane and divider is. */
export function placeLayout(layout: SidebarLayout) {
  const panes: Array<{ pane: LayoutPane; rect: LayoutRect }> = []
  const dividers: Array<LayoutDivider> = []
  const visit = (node: LayoutNode, rect: LayoutRect) => {
    if (node.type === "pane") {
      panes.push({ pane: node, rect })
      return
    }
    const [start, extent] =
      node.direction === "row"
        ? (["x", "width"] as const)
        : (["y", "height"] as const)
    const pixels = hasConversation(node)
    const taken = node.sizes.reduce((sum, size) => sum + size, 0)
    const lengths = node.children.map((child, index): Length => {
      const size = node.sizes[index]
      if (!pixels) return add(NONE, rect[extent], size)
      return hasConversation(child)
        ? add(rect[extent], { part: 0, px: taken }, -1)
        : { part: 0, px: size }
    })
    let at = rect[start]
    node.children.forEach((child, index) => {
      visit(child, { ...rect, [start]: at, [extent]: lengths[index] })
      at = add(at, lengths[index])
      const next = node.children[index + 1]
      if (!next) return
      dividers.push({
        beforeId: child.id,
        afterId: next.id,
        direction: node.direction,
        x: rect.x,
        y: rect.y,
        [start]: at,
        length: node.direction === "row" ? rect.height : rect.width,
        before: lengths[index],
        after: lengths[index + 1],
        grows: node.direction === "row" && hasConversation(child),
      })
    })
  }
  visit(layout.root, WHOLE_AREA)
  return { panes, dividers }
}

/** The least size of a node that gives each of its panes the least size. */
function minimumSize(node: LayoutNode, direction: SplitDirection): number {
  if (node.type === "pane" || hasConversation(node))
    return leastSize(node, direction)
  const minimums = node.children.map((child) => minimumSize(child, direction))
  return node.direction === direction
    ? Math.max(...minimums.map((size, index) => size / node.sizes[index]))
    : Math.max(...minimums)
}

function findNode(node: LayoutNode, id: string): LayoutNode | undefined {
  if (node.id === id) return node
  return node.type === "pane"
    ? undefined
    : node.children.map((child) => findNode(child, id)).find(Boolean)
}

/**
 * The pixels that a divider can move, so that both sides keep the least
 * size. In an area that is too small for that, a side can only grow.
 * `growth`: the pixels that the area can still get at its left.
 */
export function clampDividerDelta(
  layout: SidebarLayout,
  divider: LayoutDivider,
  delta: number,
  area: Size,
  growth = 0
) {
  const before = findNode(layout.root, divider.beforeId)
  const after = findNode(layout.root, divider.afterId)
  if (!before || !after) return 0
  const space = area[extentOf(divider.direction)]
  const less =
    resolve(divider.before, space) -
    minimumSize(before, divider.direction) +
    growth
  const more =
    resolve(divider.after, space) - minimumSize(after, divider.direction)
  return Math.min(Math.max(0, more), Math.max(Math.min(0, -less), delta))
}

/** The rectangle of the pane that a split makes, when all have room. */
function splitRect(
  layout: SidebarLayout,
  item: TabRowItem,
  paneId: string,
  side: PaneSide,
  area: Size
): Rect | undefined {
  const next = splitWithTab(layout, item, paneId, side, area)
  if (next === layout) return undefined
  const added = paneOfItem(next, item)?.id
  const rects = placeLayout(fitLayout(next, area)).panes.map(
    ({ pane, rect }) => ({ pane, rect: pixelsOf(rect, area) })
  )
  const fits = rects.every(({ pane, rect }) => {
    if (
      paneId !== ALL_PANES &&
      pane.id !== added &&
      pane.id !== paneId &&
      !isConversation(pane)
    )
      return true
    const least = isConversation(pane) ? MIN_CONVERSATION : MIN_PANE
    // Half a pixel for the rounding of the fractions.
    return rect.width >= least.width - 0.5 && rect.height >= least.height - 0.5
  })
  return fits ? rects.find(({ pane }) => pane.id === added)?.rect : undefined
}

/** Whether a split keeps the least size of the panes. */
export function canSplitWithTab(
  layout: SidebarLayout,
  item: TabRowItem,
  paneId: string,
  side: PaneSide,
  area: Size
) {
  return splitRect(layout, item, paneId, side, area) !== undefined
}

export type DropTarget =
  | { type: "strip"; paneId: string }
  | { type: "split"; paneId: string; side: PaneSide; rect: Rect }
  | { type: "pane"; paneId: string; rect: Rect }

/**
 * Where a dragged tab lands at a point of the area. Points and results are
 * in pixels from the corner of the area. An edge that cannot split counts
 * as the middle; the middle of the tab's own pane is no target. The
 * conversation alone in its pane has a header and no strip.
 */
export function dropTargetAt(
  layout: SidebarLayout,
  item: TabRowItem,
  point: { x: number; y: number },
  area: Size
): DropTarget | null {
  const found = placeLayout(fitLayout(layout, area))
    .panes.map(({ pane, rect }) => ({ pane, rect: pixelsOf(rect, area) }))
    .find(
      ({ rect }) =>
        point.x >= rect.x &&
        point.x < rect.x + rect.width &&
        point.y >= rect.y &&
        point.y < rect.y + rect.height
    )
  if (!found) return null
  const { pane, rect } = found
  const hasStrip = !isConversation(pane) || pane.tabs.length > 1
  if (hasStrip && point.y < rect.y + PANE_STRIP_HEIGHT)
    return { type: "strip", paneId: pane.id }

  const x = (point.x - rect.x) / rect.width
  const y =
    (point.y - rect.y - PANE_STRIP_HEIGHT) / (rect.height - PANE_STRIP_HEIGHT)
  const edges: Array<{ side: PaneSide; distance: number }> = [
    { side: "left", distance: x },
    { side: "right", distance: 1 - x },
    { side: "top", distance: y },
    { side: "bottom", distance: 1 - y },
  ]
  for (const { side } of edges
    .filter(({ distance }) => distance < SPLIT_ZONE)
    .sort((left, right) => left.distance - right.distance)) {
    const added = splitRect(layout, item, pane.id, side, area)
    if (added) return { type: "split", paneId: pane.id, side, rect: added }
  }
  if (pane.tabs.includes(item)) return null
  return {
    type: "pane",
    paneId: pane.id,
    rect: {
      x: rect.x,
      y: rect.y + PANE_STRIP_HEIGHT,
      width: rect.width,
      height: rect.height - PANE_STRIP_HEIGHT,
    },
  }
}

// Storage.

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function list(value: unknown): Array<unknown> {
  return Array.isArray(value) ? value : []
}

function parseDocument(value: unknown): SidebarDocument | null {
  const entry = record(value)
  const data = record(entry?.data)
  if (!entry || !data) return null
  const { kind, key, title } = entry
  const text = (field: unknown): field is string =>
    typeof field === "string" && field !== ""
  return text(kind) && text(key) && text(title)
    ? { kind, key, title, data }
    : null
}

/**
 * A layout from storage, also from an older version. It repairs what it can:
 * unknown and double tabs go, a pane without a tab closes, and the result
 * has the conversation exactly once.
 *
 * Older versions stored the tools only, and their width in another key:
 * `width` is for them.
 */
export function parseLayout(
  value: unknown,
  width?: number
): SidebarLayout | null {
  const stored = record(value)
  if (!stored) return null
  const documents = currentDocuments(stored).flatMap(
    (entry) => parseDocument(entry) ?? []
  )
  const seen = new Set<string>()
  const ids = new Set<string>()
  const takeId = (id: unknown) => {
    if (typeof id !== "string" || !/^[ps]\d+$/.test(id) || ids.has(id))
      return false
    ids.add(id)
    return true
  }
  const known = (item: unknown): item is TabRowItem => {
    if (item === "conversation") return true
    if (!isSidebarTabItem(item)) return false
    const id = documentIdOfTabRowItem(item)
    return (
      !id || documents.some((document) => sidebarDocumentId(document) === id)
    )
  }
  const visit = (raw: unknown, depth: number): LayoutNode | null => {
    const node = record(raw)
    if (!node || depth > MAX_DEPTH || !takeId(node.id)) return null
    const id = node.id as string
    if (node.type === "pane") {
      const tabs = list(node.tabs)
        .map(currentTabItem)
        .filter((item): item is TabRowItem => {
          if (!known(item) || seen.has(item)) return false
          seen.add(item)
          return true
        })
      const [first] = tabs
      if (!first) return null
      const shown = currentTabItem(node.shown)
      const widened = record(node.widened)
      const has = (item: unknown): item is TabRowItem =>
        (tabs as Array<unknown>).includes(item)
      return {
        type: "pane",
        id,
        tabs,
        shown: has(shown) ? shown : first,
        recent: list(node.recent)
          .map(currentTabItem)
          .filter(has)
          .slice(0, RECENT_LIMIT),
        ...(has(node.preview) && filePathOfTabRowItem(node.preview)
          ? { preview: node.preview }
          : {}),
        ...(node.tree === true ? { tree: true } : {}),
        ...(typeof widened?.from === "number" && widened.from >= 1
          ? {
              widened: {
                from: cleanPixels(widened.from, DEFAULT_SIZE.width),
                had: list(widened.had).map(currentTabItem).filter(has),
              },
            }
          : {}),
      }
    }
    if (node.type !== "split") return null
    if (node.direction !== "row" && node.direction !== "column") return null
    const rawSizes = list(node.sizes)
    const direction = node.direction
    const children = list(node.children).flatMap((child, index) => {
      const next = visit(child, depth + 1)
      return next ? [{ next, size: rawSizes[index] }] : []
    })
    if (children.length === 0) return null
    const nodes = children.map(({ next }) => next)
    const valid = children.map(({ size }) =>
      typeof size === "number" && size > 0 ? size : null
    )
    const equal = valid.includes(null)
    const sum = valid.reduce<number>((all, size) => all + (size ?? 0), 0)
    // Not again for the rounding of the numbers.
    const total = Math.abs(sum - 1) < 1e-6 ? 1 : sum
    return {
      type: "split",
      id,
      direction,
      children: nodes,
      sizes: nodes.some(hasConversation)
        ? nodes.map((child, index) =>
            hasConversation(child)
              ? 0
              : cleanPixels(
                  valid[index],
                  direction === "row" && width
                    ? width
                    : DEFAULT_SIZE[extentOf(direction)]
                )
          )
        : valid.map((size) => (equal ? 1 / valid.length : (size ?? 0) / total)),
    }
  }
  const read = visit(stored.root, 0)
  // The user of an older version closed all tabs.
  if (!read && !Array.isArray(record(stored.root)?.tabs)) return null
  let root: LayoutNode
  if (!read) root = newPane("p0", ["conversation"])
  else if (hasConversation(read)) root = read
  else {
    // `newId` starts at 1, so only a repaired tree can have used a zero.
    const id = nodeIds(read).includes("p0") ? newId("p", read) : "p0"
    root = insertBeside(newPane(id, ["conversation"]), id, read, "right", {
      share: 0.5,
      pixels: cleanPixels(width, DEFAULT_SIZE.width),
    })
  }
  const focus = list(stored.focus).filter(
    (id): id is string => typeof id === "string"
  )
  const conversation = layoutPanes(root).find(isConversation)?.id ?? ""
  const side = record(stored.lastSide)
  const place = record(stored.terminalPlace)
  return collapse({
    root,
    // An older version did not know the pane of the conversation.
    focus: focus.includes(conversation) ? focus : [conversation, ...focus],
    ...(typeof stored.expanded === "string"
      ? { expanded: stored.expanded }
      : {}),
    cwd: typeof stored.cwd === "string" ? stored.cwd : "",
    documents: documents.filter((document) =>
      seen.has(documentTabRowItem(sidebarDocumentId(document)))
    ),
    ...(stored.browser === "opened" || stored.browser === "closed"
      ? { browser: stored.browser }
      : {}),
    closedPlugins: list(stored.closedPlugins).filter(isPluginRightSidebarTab),
    treeHistory: cleanFileTreeHistory(stored.treeHistory),
    ...(place &&
    typeof place.besideId === "string" &&
    ["left", "right", "top", "bottom"].includes(place.side as string) &&
    typeof place.share === "number" &&
    place.share > 0 &&
    place.share < 1
      ? { terminalPlace: place as TerminalPlace }
      : {}),
    ...(side
      ? {
          lastSide: {
            tabs: list(side.tabs).filter(isSidebarTabItem),
            width: cleanPixels(side.width, DEFAULT_SIZE.width),
          },
        }
      : {}),
  })
}
