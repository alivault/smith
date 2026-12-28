/**
 * The panes to the right of the agent list on the desktop: the conversation
 * and the tools. Plain data and pure functions.
 *
 * A layout is a tree. A split puts its children in a row or a column, with
 * a size for each child. A pane has tabs in order and shows one of them. A
 * tab is in exactly one pane. A pane without a tab closes; only a layout
 * without a tool tab has one empty pane.
 *
 * The conversation is one item of the tree, exactly once. For now it is
 * fixed in place (`ConversationPane`): the root is a row of its pane and the
 * tool side, a pane or a split with all the other tabs.
 *
 * Sizes: the conversation takes the space that the others leave. In a split
 * that has the conversation, at any depth, the other children have pixels,
 * so they keep their size when the window changes, on each side of the
 * conversation and also above or below it. The number of the child with the
 * conversation is 0 and has no meaning. A split of tools only has fractions
 * (together 1), so its panes keep their proportions when it gets another
 * size. For this reason, a row of tools next to the conversation stays a
 * row of its own in that row.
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
} from "@/features/smith/tab-row"
import { isPluginRightSidebarTab } from "@/features/smith/right-sidebar-types"
import {
  cleanFileTreeHistory,
  type FileTreeHistory,
} from "@/lib/smith/file-tree-nav"

const DEFAULT_TOOL_WIDTH = 320
/** The least width of the tool side next to the conversation. */
export const MIN_TOOL_WIDTH = 240
const MAX_TOOL_WIDTH = 8000
const MIN_PANE_WIDTH = 220
const MIN_PANE_HEIGHT = 160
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
  tabs: Array<SidebarTabItem>
  /** Null only in the empty pane of a layout without a tab. */
  shown: SidebarTabItem | null
  /** The tabs that the pane showed before, newest first. */
  recent: Array<SidebarTabItem>
  /** The file tab that the next opened file replaces. */
  preview?: SidebarTabItem
  /** The file tree shows next to an open file of this pane. */
  tree?: true
}

/**
 * The pane of the conversation. THE CONVERSATION IS FIXED IN PLACE, and this
 * type with `isConversationPane` is the one place that says so: the pane has
 * no other tab, and `layoutPanes` and `mapPanes` leave it out. So no change
 * can find it, move it, close it or put a tab into it. In storage it is a
 * pane as any other. To let it move, make "conversation" an item of
 * `LayoutPane` and remove this type.
 */
