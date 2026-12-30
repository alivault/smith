import { beforeEach, describe, expect, test } from "vite-plus/test"

import "@/features/smith/plugins"
import {
  GIT_CHANGES_TAB,
  GIT_HISTORY_TAB,
} from "@/features/smith/plugins/git-tabs"
import {
  arriveTab,
  closeTabs,
  besideConversation,
  createLayout,
  layoutPanes,
  openTab,
  paneOfItem,
  selectTab,
  showConversationAlone,
  shrinkPane,
  shownPanes,
  splitWithTab,
  type SidebarLayout,
} from "@/features/smith/right-sidebar-layout"
import {
  AGENT_LIMIT,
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
  { byUser = true } = {}
) => rememberAgentSidebar(LOCAL_MACHINE_ID, agentId, layout, byUser)
/** The tabs of each pane of tools. */
const tabsOf = (layout: SidebarLayout) =>
  layoutPanes(layout.root)
    .map((pane) => pane.tabs)
    .filter((tabs) => !tabs.includes("conversation"))
/** The conversation shows alone: the right sidebar of older versions is closed. */
const isAlone = (layout: SidebarLayout) =>
  shownPanes(layout, true)
    .map((pane) => pane.shown)
    .join() === "conversation"
const widthOf = (layout: SidebarLayout) =>
  besideConversation(layout.root).chosen

const AREA = { width: 1600, height: 800 }
const split = splitWithTab(
  createLayout([CHANGES, "files"]),
  "files",
  "p1",
  "bottom",
  AREA
)

