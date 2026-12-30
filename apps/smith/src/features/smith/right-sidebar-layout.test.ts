import { describe, expect, test } from "vite-plus/test"

import "@/features/smith/plugins"
import {
  GIT_CHANGES_TAB,
  GIT_HISTORY_TAB,
} from "@/features/smith/plugins/git-tabs"
import {
  activeFileOf,
  adjacentTab,
  arriveTab,
  canSplitWithTab,
  clampDividerDelta,
  closeTabs,
  createLayout,
  dropTargetAt,
  expandPane,
  fitLayout,
  focusedPane,
  focusPane,
  hideTerminal,
  inheritedLayout,
  isItemShown,
  layoutForFolder,
  layoutPanes,
  moveTab,
  nextPane,
  openDocumentTab,
  openSidePane,
  openTab,
  openTabWithRoom,
  paneOfItem,
  panesByFocus,
  parseLayout,
  pinTab,
  pixelsOf,
  placeLayout,
  resizePanes,
  selectTab,
  setPaneTree,
  showConversationAlone,
  shownPanes,
  showTerminal,
  shrinkPane,
  splitWithTab,
  stepOfShownTab,
  tabToClose,
  visibleLayout,
  type LayoutNode,
  type LayoutPane,
  type PaneSide,
  type SidebarLayout,
} from "@/features/smith/right-sidebar-layout"
import type { SidebarTabItem, TabRowItem } from "@/features/smith/tab-row"

const CHANGES = GIT_CHANGES_TAB
const HISTORY = GIT_HISTORY_TAB
const TALK = "conversation"
const AREA = { width: 1600, height: 800 }
/** The conversation (p0) and a pane with tools (p1). */
const tabs = (...items: Array<SidebarTabItem>) => createLayout(items)
const split = (
  layout: SidebarLayout,
  item: TabRowItem,
  paneId: string,
  side: PaneSide
) => splitWithTab(layout, item, paneId, side, AREA)
const move = (
  layout: SidebarLayout,
  item: TabRowItem,
  paneId: string,
  before?: TabRowItem
) => moveTab(layout, item, paneId, AREA, before)
const paneWith = (layout: SidebarLayout, item: string) =>
  paneOfItem(layout, item)!.id

/**
 * `row(talk* | 320 column(files* .5 | history* .5))`: `*` marks the shown
 * tab, and each child has its size, but not the one with the conversation.
 */
function draw(node: LayoutNode): string {
  if (node.type === "pane")
    return node.tabs
      .map(
        (tab) =>
          `${tab.replace("plugin:git:", "").replace(TALK, "talk")}${tab === node.shown ? "*" : ""}`
      )
      .join(" ")
  const children = node.children.map((child, index) => {
    const size = node.sizes[index]
    return `${size === 0 ? "" : `${Math.round(size * 100) / 100} `}${draw(child)}`
  })
  return `${node.direction}(${children.join(" | ")})`
}
const show = (layout: SidebarLayout) => draw(layout.root)

const DIFF = "commit-diff:k"
const diff = { kind: "commit-diff", key: "k", title: "A commit", data: {} }

/**
 * The conversation is there once, each tab is in one pane, no pane is empty,
 * the sizes follow the rule, and the panes fill an area.
 */
function expectSound(layout: SidebarLayout) {
  const panes = layoutPanes(layout.root)
  const all = panes.flatMap((pane) => pane.tabs)
  expect(all.filter((tab) => tab === TALK)).toEqual([TALK])
  expect(new Set(all).size).toBe(all.length)
  for (const pane of panes) {
    expect(pane.tabs).toContain(pane.shown)
    for (const tab of pane.recent) expect(pane.tabs).toContain(tab)
  }
  const ids = panes.map((pane) => pane.id)
  expect(new Set(ids).size).toBe(ids.length)
  for (const id of layout.focus) expect(ids).toContain(id)
  expect(layout.focus.length).toBeGreaterThan(0)
  if (layout.expanded) {
    expect(ids).toContain(layout.expanded)
    expect(ids.length).toBeGreaterThan(1)
  }
  const talks = (node: LayoutNode) =>
    layoutPanes(node).some((pane) => pane.tabs.includes(TALK))
  const visit = (node: LayoutNode) => {
    if (node.type === "pane") return
    expect(node.children.length).toBeGreaterThan(1)
    if (talks(node))
      node.children.forEach((child, index) => {
        const size = node.sizes[index]
        expect(Number.isInteger(size)).toBe(true)
        if (talks(child)) expect(size).toBe(0)
        else expect(size).toBeGreaterThan(0)
      })
    else {
      expect(node.sizes.reduce((sum, size) => sum + size, 0)).toBeCloseTo(1)
      expect(Math.min(...node.sizes)).toBeGreaterThan(0)
    }
    for (const child of node.children) {
      if (child.type === "split")
        expect(child.direction).not.toBe(node.direction)
      visit(child)
    }
  }
  visit(layout.root)
  const rects = rectsOf(layout)
  const space = rects.reduce(
    (sum, { width, height }) => sum + width * height,
    0
  )
  expect(space / (AREA.width * AREA.height)).toBeCloseTo(1, 4)
  for (const { width, height } of rects) {
    expect(width).toBeGreaterThan(0)
    expect(height).toBeGreaterThan(0)
  }
  // A stored layout reads back the same.
  expect(parseLayout(JSON.parse(JSON.stringify(layout)))).toEqual(layout)
}

function rectsOf(layout: SidebarLayout, area = AREA) {
  return placeLayout(fitLayout(layout, area)).panes.map(({ rect }) =>
    pixelsOf(rect, area)
  )
}

/** The rectangle of the pane of a tab: x, y, width, height. */
function place(layout: SidebarLayout, item: string, area = AREA) {
  const found = placeLayout(fitLayout(layout, area)).panes.find(({ pane }) =>
    (pane.tabs as Array<string>).includes(item)
  )!
  const { x, y, width, height } = pixelsOf(found.rect, area)
  return [x, y, width, height].map(Math.round)
}

