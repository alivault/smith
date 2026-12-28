import { describe, expect, test } from "vite-plus/test"

import "@/features/smith/plugins"
import {
  GIT_CHANGES_TAB,
  GIT_HISTORY_TAB,
} from "@/features/smith/plugins/git-tabs"
import {
  activeFileOf,
  arriveTab,
  canSplitWithTab,
  clampDividerShare,
  closeTabs,
  createLayout,
  dropTargetAt,
  focusedPane,
  hideTerminal,
  inheritedLayout,
  isItemShown,
  layoutForFolder,
  layoutPanes,
  layoutRects,
  moveTab,
  nextPane,
  openDocumentTab,
  openTab,
  paneOfItem,
  parseLayout,
  pinTab,
  resizePanes,
  selectTab,
  setPaneTree,
  showTerminal,
  splitWithTab,
  visibleLayout,
  type LayoutNode,
  type SidebarLayout,
} from "@/features/smith/right-sidebar-layout"
import type { SidebarTabItem } from "@/features/smith/tab-row"

const CHANGES = GIT_CHANGES_TAB
const HISTORY = GIT_HISTORY_TAB
const AREA = { width: 1000, height: 800 }
const tabs = (...items: Array<SidebarTabItem>) => createLayout(items)

/** `row(changes* | column(files* | history*))`; `*` marks the shown tab. */
function draw(node: LayoutNode): string {
  if (node.type === "split")
    return `${node.direction}(${node.children.map(draw).join(" | ")})`
  return node.tabs
    .map(
      (tab) =>
        `${tab.replace("plugin:git:", "")}${tab === node.shown ? "*" : ""}`
    )
    .join(" ")
}
const show = (layout: SidebarLayout) => draw(layout.root)

function sizes(layout: SidebarLayout) {
  return layout.root.type === "split"
    ? layout.root.sizes.map((size) => Math.round(size * 1000) / 1000)
    : []
}

const DIFF = "commit-diff:k"
const diff = { kind: "commit-diff", key: "k", title: "A commit", data: {} }

/**
 * Each tab is in one pane, sizes add up to 1, and only the pane of a
 * layout without a tab is empty.
 */
function expectSound(layout: SidebarLayout) {
  const panes = layoutPanes(layout.root)
  const all = panes.flatMap((pane) => pane.tabs)
  expect(new Set(all).size).toBe(all.length)
  if (all.length === 0) {
    expect(panes).toHaveLength(1)
    expect(panes[0].shown).toBeNull()
  } else for (const pane of panes) expect(pane.tabs).toContain(pane.shown)
  const visit = (node: LayoutNode) => {
    if (node.type === "pane") return
    expect(node.children.length).toBeGreaterThan(1)
    expect(node.sizes.reduce((sum, size) => sum + size, 0)).toBeCloseTo(1)
    for (const child of node.children) {
      if (child.type === "split")
        expect(child.direction).not.toBe(node.direction)
      visit(child)
    }
  }
  visit(layout.root)
  // A stored layout reads back the same.
  expect(parseLayout(JSON.parse(JSON.stringify(layout)))).toEqual(layout)
}

