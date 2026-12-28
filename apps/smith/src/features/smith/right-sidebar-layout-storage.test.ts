import { beforeEach, describe, expect, test } from "vite-plus/test"

import "@/features/smith/plugins"
import {
  GIT_CHANGES_TAB,
  GIT_HISTORY_TAB,
} from "@/features/smith/plugins/git-tabs"
import {
  arriveTab,
  closeTabs,
  createLayout,
  layoutPanes,
  openTab,
  setToolWidth,
  splitWithTab,
  toolSide,
  toolWidth,
  type SidebarLayout,
} from "@/features/smith/right-sidebar-layout"
import {
  AGENT_LIMIT,
  readLastSidebarOpen,
  rememberAgentSidebar,
  visitAgentSidebar,
} from "@/features/smith/right-sidebar-layout-storage"
import { LOCAL_MACHINE_ID } from "@/lib/smith/machine"

const CHANGES = GIT_CHANGES_TAB
const HISTORY = GIT_HISTORY_TAB
const items = new Map<string, string>()

beforeEach(() => {
  items.clear()
  Object.assign(globalThis, {
    window: {
      localStorage: {
        getItem: (key: string) => items.get(key) ?? null,
        setItem: (key: string, value: string) => void items.set(key, value),
        removeItem: (key: string) => void items.delete(key),
      },
    },
  })
})

const visit = (agentId?: string, machineId = LOCAL_MACHINE_ID) =>
  visitAgentSidebar(machineId, agentId, [])
const remember = (
  agentId: string | undefined,
  layout: SidebarLayout,
  { open = true, byUser = true } = {}
) => rememberAgentSidebar(LOCAL_MACHINE_ID, agentId, { open, layout }, byUser)
const tabsOf = (layout: SidebarLayout) =>
  layoutPanes(layout.root).map((pane) => pane.tabs)

const split = splitWithTab(
  createLayout([CHANGES, "files"]),
  "files",
  "p1",
  "right"
)

describe("per-agent layout", () => {
  test("each agent gets its panes back, also on another machine", () => {
    remember("a", split)
    remember("b", createLayout([CHANGES, HISTORY], HISTORY), {
      open: false,
    })
    expect(visit("a")).toEqual({ open: true, layout: split })
    expect(visit("b").open).toBe(false)
    expect(tabsOf(visit("b").layout)).toEqual([[CHANGES, HISTORY]])
    rememberAgentSidebar(
      "remote",
      "a",
      { open: true, layout: createLayout([CHANGES]) },
      true
    )
    expect(tabsOf(visit("a", "remote").layout)).toEqual([[CHANGES]])
    expect(visit("a").layout).toEqual(split)
  })

  test("the first visit takes the last layout one time, without files", () => {
    remember("a", openTab({ ...split, cwd: "/a" }, "file:a.ts"))
    expect(tabsOf(visit("b").layout)).toEqual([[CHANGES], ["files"]])
    remember("a", createLayout([CHANGES]))
    expect(tabsOf(visit("b").layout)).toEqual([[CHANGES], ["files"]])
    expect(tabsOf(visit("c").layout)).toEqual([[CHANGES]])
  })

  test("a change that comes by itself is not the last layout", () => {
    remember("a", split)
    remember("a", arriveTab(split, "browser"), { byUser: false })
    expect(visit("b").layout).toEqual(split)
    expect(tabsOf(visit("a").layout)).toEqual([[CHANGES, "browser"], ["files"]])
  })

  test("a draft keeps its files, and its agent continues with them", () => {
    const layout = openTab({ ...split, cwd: "/a" }, "file:a.ts")
    remember(undefined, layout)
    expect(visit().layout).toEqual(layout)
    // Another machine has other files.
    expect(tabsOf(visit(undefined, "remote").layout)).toEqual([
      [CHANGES],
      ["files"],
    ])
    const sidebar = visitAgentSidebar(LOCAL_MACHINE_ID, "new", [], {
      open: true,
      layout,
    })
    expect(sidebar.layout).toEqual(layout)
    expect(visit("new").layout).toEqual(layout)
    // The next draft starts without them.
    expect(tabsOf(visit().layout)).toEqual([[CHANGES], ["files"]])
  })

  test("plugin tabs come until the user closes them", () => {
    const sidebar = visitAgentSidebar(LOCAL_MACHINE_ID, "a", ["plugin:jobs"])
    expect(tabsOf(sidebar.layout)).toEqual([[CHANGES, "plugin:jobs"]])
    remember("a", closeTabs(sidebar.layout, ["plugin:jobs"]))
    expect(
      tabsOf(visitAgentSidebar(LOCAL_MACHINE_ID, "a", ["plugin:jobs"]).layout)
    ).toEqual([[CHANGES]])
  })

  test("keeps the newest agents, and bad data does no harm", () => {
    for (let index = 0; index < AGENT_LIMIT + 5; index += 1)
      remember(`agent-${index}`, split)
    const stored = JSON.parse(items.get("smith-right-sidebar-layouts")!)
    expect(Object.keys(stored)).toHaveLength(AGENT_LIMIT)
    expect(stored[`agent-${AGENT_LIMIT + 4}`]).toBeDefined()
    items.set("smith-right-sidebar-layouts", '{"a":{"open":1},"b":7}')
    items.set("smith-right-sidebar-last-layout", "{")
    expect(tabsOf(visit("a").layout)).toEqual([[CHANGES]])
  })
})