describe("split and move", () => {
  test("a tool splits its pane at each side", () => {
    const start = tabs(CHANGES, "files")
    const at = (side: PaneSide) => {
      const next = split(start, "files", "p1", side)
      expectSound(next)
      expect(focusedPane(next).tabs).toEqual(["files"])
      return show(next)
    }
    expect(at("right")).toBe("row(talk* | 160 changes* | 160 files*)")
    expect(at("left")).toBe("row(talk* | 160 files* | 160 changes*)")
    expect(at("bottom")).toBe(
      "row(talk* | 320 column(0.5 changes* | 0.5 files*))"
    )
    expect(at("top")).toBe("row(talk* | 320 column(0.5 files* | 0.5 changes*))")
  })

  test("the only tab of a pane does not split its own pane", () => {
    const start = tabs(CHANGES)
    expect(split(start, CHANGES, "p1", "right")).toBe(start)
    expect(split(start, TALK, "p0", "left")).toBe(start)
  })

  test("a tool beside the conversation: half, but the conversation fits", () => {
    const start = tabs(CHANGES, "files")
    expect(show(split(start, "files", "p0", "left"))).toBe(
      "row(640 files* | talk* | 320 changes*)"
    )
    expect(show(split(start, "files", "p0", "bottom"))).toBe(
      "row(column(talk* | 400 files*) | 320 changes*)"
    )
    const narrow = { width: 1000, height: 800 }
    expect(show(splitWithTab(start, "files", "p0", "left", narrow))).toBe(
      "row(240 files* | talk* | 320 changes*)"
    )
    // A pane that moves as a whole keeps its size.
    expect(show(split(tabs("files"), "files", "p0", "left"))).toBe(
      "row(320 files* | talk*)"
    )
  })

  test("the conversation goes to each side, and the tool keeps its size", () => {
    const start = tabs("files")
    const at = (side: PaneSide) => {
      const next = split(start, TALK, "p1", side)
      expectSound(next)
      expect(focusedPane(next).tabs).toEqual([TALK])
      return show(next)
    }
    expect(at("right")).toBe("row(320 files* | talk*)")
    expect(at("left")).toBe("row(talk* | 320 files*)")
    expect(at("top")).toBe("column(talk* | 400 files*)")
    expect(at("bottom")).toBe("column(400 files* | talk*)")
  })

  test("the conversation goes between tools, and others keep their places", () => {
    let layout = split(tabs(CHANGES, "files"), "files", "p1", "bottom")
    layout = split(layout, TALK, paneWith(layout, "files"), "right")
    expect(show(layout)).toBe("column(400 changes* | row(320 files* | talk*))")
    expectSound(layout)
    expect(place(layout, CHANGES)).toEqual([0, 0, 1600, 400])
    expect(place(layout, TALK)).toEqual([320, 400, 1280, 400])
  })

  test("tabs join the conversation, and it joins tools", () => {
    let layout = move(tabs(CHANGES, "files"), "files", "p0")
    expect(show(layout)).toBe("row(talk files* | 320 changes*)")
    layout = move(layout, TALK, "p1", CHANGES)
    expect(show(layout)).toBe("row(1160 files* | talk* changes)")
    expectSound(layout)
    layout = move(layout, "files", "p1")
    expect(show(layout)).toBe("talk changes files*")
    layout = move(layout, TALK, "p1")
    expect(show(layout)).toBe("changes files* talk")
    // Out of its own pane, it takes half and leaves half.
    layout = split(layout, TALK, "p1", "right")
    expect(show(layout)).toBe("row(800 changes files* | talk*)")
    expectSound(layout)
  })

  test("splits nest, and a row in a row is one row", () => {
    let layout = createLayout(
      [CHANGES, HISTORY, "files", "terminal"],
      CHANGES,
      800
    )
    layout = split(layout, "files", "p1", "right")
    layout = split(layout, HISTORY, "p1", "right")
    expect(show(layout)).toBe(
      "row(talk* | 200 changes* terminal | 200 history* | 400 files*)"
    )
    layout = split(layout, "terminal", paneWith(layout, "files"), "bottom")
    expect(show(layout)).toBe(
      "row(talk* | 200 changes* | 200 history* | 400 column(0.5 files* | 0.5 terminal*))"
    )
    expectSound(layout)
  })

  test("the last tab that leaves a pane closes it, and splits collapse", () => {
    let layout = split(tabs(CHANGES, HISTORY, "files"), "files", "p1", "bottom")
    layout = split(layout, HISTORY, paneWith(layout, "files"), "right")
    expect(show(layout)).toBe(
      "row(talk* | 320 column(0.5 changes* | 0.5 row(0.5 files* | 0.5 history*)))"
    )
    layout = move(layout, HISTORY, "p1")
    expect(show(layout)).toBe(
      "row(talk* | 320 column(0.5 changes history* | 0.5 files*))"
    )
    layout = closeTabs(layout, ["files"])
    expect(show(layout)).toBe("row(talk* | 320 changes history*)")
    expectSound(layout)
  })

  test("a move puts a tab at the drop position and shows it", () => {
    let layout = tabs(CHANGES, HISTORY, "files", "issues")
    layout = split(layout, "issues", "p1", "right")
    layout = move(layout, "issues", "p1", HISTORY)
    expect(show(layout)).toBe("row(talk* | 320 changes issues* history files)")
    expect(move(layout, "files", "p1")).toBe(layout)
    // An order change does not change the shown tab.
    expect(show(move(layout, CHANGES, "p1"))).toBe(
      "row(talk* | 320 issues* history files changes)"
    )
  })

  test("a tool takes the space of a closed pane, before the conversation", () => {
    let layout = split(tabs(CHANGES, "files"), "files", "p1", "right")
    expect(show(closeTabs(layout, [CHANGES]))).toBe("row(talk* | 320 files*)")
    expect(show(closeTabs(layout, ["files"]))).toBe("row(talk* | 320 changes*)")
    layout = split(layout, "files", "p0", "left")
    expect(show(layout)).toBe("row(160 files* | talk* | 320 changes*)")
    expect(show(closeTabs(layout, ["files"]))).toBe("row(talk* | 320 changes*)")
  })

  test("next pane goes round in reading order", () => {
    const layout = split(tabs(CHANGES, "files"), "files", "p1", "right")
    expect(nextPane(layout, "p0")?.id).toBe("p1")
    expect(nextPane(layout, paneWith(layout, "files"))?.id).toBe("p0")
    expect(nextPane(createLayout(), "p0")).toBeUndefined()
  })
})