type ConversationPane = {
  type: "pane"
  id: string
  tabs: ["conversation"]
  shown: "conversation"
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

export type LayoutNode = LayoutPane | ConversationPane | LayoutSplit

export type SidebarLayout = {
  root: LayoutNode
  /** The pane IDs, the last focused pane first. */
  focus: Array<string>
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
}

type TerminalPlace = {
  /** The pane or split that took the space. */
  besideId: string
  side: PaneSide
  /** The part of the two together. */
  share: number
}

// Reading.

export function isConversationPane(node: LayoutNode): node is ConversationPane {
  return (
    node.type === "pane" &&
    (node.tabs as Array<string>).includes("conversation")
  )
}

function hasConversation(node: LayoutNode): boolean {
  return node.type === "pane"
    ? isConversationPane(node)
    : node.children.some(hasConversation)
}

/** The panes of the tools. */
export function layoutPanes(node: LayoutNode): Array<LayoutPane> {
  if (node.type === "split") return node.children.flatMap(layoutPanes)
  return isConversationPane(node) ? [] : [node]
}

function toolSideIndex(layout: SidebarLayout) {
  return layout.root.type === "split"
    ? layout.root.children.findIndex((child) => !hasConversation(child))
    : -1
}

/** The pane or split next to the conversation, with all the tools. */
export function toolSide(layout: SidebarLayout): LayoutNode {
  return layout.root.type === "split"
    ? layout.root.children[toolSideIndex(layout)]
    : layout.root
}

/** The width of the tool side that the user chose, in pixels. */
export function toolWidth(layout: SidebarLayout) {
  return layout.root.type === "split"
    ? layout.root.sizes[toolSideIndex(layout)]
    : DEFAULT_TOOL_WIDTH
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
function panesByFocus(layout: SidebarLayout) {
  const panes = layoutPanes(layout.root)
  const focused = layout.focus.flatMap(
    (id) => panes.find((pane) => pane.id === id) ?? []
  )
  return [...focused, ...panes.filter((pane) => !focused.includes(pane))]
}

export function focusedPane(layout: SidebarLayout): LayoutPane {
  return panesByFocus(layout)[0]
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
          (shown === "files" && recent.find(filePathOfTabRowItem)) ||
            (shown ?? "")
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
export function isDocument(item: SidebarTabItem) {
  return item.startsWith("file:") || item.startsWith("document:")
}

// Building.

function emptyPane(id: string): LayoutPane {
  return { type: "pane", id, tabs: [], shown: null, recent: [] }
}

function cleanToolWidth(width: unknown, fallback = DEFAULT_TOOL_WIDTH) {
  return typeof width === "number" && Number.isFinite(width)
    ? Math.round(Math.min(MAX_TOOL_WIDTH, Math.max(MIN_TOOL_WIDTH, width)))
    : fallback
}

/** The full tree: the conversation, and the tools next to it. */
function withConversation(
  tools: LayoutNode,
  width: number,
  conversationFirst = true
): LayoutSplit {
  // `newId` starts at 1, so only a repaired tree can have used a zero.
  const used = nodeIds(tools)
  const conversation: ConversationPane = {
    type: "pane",
    id: used.includes("p0") ? newId("p", tools) : "p0",
    tabs: ["conversation"],
    shown: "conversation",
  }
  return {
    type: "split",
    id: used.includes("s0") ? newId("s", tools) : "s0",
    direction: "row",
    children: conversationFirst ? [conversation, tools] : [tools, conversation],
    sizes: conversationFirst ? [0, width] : [width, 0],
  }
}

export function createLayout(
  tabs: ReadonlyArray<SidebarTabItem> = [],
  shown: SidebarTabItem | null = null,
  width?: number
): SidebarLayout {
  const all = [...new Set(tabs)]
  return {
    root: withConversation(
      {
        ...emptyPane("p1"),
        tabs: all,
        shown: shown && all.includes(shown) ? shown : (all[0] ?? null),
      },
      cleanToolWidth(width)
    ),
    focus: ["p1"],
    cwd: "",
    documents: [],
    closedPlugins: [],
    treeHistory: null,
  }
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

/** Change the panes of the tools. */
export function mapPanes(
  node: LayoutNode,
  change: (pane: LayoutPane) => LayoutPane
): LayoutNode {
  if (node.type === "pane")
    return isConversationPane(node) ? node : change(node)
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

/**
 * A split with one child is that child; a row in a row is one row. The tools
 * next to the conversation stay together (see Sizes above).
 */
function simplify(node: LayoutNode): LayoutNode {
  if (node.type === "pane") return node
  const children: Array<LayoutNode> = []
  const sizes: Array<number> = []
  node.children.forEach((child, index) => {
    const next = simplify(child)
    if (
      next.type === "split" &&
      next.direction === node.direction &&
      !hasConversation(node)
    ) {
      children.push(...next.children)
      sizes.push(...next.sizes.map((size) => size * node.sizes[index]))
    } else {
      children.push(next)
      sizes.push(node.sizes[index])
    }
  })
  return children.length === 1 ? children[0] : { ...node, children, sizes }
}

/**
 * The tree without the panes that have no tab, but with `keptId`. A
 * neighbour takes the space.
 */
function withoutEmptyPanes(
  node: LayoutNode,
  keptId: string | undefined
): LayoutNode | null {
  if (node.type === "pane")
    return node.tabs.length > 0
      ? node
      : node.id === keptId
        ? emptyPane(node.id)
        : null
  const children: Array<LayoutNode> = []
  const sizes: Array<number> = []
  let free = 0
  node.children.forEach((child, index) => {
    const next = withoutEmptyPanes(child, keptId)
    if (next) {
      children.push(next)
      // Space before the first pane that stays goes to that pane.
      sizes.push(node.sizes[index] + (children.length === 1 ? free : 0))
    } else if (children.length > 0) {
      sizes[sizes.length - 1] += node.sizes[index]
    } else {
      free += node.sizes[index]
    }
  })
  return children.length === 0 ? null : { ...node, children, sizes }
}

function collapse(layout: SidebarLayout): SidebarLayout {
  const panes = layoutPanes(layout.root)
  // Without a tool tab, one empty pane stays next to the conversation.
  const keptId = panes.some((pane) => pane.tabs.length > 0)
    ? undefined
    : panes[0].id
  const root = simplify(withoutEmptyPanes(layout.root, keptId) ?? layout.root)
  const ids = new Set(layoutPanes(root).map((pane) => pane.id))
  const focus = layout.focus.filter((id) => ids.has(id))
  return {
    ...layout,
    root,
    focus: focus.length > 0 ? focus : [layoutPanes(root)[0].id],
  }
}

/** Put a node at a side of another node, with a part of its space. */
function insertBeside(
  root: LayoutNode,
  besideId: string,
  added: LayoutNode,
  side: PaneSide,
  share: number
): LayoutNode {
  const direction: SplitDirection =
    side === "left" || side === "right" ? "row" : "column"
  const first = side === "left" || side === "top"
  const pair = (target: LayoutNode) =>
    first ? [added, target] : [target, added]
  const sizes = first ? [share, 1 - share] : [1 - share, share]
  const id = newId("s", root, added)
  const visit = (node: LayoutNode): LayoutNode => {
    if (node.id === besideId)
      return { type: "split", id, direction, children: pair(node), sizes }
    if (node.type === "pane") return node
    const index = node.children.findIndex((child) => child.id === besideId)
    // Next to the conversation, the two share the pixels of the one.
    if (index < 0 || node.direction !== direction || hasConversation(node))
      return { ...node, children: node.children.map(visit) }
    // A pane beside another in the same row is one more pane of the row.
    return {
      ...node,
      children: node.children.toSpliced(
        index,
        1,
        ...pair(node.children[index])
      ),
      sizes: node.sizes.toSpliced(
        index,
        1,
        ...sizes.map((size) => size * node.sizes[index])
      ),
    }
  }
  return visit(root)
}

// Tabs of one pane.

function showInPane(pane: LayoutPane, item: SidebarTabItem): LayoutPane {
  if (pane.shown === item || !pane.tabs.includes(item)) return pane
  return {
    ...pane,
    shown: item,
    recent: [
      ...(pane.shown ? [pane.shown] : []),
      ...pane.recent.filter((other) => other !== pane.shown && other !== item),
    ].slice(0, RECENT_LIMIT),
  }
}

/** The tab to show when `pane` cannot show its tab: the one before it. */
function fallbackTab(
  pane: LayoutPane,
  tabs: ReadonlyArray<SidebarTabItem>
): SidebarTabItem | null {
  const recent = pane.recent.find((item) => tabs.includes(item))
  if (recent) return recent
  const index = pane.shown ? pane.tabs.indexOf(pane.shown) : 0
  const left = pane.tabs
    .slice(0, Math.max(0, index))
    .findLast((item) => tabs.includes(item))
  return left ?? tabs[0] ?? null
}

function withoutTabs(
  pane: LayoutPane,
  gone: (item: SidebarTabItem) => boolean
): LayoutPane {
  const tabs = pane.tabs.filter((item) => !gone(item))
  if (tabs.length === pane.tabs.length) return pane
  const { preview, ...rest } = pane
  return {
    ...rest,
    tabs,
    shown:
      pane.shown && tabs.includes(pane.shown)
        ? pane.shown
        : fallbackTab(pane, tabs),
    recent: pane.recent.filter((item) => tabs.includes(item)),
    ...(preview && tabs.includes(preview) ? { preview } : {}),
  }
}

function withTab(
  pane: LayoutPane,
  item: SidebarTabItem,
  index: number
): LayoutPane {
  return { ...pane, tabs: pane.tabs.toSpliced(index, 0, item) }
}

function toolRank(item: SidebarTabItem) {
  if (isDocument(item)) return Number.POSITIVE_INFINITY
  if (isPluginRightSidebarTab(item)) {
    const leading = leadingPluginTabIds()
    const index = leading.indexOf(item)
    return index < 0 ? TOOL_ORDER.length : index - leading.length
  }
  return TOOL_ORDER.indexOf(item)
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

export function focusPane(
  layout: SidebarLayout,
  paneId: string
): SidebarLayout {
  if (layout.focus[0] === paneId || !findPane(layout, paneId)) return layout
  return {
    ...layout,
    focus: [paneId, ...layout.focus.filter((id) => id !== paneId)],
  }
}

/** Show an open tab, and focus its pane. */
export function selectTab(
  layout: SidebarLayout,
  item: SidebarTabItem
): SidebarLayout {
  const pane = paneOfItem(layout, item)
  if (!pane) return layout
  return focusPane(
    withPane(layout, pane.id, (current) => showInPane(current, item)),
    pane.id
  )
}

/** Keep the preview tab of a file. */
export function pinTab(
  layout: SidebarLayout,
  item: SidebarTabItem
): SidebarLayout {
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
 * goes to the last used pane that has one, another new tab to the focused
 * pane.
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

  const documentPane = isDocument(item)
    ? panesByFocus(layout).find((pane) => pane.tabs.some(isDocument))
    : undefined
  if (item === "terminal") layout = withoutTerminalPlace(layout)
  const target =
    (paneId ? findPane(layout, paneId) : undefined) ??
    documentPane ??
    focusedPane(layout)
  const preview = filePathOfTabRowItem(item) !== "" && !pin
  const next = withPane(layout, target.id, (pane) => {
    const old = preview ? pane.preview : undefined
    const index = old ? pane.tabs.indexOf(old) : newTabIndex(pane, item)
    const added = showInPane(withTab(pane, item, index), item)
    return {
      ...(old ? withoutTabs(added, (other) => other === old) : added),
      ...(preview ? { preview: item } : {}),
    }
  })
  return focusPane(markTab(next, item, "opened"), target.id)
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
 * unless the user closed it). It does not take the focus, and it shows only
 * in an empty pane.
 */
export function arriveTab(
  layout: SidebarLayout,
  item: SidebarTabItem
): SidebarLayout {
  if (paneOfItem(layout, item)) return layout
  const [first] = layoutPanes(layout.root)
    .flatMap((pane) => pane.tabs)
    .sort((left, right) => toolRank(left) - toolRank(right))
  const target =
    (first ? paneOfItem(layout, first) : undefined) ?? focusedPane(layout)
  return withPane(layout, target.id, (pane) => {
    const added = withTab(pane, item, newTabIndex(pane, item))
    return pane.shown ? added : showInPane(added, item)
  })
}

/** Close tabs. A pane without a tab closes too. */
export function closeTabs(
  layout: SidebarLayout,
  items: ReadonlyArray<SidebarTabItem>
): SidebarLayout {
  const gone = new Set(items.filter((item) => paneOfItem(layout, item)))
  if (gone.size === 0) return layout
  let next: SidebarLayout = {
    ...(gone.has("terminal") ? withoutTerminalPlace(layout) : layout),
    root: mapPanes(layout.root, (pane) =>
      withoutTabs(pane, (item) => gone.has(item))
    ),
    documents: layout.documents.filter(
      (document) => !gone.has(documentTabRowItem(sidebarDocumentId(document)))
    ),
  }
  for (const item of gone) next = markTab(next, item, "closed")
  return collapse(next)
}

/**
 * Move a tab to a pane, before another tab of it or to its end. The tab
 * shows in a pane that it comes to; a move inside a pane only changes the
 * order.
 */
export function moveTab(
  layout: SidebarLayout,
  item: SidebarTabItem,
  paneId: string,
  before?: SidebarTabItem
): SidebarLayout {
  const from = paneOfItem(layout, item)
  const to = findPane(layout, paneId)
  if (!from || !to || before === item) return layout
  const at = (tabs: Array<SidebarTabItem>) => {
    const index = before ? tabs.indexOf(before) : -1
    return index < 0 ? tabs.length : index
  }
  if (from.id === to.id) {
    const others = to.tabs.filter((other) => other !== item)
    const tabs = others.toSpliced(at(others), 0, item)
    if (tabs.every((tab, index) => tab === to.tabs[index])) return layout
    return withPane(layout, paneId, (pane) => ({ ...pane, tabs }))
  }
  const root = mapPanes(pinTab(layout, item).root, (pane) => {
    if (pane.id === from.id) return withoutTabs(pane, (tab) => tab === item)
    if (pane.id === to.id)
      return showInPane(withTab(pane, item, at(pane.tabs)), item)
    return pane
  })
  return focusPane(collapse({ ...layout, root }), paneId)
}

/** Split a pane and move a tab to the new pane. */
export function splitWithTab(
  layout: SidebarLayout,
  item: SidebarTabItem,
  paneId: string,
  side: PaneSide
): SidebarLayout {
  const from = paneOfItem(layout, item)
  const target = findPane(layout, paneId)
  if (!from || !target || (from.id === paneId && from.tabs.length < 2))
    return layout
  const id = newId("p", layout.root)
  const root = mapPanes(layout.root, (pane) =>
    pane.id === from.id ? withoutTabs(pane, (tab) => tab === item) : pane
  )
  const added: LayoutPane = {
    type: "pane",
    id,
    tabs: [item],
    shown: item,
    recent: [],
  }
  return focusPane(
    collapse({ ...layout, root: insertBeside(root, paneId, added, side, 0.5) }),
    id
  )
}

/** Set the part that the first of two neighbours has of their space. */
export function resizePanes(
  layout: SidebarLayout,
  beforeId: string,
  afterId: string,
  share: number
): SidebarLayout {
  // A node of the screen can be inside a split that has only hidden tabs
  // besides it (`visibleLayout`), so look for the children that have them.
  const visit = (node: LayoutNode): LayoutNode => {
    if (node.type === "pane") return node
    const childWith = (id: string) =>
      node.children.findIndex((child) => findNode(child, id))
    const before = childWith(beforeId)
    const after = childWith(afterId)
    if (before < 0 || after < 0) return node
    if (before === after)
      return {
        ...node,
        children: node.children.with(before, visit(node.children[before])),
      }
    const both = node.sizes[before] + node.sizes[after]
    return {
      ...node,
      sizes: node.sizes
        .with(before, both * share)
        .with(after, both * (1 - share)),
    }
  }
  if (!(share > 0 && share < 1)) return layout
  return { ...layout, root: visit(layout.root) }
}

/** Set the width of the tool side, in pixels. */
export function setToolWidth(
  layout: SidebarLayout,
  width: number
): SidebarLayout {
  const next = cleanToolWidth(width)
  if (layout.root.type === "pane" || next === toolWidth(layout)) return layout
  return {
    ...layout,
    root: {
      ...layout.root,
      sizes: layout.root.sizes.with(toolSideIndex(layout), next),
    },
  }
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
    { type: "pane", id, tabs: ["terminal"], shown: "terminal", recent: [] },
    place.side,
    place.share
  )
  return focusPane(
    { ...withoutTerminalPlace(layout), root: simplify(root) },
    id
  )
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
  // Next to the conversation, the pane is the only one of the tools.
  if (index < 0 || hasConversation(node))
    return node.children
      .map((child) => terminalPlace(child, paneId))
      .find(Boolean)
  // As in `withoutEmptyPanes`: the pane before it takes the space.
  const beside = index > 0 ? index - 1 : 1
  const both = node.sizes[index] + node.sizes[beside]
  const row = node.direction === "row"
  return {
    besideId: node.children[beside].id,
    side: index > 0 ? (row ? "right" : "bottom") : row ? "left" : "top",
    share: node.sizes[index] / both,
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
  return { ...closeTabs(layout, documents), cwd: "", treeHistory: null }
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
 * The layout without the tool tabs that cannot show now, and without the
 * panes that have no other tab. When no tool can show, one empty pane stays.
 * `isVisible` also gets whether the pane shows the tab. Sizes keep their
 * proportions.
 */
export function visibleLayout(
  layout: SidebarLayout,
  isVisible: (item: SidebarTabItem, shown: boolean) => boolean
): SidebarLayout {
  const visit = (node: LayoutNode): LayoutNode | null => {
    if (node.type === "pane") {
      if (isConversationPane(node)) return node
      const hidden = node.tabs.filter(
        (item) => !isVisible(item, item === node.shown)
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
    const total = kept.reduce((sum, { size }) => sum + size, 0)
    return {
      ...node,
      children: kept.map(({ next }) => next),
      sizes: kept.map(({ size }) => size / total),
    }
  }
  const tools = visit(toolSide(layout))
  const root =
    layout.root.type === "pane"
      ? layout.root
      : {
          ...layout.root,
          children: layout.root.children.with(
            toolSideIndex(layout),
            tools ?? emptyPane(layoutPanes(layout.root)[0].id)
          ),
        }
  const ids = new Set(layoutPanes(root).map((pane) => pane.id))
  return { ...layout, root, focus: layout.focus.filter((id) => ids.has(id)) }
}

/** Pixels from the edges of the area. A box with a size has no far edge. */
export type AreaBox = {
  left?: number
  right?: number
  top?: number
  bottom?: number
  width?: number
  height?: number
}

/**
 * Where the conversation and each group of tools next to it are in the area,
 * for CSS: the area can get another size without a new layout. `fit` gives
 * the pixels that a group gets on the screen.
 */
export function areaBoxes(
  root: LayoutNode,
  fit: (pixels: number) => number = (pixels) => pixels
) {
  const boxes: Array<{ node: LayoutNode; box: AreaBox }> = []
  const visit = (node: LayoutNode, box: AreaBox) => {
    if (node.type === "pane" || !hasConversation(node)) {
      boxes.push({ node, box })
      return
    }
    const [near, far, size] =
      node.direction === "row"
        ? (["left", "right", "width"] as const)
        : (["top", "bottom", "height"] as const)
    const rest = node.children.findIndex(hasConversation)
    const pixels = node.sizes.map(fit)
    const sum = (from: number, to?: number) =>
      pixels.slice(from, to).reduce((total, value) => total + value, 0)
    node.children.forEach((child, index) => {
      const start = (box[near] ?? 0) + sum(0, index)
      const end = (box[far] ?? 0) + sum(index + 1)
      visit(
        child,
        index === rest
          ? { ...box, [near]: start, [far]: end }
          : {
              ...box,
              [near]: index < rest ? start : undefined,
              [far]: index < rest ? undefined : end,
              [size]: pixels[index],
            }
      )
    })
  }
  visit(root, { left: 0, right: 0, top: 0, bottom: 0 })
  return boxes
}

/** A line between two neighbours of a split. All numbers are fractions. */
export type LayoutDivider = {
  beforeId: string
  afterId: string
  /** The direction of the split: a row has vertical lines. */
  direction: SplitDirection
  /** Where the line is. */
  x: number
  y: number
  length: number
  /** The space of the two neighbours along the split. */
  start: number
  span: number
  /** The part of the first neighbour. */
  share: number
}

/** Where each pane and divider of the tools is, as fractions of their side. */
export function layoutRects(layout: SidebarLayout) {
  const panes: Array<{ pane: LayoutPane; rect: Rect }> = []
  const dividers: Array<LayoutDivider> = []
  const visit = (node: LayoutNode, rect: Rect) => {
    if (node.type === "pane") {
      if (!isConversationPane(node)) panes.push({ pane: node, rect })
      return
    }
    const row = node.direction === "row"
    let offset = 0
    node.children.forEach((child, index) => {
      const size = node.sizes[index]
      const childRect = row
        ? {
            ...rect,
            x: rect.x + offset * rect.width,
            width: size * rect.width,
          }
        : {
            ...rect,
            y: rect.y + offset * rect.height,
            height: size * rect.height,
          }
      visit(child, childRect)
      const next = node.children[index + 1]
      if (next) {
        const both = size + node.sizes[index + 1]
        dividers.push({
          beforeId: child.id,
          afterId: next.id,
          direction: node.direction,
          x: row ? childRect.x + childRect.width : rect.x,
          y: row ? rect.y : childRect.y + childRect.height,
          length: row ? rect.height : rect.width,
          start: row ? childRect.x : childRect.y,
          span: both * (row ? rect.width : rect.height),
          share: size / both,
        })
      }
      offset += size
    })
  }
  visit(toolSide(layout), { x: 0, y: 0, width: 1, height: 1 })
  return { panes, dividers }
}

/** The least size of a node that gives each of its panes the least size. */
function minimumSize(node: LayoutNode, direction: SplitDirection): number {
  if (node.type === "pane")
    return direction === "row" ? MIN_PANE_WIDTH : MIN_PANE_HEIGHT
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
 * The share of a divider, kept where both sides have the least size. In an
 * area that is too small for that, a side can only grow.
 */
export function clampDividerShare(
  layout: SidebarLayout,
  divider: LayoutDivider,
  share: number,
  area: Size
) {
  const before = findNode(layout.root, divider.beforeId)
  const after = findNode(layout.root, divider.afterId)
  const space =
    divider.span * (divider.direction === "row" ? area.width : area.height)
  if (!before || !after || !(space > 0)) return divider.share
  const low = Math.min(
    divider.share,
    minimumSize(before, divider.direction) / space
  )
  const high = Math.max(
    divider.share,
    1 - minimumSize(after, divider.direction) / space
  )
  return Math.min(high, Math.max(low, share))
}

/** Whether a split keeps the least size of a pane, in an area of pixels. */
export function canSplitWithTab(
  layout: SidebarLayout,
  item: SidebarTabItem,
  paneId: string,
  side: PaneSide,
  area: Size
) {
  const next = splitWithTab(layout, item, paneId, side)
  if (next === layout) return false
  const added = paneOfItem(next, item)?.id
  // Half a pixel for the rounding of the fractions.
  return layoutRects(next)
    .panes.filter(({ pane }) => pane.id === added || pane.id === paneId)
    .every(
      ({ rect }) =>
        rect.width * area.width >= MIN_PANE_WIDTH - 0.5 &&
        rect.height * area.height >= MIN_PANE_HEIGHT - 0.5
    )
}

export type DropTarget =
  | { type: "strip"; paneId: string }
  | { type: "split"; paneId: string; side: PaneSide; rect: Rect }
  | { type: "pane"; paneId: string; rect: Rect }

/**
 * Where a dragged tab lands at a point of the area. Points and results are
 * in pixels from the corner of the area. An edge that cannot split counts
 * as the middle; the middle of the tab's own pane is no target.
 */
export function dropTargetAt(
  layout: SidebarLayout,
  item: SidebarTabItem,
  point: { x: number; y: number },
  area: Size
): DropTarget | null {
  const found = layoutRects(layout)
    .panes.map(({ pane, rect }) => ({
      pane,
      rect: {
        x: rect.x * area.width,
        y: rect.y * area.height,
        width: rect.width * area.width,
        height: rect.height * area.height,
      },
    }))
    .find(
      ({ rect }) =>
        point.x >= rect.x &&
        point.x < rect.x + rect.width &&
        point.y >= rect.y &&
        point.y < rect.y + rect.height
    )
  if (!found) return null
  const { pane, rect } = found
  if (point.y < rect.y + PANE_STRIP_HEIGHT)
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
  const edge = edges
    .filter(({ distance }) => distance < SPLIT_ZONE)
    .sort((left, right) => left.distance - right.distance)
    .find(({ side }) => canSplitWithTab(layout, item, pane.id, side, area))
  if (edge) {
    const row = edge.side === "left" || edge.side === "right"
    const width = row ? rect.width / 2 : rect.width
    const height = row ? rect.height : rect.height / 2
    return {
      type: "split",
      paneId: pane.id,
      side: edge.side,
      rect: {
        x: edge.side === "right" ? rect.x + width : rect.x,
        y: edge.side === "bottom" ? rect.y + height : rect.y,
        width,
        height,
      },
    }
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
 * unknown and double tabs go, and a pane without a tab closes.
 *
 * It reads the tools, and puts them next to a new conversation pane, so the
 * result has the conversation exactly once. Older versions stored the tools
 * only, and their width in another key: `width` is for them.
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
  const known = (item: unknown): item is SidebarTabItem => {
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
        .filter((item): item is SidebarTabItem => {
          if (!known(item) || seen.has(item)) return false
          seen.add(item)
          return true
        })
      const [first] = tabs
      if (!first) return null
      const shown = currentTabItem(node.shown)
      const has = (item: unknown): item is SidebarTabItem =>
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
      }
    }
    if (node.type !== "split") return null
    if (node.direction !== "row" && node.direction !== "column") return null
    const rawSizes = list(node.sizes)
    const children = list(node.children).flatMap((child, index) => {
      const next = visit(child, depth + 1)
      const size = rawSizes[index]
      const valid = typeof size === "number" && size > 0 && size < 1
      return next ? [{ next, size: valid ? size : null }] : []
    })
    if (children.length === 0) return null
    const equal = children.some(({ size }) => size === null)
    const sizes = children.map(({ size }) => (equal ? 1 : (size ?? 1)))
    const total = sizes.reduce((sum, size) => sum + size, 0)
    return {
      type: "split",
      id,
      direction: node.direction,
      children: children.map(({ next }) => next),
      sizes: sizes.map((size) => size / total),
    }
  }
  const storedRoot = record(stored.root)
  const sides = list(storedRoot?.children)
  const conversationIndex = sides.findIndex((side) =>
    list(record(side)?.tabs).includes("conversation")
  )
  const full =
    storedRoot?.direction === "row" &&
    sides.length === 2 &&
    conversationIndex >= 0
  const toolIndex = 1 - conversationIndex
  const storedTools = full ? sides[toolIndex] : storedRoot
  // The user closed all tabs.
  const empty = Array.isArray(record(storedTools)?.tabs)
  const tools = visit(storedTools, 0) ?? (empty ? emptyPane("p1") : null)
  if (!tools) return null
  const place = record(stored.terminalPlace)
  return collapse({
    root: withConversation(
      tools,
      cleanToolWidth(
        full ? list(storedRoot?.sizes)[toolIndex] : undefined,
        cleanToolWidth(width)
      ),
      !full || conversationIndex === 0
    ),
    focus: list(stored.focus).filter(
      (id): id is string => typeof id === "string"
    ),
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
  })
}