describe("the width of the tools", () => {
  const widthOf = (agentId?: string, machineId?: string) =>
    toolWidth(visit(agentId, machineId).layout)
  const resize = (agentId: string | undefined, width: number) =>
    rememberAgentSidebar(
      LOCAL_MACHINE_ID,
      agentId,
      { open: true, layout: setToolWidth(visit(agentId).layout, width) },
      true,
      true
    )

  test("each agent keeps its width; a new agent takes the last resize", () => {
    expect(widthOf("a")).toBe(320)
    resize("b", 450)
    expect(widthOf("a")).toBe(320)
    expect(widthOf("b")).toBe(450)
    expect(widthOf("new")).toBe(450)
    expect(widthOf("a", "remote")).toBe(450)
    // Another change of the agent does not change it for new agents.
    remember("a", setToolWidth(split, 320))
    expect(widthOf("a")).toBe(320)
    expect(widthOf("c")).toBe(450)
    expect(tabsOf(visit("c").layout)).toEqual([[CHANGES], ["files"]])
    resize(undefined, 500)
    expect(widthOf()).toBe(500)
    expect(widthOf("d")).toBe(500)
  })

  test("the keys of older versions: the regular width, for old layouts", () => {
    items.set(
      "smith-right-sidebar-widths",
      JSON.stringify({ gitPanelWidth: 400, fileViewWidth: 840 })
    )
    items.set(
      "smith-right-sidebar-agent-widths",
      JSON.stringify([
        { agentId: "a", width: 612 },
        { agentId: "b", widths: { gitPanelWidth: 510, fileViewWidth: 1260 } },
        { agentId: "bad", width: "wide" },
        7,
      ])
    )
    const layout = { ...split, root: toolSide(split) }
    items.set(
      "smith-right-sidebar-layouts",
      JSON.stringify({ a: { open: true, layout, at: 1 } })
    )
    expect(visit("a")).toEqual({
      open: true,
      layout: setToolWidth(split, 612),
    })
    expect(widthOf("b")).toBe(510)
    expect(widthOf("bad")).toBe(400)
    expect(widthOf("new")).toBe(400)
    // The new width replaces the old one.
    resize("a", 700)
    expect(widthOf("a")).toBe(700)
    items.set("smith-right-sidebar-widths", "{")
    items.set("smith-right-sidebar-agent-widths", "{")
    items.delete("smith-right-sidebar-last-layout")
    expect(widthOf("e")).toBe(320)
  })
})