describe("open and close", () => {
  test("an open tab is selected in its pane", () => {
    let layout = split(tabs(CHANGES, "files"), "files", "p1", "right")
    layout = selectTab(layout, CHANGES)
    layout = openTab(layout, "files")
    expect(focusedPane(layout).tabs).toEqual(["files"])
  })

  test("nothing closes the conversation", () => {
    const layout = move(tabs(CHANGES, "files"), "files", "p0")
    expect(show(closeTabs(layout, [TALK, "files"]))).toBe(
      "row(talk* | 320 changes*)"
    )
    expect(closeTabs(createLayout(), [TALK])).toEqual(createLayout())
  })

  test("a new tab goes to the tools, also when the conversation has the focus", () => {
    let layout = split(tabs(CHANGES, "files"), "files", "p1", "bottom")
    layout = selectTab(selectTab(layout, CHANGES), TALK)
    layout = openTab(layout, "terminal")
    expect(paneOfItem(layout, "terminal")!.id).toBe("p1")
    layout = selectTab(layout, TALK)
    layout = openTab(layout, "file:a.ts", { pin: true })
    expect(paneOfItem(layout, "file:a.ts")!.id).toBe("p1")
    // Without a pane of tools, a lone conversation gets one at its right.
    expect(show(openTab(createLayout(), "files"))).toBe(
      "row(talk* | 320 files*)"
    )
    // The user put tools behind the conversation: they stay together.
    const joined = move(tabs("files"), "files", "p0")
    expect(show(openTab(joined, "terminal"))).toBe("talk terminal* files")
    // The "+" of its pane.
    expect(show(openTab(joined, "browser", { paneId: "p0" }))).toBe(
      "talk browser* files"
    )
  })

  test("a file goes to the last used pane with a file, else the last tools", () => {
    let layout = split(tabs(CHANGES, "files"), "files", "p1", "bottom")
    layout = openTab(layout, "file:a.ts", { pin: true })
    layout = selectTab(layout, CHANGES)
    layout = openTab(layout, "file:b.ts", { pin: true })
    layout = selectTab(layout, CHANGES)
    layout = openDocumentTab(layout, diff)
    expect(paneOfItem(layout, "files")!.tabs).toEqual([
      "files",
      "file:a.ts",
      "file:b.ts",
      `document:${DIFF}`,
    ])
    // A tool opens in the focused pane, or in the pane of its "+".
    layout = selectTab(layout, CHANGES)
    expect(paneWith(openTab(layout, HISTORY), HISTORY)).toBe("p1")
    const other = paneWith(layout, "files")
    expect(paneWith(openTab(layout, HISTORY, { paneId: other }), HISTORY)).toBe(
      other
    )
    expectSound(layout)
  })

  test("a preview file replaces the preview before it, until it is pinned", () => {
    let layout = openTab(createLayout(), "file:a.ts")
    layout = openTab(layout, "file:b.ts")
    expect(show(layout)).toBe("row(talk* | 320 file:b.ts*)")
    layout = pinTab(layout, "file:b.ts")
    layout = openTab(layout, "file:c.ts")
    expect(show(layout)).toBe("row(talk* | 320 file:b.ts file:c.ts*)")
    // A move keeps the file.
    layout = split(layout, "file:c.ts", "p1", "right")
    layout = move(layout, "file:c.ts", "p1")
    expect(paneOfItem(layout, "file:c.ts")!.preview).toBeUndefined()
  })

  test("closing shows the tab that showed before", () => {
    let layout = tabs(CHANGES, HISTORY, "files", "issues")
    layout = selectTab(selectTab(layout, "files"), "issues")
    layout = closeTabs(layout, ["issues"])
    expect(isItemShown(layout, "files")).toBe(true)
  })

  test("the last tools close, and come back with their width", () => {
    let layout = openDocumentTab(createLayout([CHANGES], CHANGES, 500), diff)
    expect(layout.documents).toHaveLength(1)
    layout = closeTabs(layout, [CHANGES, `document:${DIFF}`])
    expect(show(layout)).toBe("talk*")
    expect(layout.documents).toEqual([])
    expect(layout.closedPlugins).toEqual([CHANGES])
    expect(activeFileOf(layout)).toBe("")
    expectSound(layout)
    const open = (from: SidebarLayout, can = true) =>
      openSidePane(from, () => can, ["files"], 2000)
    expect(show(open(layout))).toBe("row(talk* | 500 changes*)")
    expect(open(layout).closedPlugins).toEqual([])
    expect(open(layout).lastSide).toBeUndefined()
    expect(open(layout, false)).toBe(layout)
    expect(show(open(createLayout()))).toBe("row(talk* | 320 files*)")
    // More tabs that closed together come back together.
    layout = closeTabs(tabs("files", "terminal"), ["files", "terminal"])
    expect(show(open(layout))).toBe("row(talk* | 320 terminal files*)")
  })

  test("a leading plugin tab goes before the tools, another one after them", () => {
    let layout = tabs("issues", "files")
    layout = openTab(layout, "plugin:todo")
    layout = arriveTab(layout, HISTORY)
    layout = arriveTab(layout, CHANGES)
    expect(show(layout)).toBe(
      "row(talk* | 320 changes history issues files plugin:todo*)"
    )
  })

  test("a browser that comes by itself does not take the view", () => {
    const layout = openTab(tabs(CHANGES, "files"), "files")
    const arrived = arriveTab(layout, "browser")
    expect(show(arrived)).toBe("row(talk* | 320 changes browser files*)")
    expect(arrived.browser).toBeUndefined()
    expect(closeTabs(arrived, ["browser"]).browser).toBe("closed")
    expect(openTab(layout, "browser").browser).toBe("opened")
    // Beside a lone conversation it waits in a hidden pane.
    const waits = arriveTab(createLayout(), "browser")
    expect(shownPanes(waits, true).map((pane) => pane.shown)).toEqual([TALK])
    expectSound(waits)
  })

  test("the active file is of the last used pane, also beside the tree", () => {
    let layout = tabs(CHANGES, "files")
    layout = openTab(layout, "file:a.ts")
    expect(activeFileOf(layout)).toBe("a.ts")
    layout = selectTab(layout, "files")
    expect(activeFileOf(layout)).toBe("a.ts")
    layout = selectTab(layout, TALK)
    expect(activeFileOf(layout)).toBe("a.ts")
    layout = selectTab(layout, CHANGES)
    expect(activeFileOf(layout)).toBe("")
  })
})