describe("split and move", () => {
  test("a split makes a pane at each side", () => {
    const start = tabs(CHANGES, "files")
    const pane = layoutPanes(start.root)[0].id
    const at = (side: "left" | "right" | "top" | "bottom") => {
      const next = splitWithTab(start, "files", pane, side)
      expectSound(next)
      expect(focusedPane(next).tabs).toEqual(["files"])
      return show(next)
    }
    expect(at("right")).toBe("row(changes* | files*)")
    expect(at("left")).toBe("row(files* | changes*)")
    expect(at("bottom")).toBe("column(changes* | files*)")
    expect(at("top")).toBe("column(files* | changes*)")
  })

  test("the only tab of a pane does not split its own pane", () => {
    const start = tabs(CHANGES)
    expect(splitWithTab(start, CHANGES, "p1", "right")).toBe(start)
  })

  test("splits nest, and a row in a row is one row", () => {
    let layout = tabs(CHANGES, HISTORY, "files", "terminal")
    layout = splitWithTab(layout, "files", "p1", "right")
    layout = splitWithTab(layout, HISTORY, "p1", "right")
    expect(show(layout)).toBe("row(changes* terminal | history* | files*)")
    expect(sizes(layout)).toEqual([0.25, 0.25, 0.5])
    layout = splitWithTab(
      layout,
      "terminal",
      paneOfItem(layout, "files")!.id,
      "bottom"
    )
    expect(show(layout)).toBe(
      "row(changes* | history* | column(files* | terminal*))"
    )
    expectSound(layout)
  })

  test("the last tab that leaves a pane closes it, and splits collapse", () => {
    let layout = tabs(CHANGES, HISTORY, "files")
    layout = splitWithTab(layout, "files", "p1", "right")
    const right = paneOfItem(layout, "files")!.id
    layout = splitWithTab(layout, HISTORY, right, "bottom")
    expect(show(layout)).toBe("row(changes* | column(files* | history*))")
    layout = moveTab(layout, HISTORY, "p1")
    expect(show(layout)).toBe("row(changes history* | files*)")
    layout = closeTabs(layout, ["files"])
    expect(show(layout)).toBe("changes history*")
    expectSound(layout)
  })

  test("a pane that is alone with a tab moves to another side", () => {
    const layout = splitWithTab(tabs(CHANGES, "files"), "files", "p1", "right")
    expect(show(splitWithTab(layout, "files", "p1", "bottom"))).toBe(
      "column(changes* | files*)"
    )
    expect(show(splitWithTab(layout, CHANGES, "p2", "right"))).toBe(
      "row(files* | changes*)"
    )
  })

  test("a move puts a tab at the drop position and shows it", () => {
    let layout = tabs(CHANGES, HISTORY, "files", "issues")
    layout = splitWithTab(layout, "issues", "p1", "right")
    layout = moveTab(layout, "issues", "p1", HISTORY)
    expect(show(layout)).toBe("changes issues* history files")
    layout = moveTab(layout, "issues", "p1")
    expect(show(layout)).toBe("changes history files issues*")
    expect(moveTab(layout, "issues", "p1")).toBe(layout)
    // An order change does not change the shown tab.
    expect(show(moveTab(layout, CHANGES, "p1", "issues"))).toBe(
      "history files changes issues*"
    )
  })

  test("the neighbour before a closed pane takes its space", () => {
    let layout = tabs(CHANGES, HISTORY, "files")
    layout = splitWithTab(layout, "files", "p1", "right")
    layout = splitWithTab(layout, HISTORY, "p1", "right")
    expect(sizes(layout)).toEqual([0.25, 0.25, 0.5])
    expect(sizes(closeTabs(layout, [HISTORY]))).toEqual([0.5, 0.5])
  })

  test("next pane goes round in reading order", () => {
    const layout = splitWithTab(tabs(CHANGES, "files"), "files", "p1", "right")
    const right = paneOfItem(layout, "files")!.id
    expect(nextPane(layout, "p1")?.id).toBe(right)
    expect(nextPane(layout, right)?.id).toBe("p1")
    expect(nextPane(tabs(CHANGES), "p1")).toBeUndefined()
  })
})