describe("per-agent layout", () => {
  test("each agent gets its panes back, also on another machine", () => {
    remember("a", split)
    const alone = showConversationAlone(
      createLayout([CHANGES, HISTORY], HISTORY)
    )
    remember("b", alone)
    expect(visit("a")).toEqual(split)
    expect(visit("b")).toEqual(alone)
    rememberAgentSidebar("remote", "a", createLayout([CHANGES]), true)
    expect(tabsOf(visit("a", "remote"))).toEqual([[CHANGES]])
    expect(visit("a")).toEqual(split)
  })

  test("the first visit takes the last layout one time, without files", () => {
    remember("a", openTab({ ...split, cwd: "/a" }, "file:a.ts"))
    expect(tabsOf(visit("b"))).toEqual([[CHANGES], ["files"]])
    remember("a", createLayout([CHANGES]))
    expect(tabsOf(visit("b"))).toEqual([[CHANGES], ["files"]])
    expect(tabsOf(visit("c"))).toEqual([[CHANGES]])
  })

  test("a change that comes by itself is not the last layout", () => {
    remember("a", split)
    remember("a", arriveTab(split, "browser"), { byUser: false })
    expect(visit("b")).toEqual(split)
    expect(tabsOf(visit("a"))).toEqual([[CHANGES, "browser"], ["files"]])
  })

  test("a draft starts with its conversation, and so does its agent", () => {
    remember("a", split)
    const draft = visit()
    expect(isAlone(draft)).toBe(true)
    expect(tabsOf(draft)).toEqual([[CHANGES], ["files"]])
    const agent = visitAgentSidebar(LOCAL_MACHINE_ID, "b", [], {
      continued: draft,
    })
    expect(isAlone(agent)).toBe(true)
    expect(isAlone(visit("b"))).toBe(true)
    // Other agents still take what the user used last.
    expect(isAlone(visit("a"))).toBe(false)
    expect(isAlone(visit("c"))).toBe(false)
  })

  test("the agent of a draft keeps the tools that the user opened there", () => {
    remember("a", split)
    const opened = shrinkPane(visit())
    remember(undefined, opened)
    const agent = visitAgentSidebar(LOCAL_MACHINE_ID, "b", [], {
      continued: opened,
    })
    expect(isAlone(agent)).toBe(false)
    expect(isAlone(visit())).toBe(true)
  })

  test("a draft keeps its files, and its agent continues with them", () => {
    const layout = openTab({ ...split, cwd: "/a" }, "file:a.ts")
    remember(undefined, layout)
    expect(visit()).toEqual(showConversationAlone(layout))
    // Another machine has other files.
    expect(tabsOf(visit(undefined, "remote"))).toEqual([[CHANGES], ["files"]])
    const sidebar = visitAgentSidebar(LOCAL_MACHINE_ID, "new", [], {
      continued: layout,
    })
    expect(sidebar).toEqual(layout)
    expect(visit("new")).toEqual(layout)
    // The next draft starts without them.
    expect(tabsOf(visit())).toEqual([[CHANGES], ["files"]])
  })

  test("the conversation shows when the user goes to an agent", () => {
    const behind = selectTab(
      openTab(createLayout(), "files", { paneId: "p0" }),
      "files"
    )
    remember("a", behind)
    expect(visit("a").focus).toEqual(behind.focus)
    expect(paneOfItem(visit("a"), "files")!.shown).toBe("files")
    const layout = visitAgentSidebar(LOCAL_MACHINE_ID, "a", [], {
      showConversation: true,
    })
    expect(paneOfItem(layout, "files")!.shown).toBe("conversation")
    // It stays so after a reload.
    expect(visit("a")).toEqual(layout)
  })

  test("plugin tabs come until the user closes them", () => {
    const sidebar = visitAgentSidebar(LOCAL_MACHINE_ID, "a", ["plugin:jobs"])
    expect(tabsOf(sidebar)).toEqual([[CHANGES, "plugin:jobs"]])
    remember("a", closeTabs(sidebar, ["plugin:jobs"]))
    expect(
      tabsOf(visitAgentSidebar(LOCAL_MACHINE_ID, "a", ["plugin:jobs"]))
    ).toEqual([[CHANGES]])
  })

  test("History is a tab again where the history was in Changes", () => {
    const git = [CHANGES, HISTORY] as const
    const visitGit = (agentId?: string) =>
      visitAgentSidebar(LOCAL_MACHINE_ID, agentId, git)
    const both = createLayout([CHANGES, HISTORY], HISTORY)
    const stored = (layout: SidebarLayout) => ({ layout, at: 1, v: 2 })
    const layouts = {
      // The user put it back into Changes, or closed the changes too.
      combined: stored(closeTabs(both, [HISTORY])),
      none: stored(closeTabs(both, [...git])),
      tab: stored(both),
    }
    items.set("smith-right-sidebar-layouts", JSON.stringify(layouts))
    expect(tabsOf(visitGit("combined"))).toEqual([[CHANGES, HISTORY]])
    expect(paneOfItem(visitGit("combined"), HISTORY)!.shown).toBe(CHANGES)
    expect(tabsOf(visitGit("none"))).toEqual([])
    expect(tabsOf(visitGit("tab"))).toEqual([[CHANGES, HISTORY]])
    // From now on, a closed tab stays closed.
    remember("combined", closeTabs(visitGit("combined"), [HISTORY]))
    expect(tabsOf(visitGit("combined"))).toEqual([[CHANGES]])
  })

  test("keeps the newest agents, and bad data does no harm", () => {
    for (let index = 0; index < AGENT_LIMIT + 5; index += 1)
      remember(`agent-${index}`, split)
    const stored = JSON.parse(items.get("smith-right-sidebar-layouts")!)
    expect(Object.keys(stored)).toHaveLength(AGENT_LIMIT)
    expect(stored[`agent-${AGENT_LIMIT + 4}`]).toBeDefined()
    items.set("smith-right-sidebar-layouts", '{"a":{"open":1},"b":7}')
    items.set("smith-right-sidebar-last-layout", "{")
    expect(tabsOf(visit("a"))).toEqual([[CHANGES]])
  })
})