describe("expanded pane", () => {
  const layout = split(tabs(CHANGES, "files"), "files", "p1", "bottom")
  const files = paneWith(layout, "files")
  const shown = (of: SidebarLayout, fits = true) =>
    shownPanes(of, fits).map((pane) => pane.shown)

  test("it shows alone, and the others come back at their places", () => {
    const expanded = expandPane(layout, files)
    expect(shown(expanded)).toEqual(["files"])
    expect(expanded.root).toBe(layout.root)
    expectSound(expanded)
    expect(shown(shrinkPane(expanded))).toEqual([TALK, CHANGES, "files"])
    expect(shrinkPane(layout)).toBe(layout)
    // A single pane needs no expansion.
    expect(expandPane(createLayout(), "p0")).toEqual(createLayout())
  })

  test("what shows in another pane ends it, in its own pane not", () => {
    const expanded = expandPane(layout, files)
    for (const next of [
      selectTab(expanded, TALK),
      openTab(expanded, CHANGES),
      openTab(expanded, HISTORY, { paneId: "p1" }),
      focusPane(expanded, "p1"),
      move(expanded, "files", "p1"),
      split(expanded, CHANGES, "p0", "left"),
      showTerminal(selectTab(expanded, CHANGES)),
    ])
      expect(next.expanded).toBeUndefined()
    expect(openTab(expanded, "file:a.ts").expanded).toBe(files)
    expect(closeTabs(expanded, [CHANGES]).expanded).toBe(files)
    expect(arriveTab(expanded, "browser").expanded).toBe(files)
    expect(closeTabs(expanded, ["files"]).expanded).toBeUndefined()
    expect(
      visibleLayout(expanded, (item) => item !== "files").expanded
    ).toBeUndefined()
  })

  test("the conversation alone, also from behind a tab", () => {
    const behind = move(layout, "files", "p0")
    const next = showConversationAlone(behind)
    expect(shown(next)).toEqual([TALK])
    expect(next.expanded).toBe("p0")
    expect(shown(showConversationAlone(createLayout()))).toEqual([TALK])
  })

  test("a narrow window shows the pane that the user used last", () => {
    expect(shown(selectTab(layout, CHANGES), false)).toEqual([CHANGES])
    expect(shown(selectTab(layout, TALK), false)).toEqual([TALK])
    expect(shown(expandPane(layout, files), false)).toEqual(["files"])
  })
})

describe("terminal shortcut", () => {
  test("the pane goes back to the tab before", () => {
    let layout = openTab(tabs(CHANGES, "files"), "files")
    layout = showTerminal(layout)
    expect(show(layout)).toBe("row(talk* | 320 changes terminal* files)")
    layout = hideTerminal(layout)
    expect(show(layout)).toBe("row(talk* | 320 changes terminal files*)")
  })

  test("a pane with only the terminal comes back at its place and size", () => {
    const back = (layout: SidebarLayout) => {
      const hidden = hideTerminal(layout)
      expectSound(hidden)
      expect(paneOfItem(hidden, "terminal")).toBeUndefined()
      const again = showTerminal(hidden)
      expect(again.terminalPlace).toBeUndefined()
      expect(show(again)).toBe(show(layout))
      expectSound(again)
      return hidden
    }
    const start = tabs(CHANGES, "files", "terminal")
    const hidden = back(split(start, "terminal", "p1", "bottom"))
    back(split(start, "terminal", "p1", "right"))
    // Beside the conversation, with its pixels.
    back(split(start, "terminal", "p0", "bottom"))
    back(split(start, "terminal", "p0", "left"))
    back(tabs("terminal"))
    // A close by the user forgets the place.
    const closed = closeTabs(showTerminal(hidden), ["terminal"])
    expect(show(showTerminal(closed))).toContain("changes terminal* files")
  })
})