describe("open and close", () => {
  test("an open tab is selected in its pane", () => {
    let layout = splitWithTab(tabs(CHANGES, "files"), "files", "p1", "right")
    layout = selectTab(layout, CHANGES)
    layout = openTab(layout, "files")
    expect(focusedPane(layout).tabs).toEqual(["files"])
    expect(show(layout)).toBe("row(changes* | files*)")
  })

  test("a file goes to the last used pane with a file, else the focused", () => {
    let layout = splitWithTab(tabs(CHANGES, "files"), "files", "p1", "right")
    layout = openTab(layout, "file:a.ts", { pin: true })
    expect(show(layout)).toBe("row(changes* | files file:a.ts*)")
    layout = selectTab(layout, CHANGES)
    layout = openTab(layout, "file:b.ts", { pin: true })
    expect(show(layout)).toBe("row(changes* | files file:a.ts file:b.ts*)")
    layout = selectTab(layout, CHANGES)
    layout = openDocumentTab(layout, diff)
    expect(show(layout)).toBe(
      "row(changes* | files file:a.ts file:b.ts document:commit-diff:k*)"
    )
    // A tool opens in the focused pane, or in the pane of its "+".
    layout = selectTab(layout, CHANGES)
    expect(show(openTab(layout, HISTORY))).toMatch(/^row\(changes history\*/)
    expect(
      paneOfItem(
        openTab(layout, HISTORY, { paneId: paneOfItem(layout, "files")!.id }),
        HISTORY
      )?.tabs
    ).toContain("files")
    expectSound(layout)
  })

  test("a preview file replaces the preview before it, until it is pinned", () => {
    let layout = openTab(tabs(CHANGES), "file:a.ts")
    layout = openTab(layout, "file:b.ts")
    expect(show(layout)).toBe("changes file:b.ts*")
    layout = pinTab(layout, "file:b.ts")
    layout = openTab(layout, "file:c.ts")
    expect(show(layout)).toBe("changes file:b.ts file:c.ts*")
    // A move keeps the file.
    layout = splitWithTab(layout, "file:c.ts", "p1", "right")
    layout = moveTab(layout, "file:c.ts", "p1")
    expect(layoutPanes(layout.root)[0].preview).toBeUndefined()
  })

  test("closing shows the tab that showed before", () => {
    let layout = tabs(CHANGES, HISTORY, "files", "issues")
    layout = selectTab(selectTab(layout, "files"), "issues")
    layout = closeTabs(layout, ["issues"])
    expect(isItemShown(layout, "files")).toBe(true)
  })

  test("without a tab, one empty pane stays, and a document leaves its data", () => {
    let layout = openDocumentTab(tabs(CHANGES), diff)
    expect(layout.documents).toHaveLength(1)
    layout = splitWithTab(layout, `document:${DIFF}`, "p1", "right")
    layout = closeTabs(layout, [CHANGES, `document:${DIFF}`])
    expect(layout.documents).toEqual([])
    expect(layout.closedPlugins).toEqual([CHANGES])
    expect(layoutPanes(layout.root)).toHaveLength(1)
    expect(focusedPane(layout)).toMatchObject({ tabs: [], shown: null })
    expect(activeFileOf(layout)).toBe("")
    expectSound(layout)
    // A tab goes into the empty pane, also one that comes by itself.
    expect(show(arriveTab(layout, "browser"))).toBe("browser*")
    layout = openTab(layout, HISTORY, { paneId: focusedPane(layout).id })
    expect(show(layout)).toBe("history*")
    // Changes comes back before the history.
    layout = openTab(layout, CHANGES)
    expect(show(layout)).toBe("changes* history")
    expect(layout.closedPlugins).toEqual([])
    expectSound(layout)
  })

  test("a leading plugin tab goes before the tools, another one after them", () => {
    let layout = tabs("issues", "files")
    layout = openTab(layout, "plugin:todo")
    layout = arriveTab(layout, HISTORY)
    layout = arriveTab(layout, CHANGES)
    expect(show(layout)).toBe("changes history issues files plugin:todo*")
  })

  test("a browser that comes by itself does not take the view", () => {
    const layout = openTab(tabs(CHANGES, "files"), "files")
    const arrived = arriveTab(layout, "browser")
    expect(show(arrived)).toBe("changes browser files*")
    expect(arrived.browser).toBeUndefined()
    expect(closeTabs(arrived, ["browser"]).browser).toBe("closed")
    expect(openTab(layout, "browser").browser).toBe("opened")
  })

  test("the active file is of the last used pane, also beside the tree", () => {
    let layout = tabs(CHANGES, "files")
    layout = openTab(layout, "file:a.ts")
    expect(activeFileOf(layout)).toBe("a.ts")
    layout = selectTab(layout, "files")
    expect(activeFileOf(layout)).toBe("a.ts")
    layout = selectTab(layout, CHANGES)
    expect(activeFileOf(layout)).toBe("")
  })
})

describe("terminal shortcut", () => {
  test("the pane goes back to the tab before", () => {
    let layout = openTab(tabs(CHANGES, "files"), "files")
    layout = showTerminal(layout)
    expect(show(layout)).toBe("changes terminal* files")
    layout = hideTerminal(layout)
    expect(show(layout)).toBe("changes terminal files*")
  })

  test("a pane with only the terminal comes back at its place and size", () => {
    let layout = tabs(CHANGES, "files", "terminal")
    layout = splitWithTab(layout, "terminal", "p1", "bottom")
    layout = resizePanes(layout, "p1", paneOfItem(layout, "terminal")!.id, 0.7)
    layout = hideTerminal(layout)
    expect(show(layout)).toBe("changes* files")
    expectSound(layout)
    layout = showTerminal(layout)
    expect(show(layout)).toBe("column(changes* files | terminal*)")
    expect(sizes(layout)).toEqual([0.7, 0.3])
    expect(layout.terminalPlace).toBeUndefined()
    // A close by the user forgets the place.
    layout = showTerminal(closeTabs(layout, ["terminal"]))
    expect(show(layout)).toBe("changes terminal* files")
  })
})

describe("size", () => {
  test("a split keeps the least size", () => {
    const layout = tabs(CHANGES, "files")
    const can = (width: number, height: number, side: "right" | "bottom") =>
      canSplitWithTab(layout, "files", "p1", side, { width, height })
    expect(can(440, 800, "right")).toBe(true)
    expect(can(438, 800, "right")).toBe(false)
    expect(can(320, 320, "bottom")).toBe(true)
    expect(can(320, 318, "bottom")).toBe(false)
    expect(canSplitWithTab(tabs(CHANGES), CHANGES, "p1", "right", AREA)).toBe(
      false
    )
  })

  test("a divider stops at the least size, also of nested panes", () => {
    let layout = tabs(CHANGES, HISTORY, "files")
    layout = splitWithTab(layout, "files", "p1", "bottom")
    const bottom = paneOfItem(layout, "files")!.id
    layout = splitWithTab(layout, HISTORY, bottom, "right")
    const { dividers } = layoutRects(layout)
    const outer = dividers.find((divider) => divider.direction === "column")!
    expect(clampDividerShare(layout, outer, 0.01, AREA)).toBeCloseTo(0.2)
    expect(clampDividerShare(layout, outer, 0.99, AREA)).toBeCloseTo(0.8)
    // Too small for both: the layout stays, and a side can only grow.
    const small = { width: 1000, height: 200 }
    expect(clampDividerShare(layout, outer, 0.2, small)).toBe(0.5)
  })

  test("the panes and dividers fill the area", () => {
    let layout = tabs(CHANGES, HISTORY, "files")
    layout = splitWithTab(layout, "files", "p1", "right")
    layout = splitWithTab(
      layout,
      HISTORY,
      paneOfItem(layout, "files")!.id,
      "bottom"
    )
    const { panes, dividers } = layoutRects(layout)
    expect(panes.map(({ rect }) => rect)).toEqual([
      { x: 0, y: 0, width: 0.5, height: 1 },
      { x: 0.5, y: 0, width: 0.5, height: 0.5 },
      { x: 0.5, y: 0.5, width: 0.5, height: 0.5 },
    ])
    expect(dividers).toHaveLength(2)
    expect(dividers.map(({ x, y, length }) => ({ x, y, length }))).toEqual(
      expect.arrayContaining([
        { x: 0.5, y: 0, length: 1 },
        { x: 0.5, y: 0.5, length: 0.5 },
      ])
    )
  })
})

describe("drop target", () => {
  const layout = splitWithTab(
    tabs(CHANGES, HISTORY, "files"),
    "files",
    "p1",
    "right"
  )
  const right = paneOfItem(layout, "files")!.id
  const at = (item: SidebarTabItem, x: number, y: number, area = AREA) =>
    dropTargetAt(layout, item, { x, y }, area)

  test("the strip, the edges and the middle", () => {
    expect(at(CHANGES, 700, 20)).toEqual({ type: "strip", paneId: right })
    expect(at(CHANGES, 990, 400)).toMatchObject({
      type: "split",
      side: "right",
      rect: { x: 750, y: 0, width: 250, height: 800 },
    })
    expect(at(CHANGES, 510, 400)).toMatchObject({ side: "left" })
    expect(at(CHANGES, 750, 60)).toMatchObject({ side: "top" })
    expect(at(CHANGES, 750, 790)).toMatchObject({
      side: "bottom",
      rect: { y: 400, height: 400 },
    })
    expect(at(CHANGES, 750, 420)).toMatchObject({
      type: "pane",
      paneId: right,
      rect: { x: 500, y: 48, width: 500, height: 752 },
    })
    expect(at(CHANGES, 1200, 400)).toBeNull()
  })

  test("the middle of its own pane is no target, nor its only tab's edges", () => {
    expect(at(CHANGES, 250, 420)).toBeNull()
    expect(at("files", 990, 400)).toBeNull()
  })

  test("an edge that is too small counts as the middle", () => {
    const narrow = { width: 600, height: 800 }
    expect(at(CHANGES, 590, 420, narrow)).toMatchObject({ type: "pane" })
    // Near a corner, the edge that can split is used.
    expect(at(CHANGES, 590, 760, narrow)).toMatchObject({ side: "bottom" })
  })
})

describe("folder, inheritance, screen and storage", () => {
  test("another folder closes the files, the first folder keeps them", () => {
    let layout = openTab(tabs(CHANGES), "file:a.ts")
    layout = layoutForFolder(layout, "/a")
    expect(show(layout)).toBe("changes file:a.ts*")
    expect(layoutForFolder(layout, "/a")).toBe(layout)
    layout = layoutForFolder(layout, "/b")
    expect(show(layout)).toBe("changes*")
    expect(layout.cwd).toBe("/b")
  })

  test("an agent inherits the panes without files and arrived tabs", () => {
    let layout = arriveTab(tabs(CHANGES, "files"), "browser")
    layout = splitWithTab(layout, "files", "p1", "right")
    layout = openTab(layout, "file:a.ts")
    layout = splitWithTab(
      layout,
      "file:a.ts",
      paneOfItem(layout, "files")!.id,
      "bottom"
    )
    expect(show(inheritedLayout(layout))).toBe("row(changes* | files*)")
    // Closing the browser is for one agent.
    expect(
      inheritedLayout(closeTabs(layout, ["browser"])).browser
    ).toBeUndefined()
    expect(show(inheritedLayout(openTab(layout, "browser")))).toContain(
      "browser*"
    )
  })

  test("a tab that cannot show now stays in the layout", () => {
    let layout = tabs(CHANGES, "files", "terminal")
    layout = splitWithTab(layout, "terminal", "p1", "bottom")
    const visible = visibleLayout(layout, (item) => item !== "terminal")
    expect(show(visible)).toBe("changes* files")
    expect(focusedPane(visible).id).toBe("p1")
    expect(show(layout)).toBe("column(changes* files | terminal*)")
    // A change with IDs of the screen applies to the full layout.
    expect(show(splitWithTab(layout, "files", "p1", "right"))).toBe(
      "column(row(changes* | files*) | terminal*)"
    )
  })

  test("with no tab that can show, the screen has an empty pane", () => {
    const layout = splitWithTab(tabs(CHANGES, HISTORY), HISTORY, "p1", "bottom")
    const visible = visibleLayout(layout, () => false)
    expect(focusedPane(visible)).toMatchObject({ tabs: [], shown: null })
    // A tab that the user adds there goes to the full layout.
    const added = openTab(layout, "files", { paneId: focusedPane(visible).id })
    expect(isItemShown(added, "files")).toBe(true)
    expectSound(added)
  })

  test("a resize of the screen changes the full layout", () => {
    let layout = tabs(CHANGES, HISTORY, "files")
    layout = splitWithTab(layout, "files", "p1", "right")
    layout = splitWithTab(layout, HISTORY, "p1", "right")
    const visible = visibleLayout(layout, (item) => item !== HISTORY)
    const [divider] = layoutRects(visible).dividers
    const next = resizePanes(
      layout,
      divider.beforeId,
      divider.afterId,
      divider.share
    )
    expect(sizes(next)).toEqual([0.25, 0.25, 0.5])
  })

  test("the tree beside a file is of the pane", () => {
    const layout = setPaneTree(tabs(CHANGES), "p1", true)
    expectSound(layout)
    expect(setPaneTree(layout, "p1", false)).toEqual(tabs(CHANGES))
  })

  test("bad storage is repaired", () => {
    expect(parseLayout(null)).toBeNull()
    expect(parseLayout({ root: { type: "pane", id: "x" } })).toBeNull()
    const pane = (id: string, items: Array<string>) => ({
      type: "pane",
      id,
      tabs: items,
      shown: "nothing",
      recent: ["nothing"],
    })
    const layout = parseLayout({
      root: {
        type: "split",
        id: "s9",
        direction: "row",
        children: [
          pane("p1", ["files", "files", "unknown", "commit-diff:gone"]),
          pane("p2", ["files"]),
          pane("p3", [HISTORY]),
        ],
        sizes: [0.5, -1, 0.5],
      },
      focus: ["p7", "p3", 4],
    })!
    expect(show(layout)).toBe("row(files* | history*)")
    expect(layout.focus).toEqual(["p3"])
    expectSound(layout)
  })

  test("the git tabs of an older version keep their places", () => {
    const key = "commit-diff:commit:abc:src/a.ts"
    const layout = parseLayout({
      root: {
        type: "split",
        id: "s1",
        direction: "row",
        children: [
          {
            type: "pane",
            id: "p1",
            tabs: ["files", "review", `commit-diff:${key}`],
            shown: `commit-diff:${key}`,
            recent: ["review"],
          },
          {
            type: "pane",
            id: "p2",
            tabs: ["history", "file:a.ts"],
            shown: "history",
            recent: [],
          },
        ],
        sizes: [0.3, 0.7],
      },
      focus: ["p2"],
      cwd: "/a",
      diffs: [
        { key, commit: "abc", shortHash: "abc", title: "a.ts", mode: "commit" },
      ],
      closedPlugins: ["plugin:todo"],
    })!
    expect(show(layout)).toBe(
      `row(files changes document:commit-diff:${key}* | history* file:a.ts)`
    )
    expect(layout.documents).toEqual([
      {
        kind: "commit-diff",
        key,
        title: "a.ts",
        data: expect.objectContaining({ commit: "abc" }),
      },
    ])
    expect(layoutPanes(layout.root)[0].recent).toEqual([CHANGES])
    expect(layout.closedPlugins).toEqual(["plugin:todo"])
    expectSound(layout)
  })

  test("random changes keep the layout sound", () => {
    let seed = 7
    const random = (limit: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648
      return seed % limit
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
    let layout = createLayout(items)
    for (let step = 0; step < 500; step += 1) {
      const item = items[random(items.length)]
      const panes = layoutPanes(layout.root)
      const pane = panes[random(panes.length)].id
      layout = [
        () => splitWithTab(layout, item, pane, sides[random(4)]),
        () => moveTab(layout, item, pane, items[random(items.length)]),
        () => openTab(layout, item, { paneId: pane }),
        () => (random(3) ? layout : closeTabs(layout, [item])),
        () => hideTerminal(layout),
        () => showTerminal(layout),
      ][random(6)]()
      expectSound(layout)
    }
  })
})