describe("the tabs of the Git plugin", () => {
  const GIT_TABS = [CHANGES, HISTORY] as const
  const visitWithGit = (agentId?: string) =>
    visitAgentSidebar(LOCAL_MACHINE_ID, agentId, GIT_TABS).layout
  /** A layout as the version before the plugin stored it. */
  const old = (tabs: Array<string>, shown: string) => ({
    open: true,
    layout: {
      root: {
        type: "split",
        id: "s1",
        direction: "row",
        children: [
          { type: "pane", id: "p1", tabs: ["files"], shown: "files" },
          { type: "pane", id: "p2", tabs, shown, recent: ["review"] },
        ],
        sizes: [0.5, 0.5],
      },
      focus: ["p1"],
      cwd: "",
      diffs: [],
      closedPlugins: [],
    },
    at: 1,
  })

  test("a new window has both, and shows Changes", () => {
    expect(toolSide(visitWithGit("a"))).toMatchObject({
      tabs: [CHANGES, HISTORY],
      shown: CHANGES,
    })
  })

  test("History comes one time after Changes, and stays closed", () => {
    items.set(
      "smith-right-sidebar-layouts",
      JSON.stringify({ a: old(["issues", "review", "terminal"], "terminal") })
    )
    const layout = visitWithGit("a")
    expect(tabsOf(layout)).toEqual([
      ["files"],
      ["issues", CHANGES, HISTORY, "terminal"],
    ])
    expect(layoutPanes(layout.root)[1].shown).toBe("terminal")
    expect(layout.focus).toEqual(["p1"])
    remember("a", closeTabs(layout, [HISTORY]))
    expect(tabsOf(visitWithGit("a"))).toEqual([
      ["files"],
      ["issues", CHANGES, "terminal"],
    ])
  })

  test("an open History tab keeps its place, also as the last layout", () => {
    items.set(
      "smith-right-sidebar-last-layout",
      JSON.stringify(old(["history", "review"], "history"))
    )
    const layout = visitWithGit("new")
    expect(tabsOf(layout)).toEqual([["files"], [HISTORY, CHANGES]])
    expect(layoutPanes(layout.root)[1].shown).toBe(HISTORY)
  })

  test("a sidebar without tabs stays empty", () => {
    remember("a", closeTabs(visitWithGit("a"), [...GIT_TABS]))
    expect(tabsOf(visitWithGit("a"))).toEqual([[]])
    expect(tabsOf(visitWithGit("b"))).toEqual([[]])
  })

  test("older window keys: History goes next to Changes", () => {
    items.set("smith-right-sidebar-active-tab", "review")
    items.set("smith-right-sidebar-files-tab", "1")
    items.set("smith-right-sidebar-tab-order", '["files","review","issues"]')
    expect(tabsOf(visitWithGit("a"))).toEqual([["files", CHANGES, HISTORY]])
  })
})

describe("the keys of older versions", () => {
  test("the tabs of the window become one pane", () => {
    items.set("smith-right-sidebar-open", "1")
    items.set("smith-right-sidebar-active-tab", "history")
    items.set("smith-right-sidebar-history-tab", "1")
    items.set("smith-right-sidebar-files-tab", "1")
    items.set("smith-right-sidebar-tab-order", '["files","review","history"]')
    expect(readLastSidebarOpen()).toBe(true)
    const { open, layout } = visit("a")
    expect(open).toBe(true)
    expect(toolSide(layout)).toMatchObject({
      type: "pane",
      tabs: ["files", CHANGES, HISTORY],
      shown: HISTORY,
    })
    items.set("smith-right-sidebar-active-tab", "nonsense")
    expect(toolSide(visit("b").layout)).toMatchObject({ shown: CHANGES })
  })

  test("the choice and the files of an agent stay", () => {
    items.set(
      "smith-right-sidebar-agents",
      JSON.stringify({
        a: { open: true, tab: "file:b.ts", at: 1 },
        b: { open: false, tab: "issues", at: 1 },
      })
    )
    items.set(
      `smith-agent-file-tabs:${LOCAL_MACHINE_ID}`,
      JSON.stringify({
        [JSON.stringify(["a", "/project"])]: {
          fileTabs: ["a.ts"],
          filePreviewPath: "b.ts",
          fileTreeShown: true,
          at: 2,
        },
      })
    )
    const { layout } = visit("a")
    expect(layout.cwd).toBe("/project")
    expect(toolSide(layout)).toMatchObject({
      tabs: [CHANGES, "file:a.ts", "file:b.ts"],
      shown: "file:b.ts",
      preview: "file:b.ts",
      tree: true,
    })
    expect(visit("b").open).toBe(false)
    expect(toolSide(visit("b").layout)).toMatchObject({
      tabs: [CHANGES, "issues"],
      shown: "issues",
    })
    // The new layout replaces the old choice.
    remember("a", createLayout([CHANGES]))
    expect(tabsOf(visit("a").layout)).toEqual([[CHANGES]])
  })
})