describe("size", () => {
  const three = split(
    split(
      createLayout([CHANGES, "files", "terminal"], CHANGES, 400),
      "files",
      "p0",
      "left"
    ),
    "terminal",
    "p0",
    "bottom"
  )

  test("the conversation gets the rest, at any depth", () => {
    expect(show(three)).toBe(
      "row(600 files* | column(talk* | 400 terminal*) | 400 changes*)"
    )
    expect(place(three, "files")).toEqual([0, 0, 600, 800])
    expect(place(three, TALK)).toEqual([600, 0, 600, 400])
    expect(place(three, "terminal")).toEqual([600, 400, 600, 400])
    expect(place(three, CHANGES)).toEqual([1200, 0, 400, 800])
    // For CSS: a wider area gives more to the conversation only.
    const talk = placeLayout(three).panes.find(({ pane }) => pane.id === "p0")!
    expect(talk.rect).toEqual({
      x: { part: 0, px: 600 },
      y: { part: 0, px: 0 },
      width: { part: 1, px: -1000 },
      height: { part: 1, px: -400 },
    })
  })

  test("a small area takes from the tools first, and keeps the layout", () => {
    const small = { width: 1140, height: 500 }
    // 700 pixels for two tools of 600 and 400.
    expect(place(three, "files", small)[2]).toBe(396)
    expect(place(three, CHANGES, small)[2]).toBe(304)
    expect(place(three, TALK, small).slice(2)).toEqual([440, 280])
    // Below all the least sizes, each gets its part.
    const tiny = { width: 440, height: 220 }
    expect(place(three, "files", tiny)[2]).toBe(110)
    expect(place(three, TALK, tiny)).toEqual([110, 0, 220, 140])
  })

  test("a split keeps the least sizes", () => {
    const layout = createLayout([CHANGES, "files"], CHANGES, 440)
    const can = (
      item: TabRowItem,
      pane: string,
      side: PaneSide,
      width = 1600,
      height = 800
    ) => canSplitWithTab(layout, item, pane, side, { width, height })
    expect(can("files", "p1", "right")).toBe(true)
    expect(can("files", "p1", "right", 870)).toBe(false)
    expect(can("files", "p1", "bottom", 1600, 320)).toBe(true)
    expect(can("files", "p1", "bottom", 1600, 318)).toBe(false)
    expect(can("files", "p0", "left", 1100)).toBe(true)
    expect(can("files", "p0", "left", 1090)).toBe(false)
    expect(can("files", "p0", "bottom", 1600, 440)).toBe(true)
    expect(can("files", "p0", "bottom", 1600, 430)).toBe(false)
    expect(can(TALK, "p1", "right")).toBe(true)
    expect(can(TALK, "p1", "bottom", 1600, 430)).toBe(false)
    expect(can(TALK, "p0", "right")).toBe(false)
  })

  const lineBetween = (
    layout: SidebarLayout,
    before: string,
    after: string
  ) => {
    const findIn = (id: string, item: string) => paneWith(layout, item) === id
    return placeLayout(layout).dividers.find(
      (line) => findIn(line.beforeId, before) && findIn(line.afterId, after)
    )!
  }

  test("a line beside the conversation changes the pixels of the tool", () => {
    const layout = split(tabs(CHANGES, "files"), "files", "p0", "left")
    const right = lineBetween(layout, TALK, CHANGES)
    expect(show(resizePanes(layout, right, -80.4, AREA))).toBe(
      "row(640 files* | talk* | 400 changes*)"
    )
    const left = lineBetween(layout, "files", TALK)
    expect(show(resizePanes(layout, left, -40, AREA))).toBe(
      "row(600 files* | talk* | 320 changes*)"
    )
    const clamp = (line: typeof left, delta: number, growth?: number) =>
      clampDividerDelta(layout, line, delta, AREA, growth)
    expect(clamp(left, -900)).toBe(-420)
    expect(clamp(left, 900)).toBe(200)
    expect(clamp(right, -900)).toBe(-200)
    expect(clamp(right, 900)).toBe(100)
    // The left sidebar can give 50 more.
    expect([left.grows, right.grows]).toEqual([false, true])
    expect(clamp(right, -900, 50)).toBe(-250)
  })

  test("a line between tools beside the conversation keeps their sum", () => {
    const layout = split(
      createLayout([CHANGES, "files"], CHANGES, 600),
      "files",
      "p1",
      "right"
    )
    const line = lineBetween(layout, CHANGES, "files")
    expect(show(resizePanes(layout, line, 50, AREA))).toBe(
      "row(talk* | 350 changes* | 250 files*)"
    )
  })

  test("a line in a split of tools changes the parts", () => {
    let layout = createLayout([CHANGES, HISTORY, "files"], CHANGES, 800)
    layout = split(layout, "files", "p1", "bottom")
    layout = split(layout, HISTORY, paneWith(layout, "files"), "right")
    const outer = placeLayout(layout).dividers.find(
      (line) => line.direction === "column"
    )!
    expect(clampDividerDelta(layout, outer, -900, AREA)).toBeCloseTo(-240)
    expect(clampDividerDelta(layout, outer, 900, AREA)).toBeCloseTo(240)
    expect(show(resizePanes(layout, outer, 80, AREA))).toContain(
      "column(0.6 changes* | 0.4 row("
    )
    // Too small for both: a side can only grow.
    const small = { width: 1600, height: 200 }
    expect(clampDividerDelta(layout, outer, -20, small)).toBeCloseTo(0)
  })

  test("a resize of the screen changes the full layout", () => {
    let layout = split(tabs(CHANGES, HISTORY, "files"), "files", "p1", "bottom")
    layout = split(layout, HISTORY, "p1", "right")
    const visible = visibleLayout(layout, (item) => item !== HISTORY)
    const line = placeLayout(visible).dividers.find(
      ({ direction }) => direction === "column"
    )!
    expect(show(resizePanes(layout, line, 80, AREA))).toBe(
      "row(talk* | 320 column(0.6 row(0.5 changes* | 0.5 history*) | 0.4 files*))"
    )
  })
})

describe("drop target", () => {
  let layout = createLayout([CHANGES, HISTORY, "files"], CHANGES, 1000)
  layout = split(layout, "files", "p1", "right")
  const right = paneWith(layout, "files")
  // The conversation has 600, Changes 500, and the files 500 pixels.
  const at = (item: TabRowItem, x: number, y: number, area = AREA) =>
    dropTargetAt(layout, item, { x, y }, area)

  test("the strip, the edges and the middle", () => {
    expect(at(CHANGES, 1300, 20)).toEqual({ type: "strip", paneId: right })
    expect(at(CHANGES, 1590, 400)).toMatchObject({
      type: "split",
      side: "right",
      rect: { x: 1350, y: 0, width: 250, height: 800 },
    })
    expect(at(CHANGES, 1110, 400)).toMatchObject({ side: "left" })
    expect(at(CHANGES, 1350, 60)).toMatchObject({ side: "top" })
    expect(at(CHANGES, 1350, 790)).toMatchObject({
      side: "bottom",
      rect: { y: 400, height: 400 },
    })
    expect(at(CHANGES, 1350, 420)).toMatchObject({
      type: "pane",
      paneId: right,
      rect: { x: 1100, y: 48, width: 500, height: 752 },
    })
    expect(at(CHANGES, 1700, 400)).toBeNull()
  })

  test("the middle of its own pane is no target, nor its only tab's edges", () => {
    expect(at(CHANGES, 850, 420)).toBeNull()
    expect(at("files", 1590, 400)).toBeNull()
  })

  test("an edge that is too small counts as the middle", () => {
    // The conversation has no 220 pixels to give at its side.
    expect(at("files", 590, 420)).toMatchObject({ type: "pane", paneId: "p0" })
    // Near a corner, the edge that can split is used.
    expect(at("files", 590, 760)).toMatchObject({ side: "bottom" })
  })

  test("a lone conversation has no strip: its header takes the tab", () => {
    expect(at(CHANGES, 300, 20)).toMatchObject({ side: "top" })
    expect(at(CHANGES, 300, 400)).toMatchObject({ type: "pane", paneId: "p0" })
    const joined = move(layout, HISTORY, "p0")
    expect(dropTargetAt(joined, CHANGES, { x: 300, y: 20 }, AREA)).toEqual({
      type: "strip",
      paneId: "p0",
    })
  })

  test("the conversation shows the place that it gets", () => {
    expect(at(TALK, 1590, 400)).toMatchObject({
      type: "split",
      side: "right",
      rect: { x: 1000, y: 0, width: 600, height: 800 },
    })
    // The others keep their pixels.
    expect(show(split(layout, TALK, right, "right"))).toBe(
      "row(500 changes* history | 500 files* | talk*)"
    )
  })
})