describe("the sidebar and its width of older versions", () => {
  const old = (layout: unknown, open?: boolean) =>
    JSON.stringify({ a: { ...(open === undefined ? {} : { open }), layout } })

  test("a closed sidebar is the expanded pane of the conversation", () => {
    items.set("smith-right-sidebar-layouts", old(split, false))
    expect(isAlone(visit("a"))).toBe(true)
    expect(visit("a").root).toEqual(split.root)
    items.set("smith-right-sidebar-layouts", old(split, true))
    expect(isAlone(visit("a"))).toBe(false)
    items.set(
      "smith-right-sidebar-last-layout",
      JSON.stringify({ open: false, layout: split })
    )
    expect(isAlone(visit("new"))).toBe(true)
    // The new storage has only the layout.
    remember("a", split)
    expect(items.get("smith-right-sidebar-layouts")).not.toContain('"open"')
    expect(isAlone(visit("a"))).toBe(false)
  })

  test("the keys of the width: the regular one, for old layouts", () => {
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
    const root = split.root.type === "split" ? split.root.children[1] : null
    items.set(
      "smith-right-sidebar-layouts",
      JSON.stringify({
        a: { open: true, layout: { ...split, root }, at: 1 },
        b: { open: true, layout: { ...split, root }, at: 1 },
        bad: { open: true, layout: { ...split, root }, at: 1 },
      })
    )
    expect(widthOf(visit("a"))).toBe(612)
    expect(widthOf(visit("b"))).toBe(510)
    expect(widthOf(visit("bad"))).toBe(400)
    expect(widthOf(visit("new"))).toBe(400)
    items.clear()
    items.set("smith-right-sidebar-widths", "{")
    expect(widthOf(visit("e"))).toBe(320)
  })

  test("a new agent takes the sizes of the last used layout", () => {
    remember("b", createLayout([CHANGES], CHANGES, 450))
    expect(widthOf(visit("new"))).toBe(450)
    expect(widthOf(visit())).toBe(450)
  })
})

describe("the tabs of the Git plugin", () => {
  const visitWithGit = (agentId?: string) =>
    visitAgentSidebar(LOCAL_MACHINE_ID, agentId, [CHANGES, HISTORY])
  /** A layout as the version before the plugin stored it. */
  const old = (tabs: Array<string>, shown: string) => ({
    open: true,
    layout: {
      root: {
        type: "split",
        id: "s1",
        direction: "column",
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
    expect(paneOfItem(visitWithGit("a"), CHANGES)).toMatchObject({
      tabs: [CHANGES, HISTORY],
      shown: CHANGES,
    })
  })

  test("History comes after Changes, and stays closed", () => {
    items.set(
      "smith-right-sidebar-layouts",
      JSON.stringify({ a: old(["issues", "review", "terminal"], "terminal") })
    )
    const layout = visitWithGit("a")
    expect(tabsOf(layout)).toEqual([
      ["files"],
      ["issues", CHANGES, HISTORY, "terminal"],
    ])
    expect(paneOfItem(layout, CHANGES)!.shown).toBe("terminal")
    expect(layout.focus).toEqual(["p0", "p1"])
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
    expect(paneOfItem(layout, CHANGES)!.shown).toBe(HISTORY)
  })

  test("a conversation without tools stays alone", () => {
    remember("a", closeTabs(visitWithGit("a"), [CHANGES, HISTORY]))
    expect(tabsOf(visitWithGit("a"))).toEqual([])
    expect(tabsOf(visitWithGit("b"))).toEqual([])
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
    const layout = visit("a")
    expect(isAlone(layout)).toBe(false)
    expect(paneOfItem(layout, CHANGES)).toMatchObject({
      type: "pane",
      tabs: ["files", CHANGES, HISTORY],
      shown: HISTORY,
    })
    items.set("smith-right-sidebar-active-tab", "nonsense")
    expect(paneOfItem(visit("b"), CHANGES)!.shown).toBe(CHANGES)
    items.clear()
    expect(isAlone(visit("c"))).toBe(true)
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
    const layout = visit("a")
    expect(layout.cwd).toBe("/project")
    expect(paneOfItem(layout, CHANGES)).toMatchObject({
      tabs: [CHANGES, "file:a.ts", "file:b.ts"],
      shown: "file:b.ts",
      preview: "file:b.ts",
      tree: true,
    })
    expect(isAlone(visit("b"))).toBe(true)
    expect(paneOfItem(visit("b"), CHANGES)).toMatchObject({
      tabs: [CHANGES, "issues"],
      shown: "issues",
    })
    // The new layout replaces the old choice.
    remember("a", createLayout([CHANGES]))
    expect(tabsOf(visit("a"))).toEqual([[CHANGES]])
  })
})