describe("folder, inheritance, screen and storage", () => {
  test("another folder closes the files, the first folder keeps them", () => {
    let layout = openTab(tabs(CHANGES), "file:a.ts")
    layout = layoutForFolder(layout, "/a")
    expect(show(layout)).toContain("changes file:a.ts*")
    expect(layoutForFolder(layout, "/a")).toBe(layout)
    layout = layoutForFolder(layout, "/b")
    expect(show(layout)).toBe("row(talk* | 320 changes*)")
    expect(layout.cwd).toBe("/b")
    // The files of a folder do not come back in another one.
    const files = layoutForFolder(openTab(createLayout(), "file:a.ts"), "/a")
    const next = layoutForFolder(files, "/b")
    expect(show(next)).toBe("talk*")
    expect(show(openSidePane(next, () => true, ["terminal"], 2000))).toContain(
      "terminal*"
    )
  })

  test("an agent inherits the panes without files and arrived tabs", () => {
    let layout = arriveTab(tabs(CHANGES, "files"), "browser")
    layout = split(layout, "files", "p1", "bottom")
    layout = openTab(layout, "file:a.ts")
    layout = split(layout, "file:a.ts", "p0", "left")
    expect(show(inheritedLayout(layout))).toBe(
      "row(talk* | 320 column(0.5 changes* | 0.5 files*))"
    )
    // Closing the browser is for one agent.
    expect(
      inheritedLayout(closeTabs(layout, ["browser"])).browser
    ).toBeUndefined()
    expect(show(inheritedLayout(openTab(layout, "browser")))).toContain(
      "browser*"
    )
  })

  test("a tab that cannot show now stays in the layout", () => {
    const layout = split(
      tabs(CHANGES, "files", "terminal"),
      "terminal",
      "p1",
      "bottom"
    )
    const visible = visibleLayout(layout, (item) => item !== "terminal")
    expect(show(visible)).toBe("row(talk* | 320 changes* files)")
    expect(show(visibleLayout(layout, () => false))).toBe("talk*")
    // A change with IDs of the screen applies to the full layout.
    expect(show(split(layout, "files", "p1", "right"))).toBe(
      "row(talk* | 320 column(0.5 row(0.5 changes* | 0.5 files*) | 0.5 terminal*))"
    )
  })

  test("the tree beside a file is of the pane", () => {
    const layout = setPaneTree(tabs(CHANGES), "p1", true)
    expectSound(layout)
    expect(setPaneTree(layout, "p1", false)).toEqual(tabs(CHANGES))
  })

  const pane = (id: string, items: Array<string>, shown = items[0]) => ({
    type: "pane",
    id,
    tabs: items,
    shown,
  })
  const splitOf = (
    id: string,
    direction: string,
    children: Array<unknown>,
    sizes: unknown
  ) => ({ type: "split", id, direction, children, sizes })
  const read = (root: unknown, width?: number, rest = {}) => {
    const layout = parseLayout({ root, ...rest }, width)!
    expectSound(layout)
    return show(layout)
  }

  test("bad storage is repaired", () => {
    expect(parseLayout(null)).toBeNull()
    expect(parseLayout({ root: { type: "pane", id: "x" } })).toBeNull()
    expect(
      read(
        splitOf(
          "s9",
          "row",
          [
            pane("p1", ["files", "files", "unknown", "commit-diff:gone"], "no"),
            pane("p2", ["files"]),
            pane("p3", [HISTORY]),
          ],
          [0.5, -1, 0.5]
        ),
        undefined,
        { focus: ["p7", "p3", 4], expanded: "p2", lastSide: 4 }
      )
    ).toBe("row(talk* | 160 files* | 160 history*)")
  })

  test("a layout with only the tools: the conversation comes to it", () => {
    const tools = splitOf(
      "s1",
      "row",
      [pane("p1", [CHANGES]), pane("p2", ["files"])],
      [0.3, 0.7]
    )
    expect(read(tools, 500)).toBe("row(talk* | 150 changes* | 350 files*)")
    expect(read(tools)).toBe("row(talk* | 96 changes* | 224 files*)")
    expect(read({ ...tools, direction: "column" }, 500)).toBe(
      "row(talk* | 500 column(0.3 changes* | 0.7 files*))"
    )
    const layout = parseLayout({ root: tools, focus: ["p2"] }, 500)!
    // A narrow window shows the conversation first.
    expect(layout.focus).toEqual(["p0", "p2"])
    // All tabs were closed.
    expect(read({ type: "pane", id: "p1", tabs: [], shown: null })).toBe(
      "talk*"
    )
  })

  test("a layout with the conversation fixed beside the tools", () => {
    const talk = pane("p0", [TALK])
    const tools = splitOf(
      "s1",
      "row",
      [pane("p1", [CHANGES]), pane("p2", ["files"])],
      [0.25, 0.75]
    )
    expect(read(splitOf("s0", "row", [talk, tools], [0, 400]), 999)).toBe(
      "row(talk* | 100 changes* | 300 files*)"
    )
    expect(
      read(
        splitOf(
          "s0",
          "row",
          [talk, { ...tools, direction: "column" }],
          [0, 400]
        )
      )
    ).toBe("row(talk* | 400 column(0.25 changes* | 0.75 files*))")
    const empty = { type: "pane", id: "p1", tabs: [], shown: null }
    expect(read(splitOf("s0", "row", [talk, empty], [0, 400]))).toBe("talk*")
  })

  test("a bad conversation in storage is repaired", () => {
    const files = pane("p1", ["files"])
    const row = (sizes: unknown, talk = pane("p0", [TALK])) =>
      read(splitOf("s0", "row", [talk, files], sizes), 333)
    expect(row(null)).toBe("row(talk* | 333 files*)")
    expect(row([0, "400"])).toBe("row(talk* | 333 files*)")
    expect(row([0, -1])).toBe("row(talk* | 333 files*)")
    expect(row([7, 1e9])).toBe("row(talk* | 8000 files*)")
    // Two of them; no ID twice.
    expect(
      row([0, 400], pane("p0", [TALK, TALK, "terminal"], "terminal"))
    ).toBe("row(talk terminal* | 400 files*)")
    expect(
      read(
        splitOf(
          "s0",
          "row",
          [
            pane("p0", ["files", TALK]),
            pane("p1", [TALK]),
            pane("p0", [CHANGES]),
          ],
          [300, 0, 300]
        )
      )
    ).toBe("files* talk")
    expect(read(pane("p0", ["files"]))).toBe("row(talk* | 320 files*)")
  })

  test("the git tabs of an older version keep their places", () => {
    const key = "commit-diff:commit:abc:src/a.ts"
    const layout = parseLayout({
      root: splitOf(
        "s1",
        "column",
        [
          {
            ...pane("p1", ["files", "review", `commit-diff:${key}`]),
            shown: `commit-diff:${key}`,
            recent: ["review"],
          },
          pane("p2", ["history", "file:a.ts"]),
        ],
        [0.3, 0.7]
      ),
      focus: ["p2"],
      cwd: "/a",
      diffs: [
        { key, commit: "abc", shortHash: "abc", title: "a.ts", mode: "commit" },
      ],
      closedPlugins: ["plugin:todo"],
    })!
    expect(show(layout)).toBe(
      `row(talk* | 320 column(0.3 files changes document:commit-diff:${key}* | 0.7 history* file:a.ts))`
    )
    expect(layout.documents).toEqual([
      {
        kind: "commit-diff",
        key,
        title: "a.ts",
        data: expect.objectContaining({ commit: "abc" }),
      },
    ])
    expect(paneOfItem(layout, "files")!.recent).toEqual([CHANGES])
    expect(layout.closedPlugins).toEqual(["plugin:todo"])
    expectSound(layout)
  })

  test("random changes keep the layout sound", () => {
    let seed = 7
    const random = (limit: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648
      return Math.floor((seed / 2147483648) * limit)
    }
    const items: Array<SidebarTabItem> = [
      CHANGES,
      HISTORY,
      "files",
      "terminal",
      "browser",
      "file:a.ts",
      "file:b.ts",
      "plugin:jobs",
    ]
    const sides = ["left", "right", "top", "bottom"] as const
    const areas = [
      AREA,
      { width: 700, height: 500 },
      { width: 3000, height: 1500 },
    ]
    let layout = createLayout(items)
    let deepest = 0
    for (let step = 0; step < 4000; step += 1) {
      const item = items[random(items.length)]
      const any: TabRowItem = random(4) ? item : TALK
      const panes = layoutPanes(layout.root)
      deepest = Math.max(deepest, panes.length)
      const pane = panes[random(panes.length)].id
      const area = areas[random(areas.length)]
      const lines = placeLayout(layout).dividers
      layout = [
        () => splitWithTab(layout, any, pane, sides[random(4)], area),
        () => splitWithTab(layout, any, pane, sides[random(4)], area),
        () => moveTab(layout, any, pane, area, items[random(items.length)]),
        () => openTab(layout, item, { paneId: pane }),
        () => openTab(layout, item),
        () => openTabWithRoom(layout, item, 700 + random(1500)),
        () => (random(3) ? layout : closeTabs(layout, [item, TALK])),
        () => hideTerminal(layout),
        () => showTerminal(layout),
        () => (random(9) ? layout : inheritedLayout(layout)),
        () => arriveTab(layout, item),
        () => (random(9) ? layout : closeTabs(layout, items)),
        () => openSidePane(layout, () => true, ["files"], 1400),
        () => expandPane(layout, pane),
        () => shrinkPane(layout),
        () => showConversationAlone(layout),
        () => selectTab(layout, any),
        () => {
          const line = lines[random(lines.length)]
          return line
            ? resizePanes(
                layout,
                line,
                clampDividerDelta(layout, line, random(900) - 450, AREA),
                AREA
              )
            : layout
        },
      ][random(18)]()
      expectSound(layout)
      const hidden = items[random(items.length)]
      expect(
        layoutPanes(visibleLayout(layout, (other) => other !== hidden).root)
          .flatMap((other) => other.tabs)
          .filter((tab) => tab === TALK)
      ).toHaveLength(1)
    }
    expect(deepest).toBeGreaterThan(4)
  })
})

describe("room for a file or the Browser", () => {
  const open = (
    layout: SidebarLayout,
    item: SidebarTabItem,
    areaWidth: number,
    paneId?: string
  ) => openTabWithRoom(layout, item, areaWidth, { paneId })
  const changes = createLayout([CHANGES], CHANGES)

  test("the pane gets wide, and the conversation keeps half", () => {
    expect(show(open(changes, "file:a", 2000))).toBe(
      "row(talk* | 840 changes file:a*)"
    )
    expect(show(open(changes, "browser", 1400))).toBe(
      "row(talk* | 700 changes browser*)"
    )
    expect(show(open(createLayout(), "browser", 1400))).toBe(
      "row(talk* | 700 browser*)"
    )
  })

  test("in a small window, the conversation keeps its least width", () => {
    expect(show(open(changes, "file:a", 860))).toBe(
      "row(talk* | 420 changes file:a*)"
    )
    expect(show(open(changes, "file:a", 700))).toBe(
      "row(talk* | 320 changes file:a*)"
    )
  })

  test("other tabs, and tabs that only show, change no width", () => {
    expect(show(open(changes, "terminal", 2000))).toContain("| 320 ")
    const both = openTab(changes, "file:a")
    expect(show(selectTab(selectTab(both, CHANGES), "file:a"))).toContain(
      "| 320 "
    )
  })

  test("the user's width for files stays, also a small or a large one", () => {
    const narrow = openTab(changes, "file:a", { pin: true })
    expect(show(open(narrow, "file:b", 2000))).toContain("| 320 ")
    const wide = createLayout([CHANGES], CHANGES, 1000)
    expect(show(open(wide, "file:a", 3000))).toContain("| 1000 ")
    expect(show(open(wide, "file:a", 1400))).toContain("| 1000 ")
  })

  test("a Browser that came by itself gets its room when it opens", () => {
    const arrived = arriveTab(createLayout(), "browser")
    expect(show(open(arrived, "browser", 1400))).toBe(
      "row(talk* | 700 browser*)"
    )
  })

  test("only the conversation gives the space", () => {
    const two = split(
      createLayout([CHANGES, "terminal"], CHANGES),
      "terminal",
      "p1",
      "right"
    )
    const next = open(two, "file:a", 2000, "p1")
    const [, first, second] =
      next.root.type === "split" && two.root.type === "split"
        ? next.root.sizes
        : []
    expect(first).toBeGreaterThan(320)
    expect(second).toBe(two.root.type === "split" ? two.root.sizes[2] : 0)
  })

  test("a pane below another gets the width of both", () => {
    const below = split(
      createLayout([CHANGES, "terminal"], CHANGES),
      "terminal",
      "p1",
      "bottom"
    )
    expect(show(open(below, "file:a", 1400, paneWith(below, "terminal")))).toBe(
      "row(talk* | 700 column(0.5 changes* | 0.5 terminal file:a*))"
    )
  })

  describe("the width comes back when they close", () => {
    const wide = open(changes, "file:a", 2000)
    const line = (layout: SidebarLayout) => placeLayout(layout).dividers[0]
    const resized = (layout: SidebarLayout, delta: number) =>
      resizePanes(layout, line(layout), delta, { width: 2000, height: 900 })

    test("of a file and of the Browser", () => {
      expect(show(closeTabs(wide, ["file:a"]))).toBe(show(changes))
      const page = open(changes, "browser", 1400)
      expect(show(closeTabs(page, ["browser"]))).toBe(show(changes))
      // Also after the page loads again.
      expect(
        show(
          closeTabs(parseLayout(JSON.parse(JSON.stringify(wide)))!, ["file:a"])
        )
      ).toBe(show(changes))
    })

    test("after the last one, also when the next file took its tab", () => {
      const next = open(wide, "file:b", 2000)
      expect(show(next)).toContain("| 840 changes file:b*")
      expect(show(closeTabs(next, ["file:b"]))).toBe(show(changes))
      const two = openTab(pinTab(wide, "file:a"), "file:b", { pin: true })
      const one = closeTabs(two, ["file:b"])
      expect(show(one)).toBe("row(talk* | 840 changes file:a*)")
      const hidden = selectTab(one, CHANGES)
      expect(show(closeTabs(hidden, ["file:a"]))).toBe(show(changes))
    })

    test("a Browser that waits in the narrow pane does not hold it", () => {
      const arrived = arriveTab(changes, "browser")
      const file = open(arrived, "file:a", 2000)
      expect(show(closeTabs(file, ["file:a"]))).toContain("| 320 changes*")
      const page = closeTabs(selectTab(file, "browser"), ["file:a"])
      expect(show(page)).toContain("| 840 ")
      expect(show(closeTabs(page, ["browser"]))).toBe(show(changes))
    })

    test("a side pane that closes opens again as it was", () => {
      const lone = closeTabs(open(createLayout(), "file:a", 2000), ["file:a"])
      expect(show(lone)).toBe("talk*")
      expect(show(openTab(lone, CHANGES))).toBe("row(talk* | 320 changes*)")
    })

    test("a width of the user for a file goes, for other tabs it stays", () => {
      expect(show(closeTabs(resized(wide, 100), ["file:a"]))).toBe(
        show(changes)
      )
      const list = resized(selectTab(wide, CHANGES), 100)
      expect(show(closeTabs(list, ["file:a"]))).toContain("| 740 changes*")
    })

    test("also of a tab that moved in the wide place, not of one that left", () => {
      const area = { width: 2000, height: 900 }
      const below = splitWithTab(wide, "file:a", "p1", "bottom", area)
      expect(show(below)).toContain("| 840 column(")
      expect(show(closeTabs(below, ["file:a"]))).toBe(show(changes))
      const left = splitWithTab(wide, "file:a", "p0", "left", area)
      expect(show(left)).toContain("| 840 changes*")
      expect(show(closeTabs(left, ["file:a"]))).toContain("| 840 changes*")
    })
  })
})

describe("the tab that a shortcut takes", () => {
  const pane = (tabs: Array<TabRowItem>, shown: TabRowItem): LayoutPane => ({
    type: "pane",
    id: tabs.join(),
    tabs,
    shown,
    recent: [],
  })
  const tools = (shown: TabRowItem) => pane([CHANGES, "files", HISTORY], shown)
  const talk = pane([TALK], TALK)

  test("goes round in the order of the tabs", () => {
    expect(adjacentTab([tools(CHANGES)], 1)).toBe("files")
    expect(adjacentTab([tools(HISTORY)], 1)).toBe(CHANGES)
    expect(adjacentTab([tools(CHANGES)], -1)).toBe(HISTORY)
  })
  test("skips a pane with one tab", () => {
    expect(adjacentTab([talk, tools(CHANGES)], 1)).toBe("files")
    expect(adjacentTab([talk], 1)).toBeUndefined()
  })
  test("moves one place, and stops at the ends", () => {
    const start = createLayout([CHANGES, "files", HISTORY], CHANGES)
    const after = (layout: SidebarLayout, offset: -1 | 1) => {
      const step = stepOfShownTab(panesByFocus(layout), offset)
      return step && move(layout, step.item, step.paneId, step.before)
    }
    const order = (layout: SidebarLayout) => paneOfItem(layout, CHANGES)!.tabs
    const first = after(start, 1)!
    expect(order(first)).toEqual(["files", CHANGES, HISTORY])
    const second = after(first, 1)!
    expect(order(second)).toEqual(["files", HISTORY, CHANGES])
    expect(after(second, 1)).toBeUndefined()
    expect(order(after(second, -1)!)).toEqual(["files", CHANGES, HISTORY])
    expect(after(start, -1)).toBeUndefined()
  })
  test("the tab to close is in the same pane, and never the conversation", () => {
    expect(tabToClose([talk, tools("files")])).toBe("files")
    expect(tabToClose([talk, pane(["files"], "files")])).toBe("files")
    expect(tabToClose([pane([TALK, CHANGES], CHANGES), talk])).toBe(CHANGES)
    expect(
      tabToClose([pane([TALK, CHANGES], TALK), tools("files")])
    ).toBeUndefined()
    expect(tabToClose([talk])).toBeUndefined()
  })
})
