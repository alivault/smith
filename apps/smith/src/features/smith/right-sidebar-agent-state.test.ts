import { beforeEach, describe, expect, test } from "vite-plus/test"

import {
  choiceOf,
  visitRightSidebar,
  parseAgentEntries,
  paneOfTab,
  readRightSidebarChoice,
  rememberRightSidebarChoice,
  resolveSidebarTab,
  withAgentChoice,
  type RightSidebarAgentEntries,
} from "@/features/smith/right-sidebar-agent-state"
import { LOCAL_MACHINE_ID } from "@/lib/smith/machine"

function installFakeWindow() {
  const items = new Map<string, string>()
  Object.assign(globalThis, {
    window: {
      localStorage: {
        getItem: (key: string) => items.get(key) ?? null,
        setItem: (key: string, value: string) => void items.set(key, value),
        removeItem: (key: string) => void items.delete(key),
      },
    },
  })
  return items
}

let items: Map<string, string>

beforeEach(() => {
  items = installFakeWindow()
})

describe("per-agent restore", () => {
  test("each agent gets its own choice back", () => {
    rememberRightSidebarChoice(LOCAL_MACHINE_ID, "a", {
      open: true,
      tab: "files",
    })
    rememberRightSidebarChoice(LOCAL_MACHINE_ID, "b", {
      open: false,
      tab: "review",
    })
    rememberRightSidebarChoice(LOCAL_MACHINE_ID, "c", {
      open: true,
      tab: "file:src/main.ts",
    })
    expect(readRightSidebarChoice(LOCAL_MACHINE_ID, "a")).toEqual({
      open: true,
      tab: "files",
    })
    expect(readRightSidebarChoice(LOCAL_MACHINE_ID, "b")).toEqual({
      open: false,
      tab: "review",
    })
    expect(readRightSidebarChoice(LOCAL_MACHINE_ID, "c")).toEqual({
      open: true,
      tab: "file:src/main.ts",
    })
  })

  test("the choices of machines are apart", () => {
    rememberRightSidebarChoice("remote", "a", { open: true, tab: "issues" })
    rememberRightSidebarChoice(LOCAL_MACHINE_ID, "a", {
      open: false,
      tab: "browser",
    })
    expect(readRightSidebarChoice("remote", "a").tab).toBe("issues")
    expect(readRightSidebarChoice(LOCAL_MACHINE_ID, "a").tab).toBe("browser")
  })

  test("a plugin tab is kept per agent", () => {
    rememberRightSidebarChoice(LOCAL_MACHINE_ID, "a", {
      open: true,
      tab: "plugin:todo",
    })
    expect(readRightSidebarChoice(LOCAL_MACHINE_ID, "a")).toEqual({
      open: true,
      tab: "plugin:todo",
    })
    expect(paneOfTab("plugin:todo")).toBe("plugin:todo")
  })
})

describe("last choice", () => {
  test("an agent without a choice, and a draft, use the last choice", () => {
    rememberRightSidebarChoice(LOCAL_MACHINE_ID, "a", {
      open: true,
      tab: "history",
    })
    expect(readRightSidebarChoice(LOCAL_MACHINE_ID, "new")).toEqual({
      open: true,
      tab: "history",
    })
    expect(readRightSidebarChoice(LOCAL_MACHINE_ID, undefined)).toEqual({
      open: true,
      tab: "history",
    })
  })

  test("a draft changes only the last choice, which its agent then uses", () => {
    rememberRightSidebarChoice(LOCAL_MACHINE_ID, "a", {
      open: true,
      tab: "files",
    })
    rememberRightSidebarChoice(LOCAL_MACHINE_ID, undefined, {
      open: false,
      tab: "browser",
    })
    expect(readRightSidebarChoice(LOCAL_MACHINE_ID, "a").tab).toBe("files")
    expect(readRightSidebarChoice(LOCAL_MACHINE_ID, "from-draft")).toEqual({
      open: false,
      tab: "browser",
    })
  })

  test("reads the keys of the sidebar from before", () => {
    items.set("smith-right-sidebar-open", "1")
    items.set("smith-right-sidebar-active-tab", "history")
    expect(readRightSidebarChoice(LOCAL_MACHINE_ID, "a")).toEqual({
      open: true,
      tab: "history",
    })
    items.set("smith-right-sidebar-active-tab", "nonsense")
    expect(readRightSidebarChoice(LOCAL_MACHINE_ID, "a").tab).toBe("review")
  })

  test("choiceOf uses an agent's entry before the last choice", () => {
    const entries: RightSidebarAgentEntries = {
      a: { open: false, tab: "issues", at: 1 },
    }
    const last = { open: true, tab: "review" as const }
    expect(choiceOf(entries, last, "a")).toEqual({ open: false, tab: "issues" })
    expect(choiceOf(entries, last, "b")).toBe(last)
  })
})

describe("missing tab", () => {
  test("a file without a tab in the project shows Changes", () => {
    expect(resolveSidebarTab("file:gone.ts", { fileTabs: ["kept.ts"] })).toBe(
      "review"
    )
    expect(resolveSidebarTab("file:kept.ts", { fileTabs: ["kept.ts"] })).toBe(
      "file:kept.ts"
    )
  })

  test("panes stay; a bad value shows Changes", () => {
    expect(resolveSidebarTab("browser", { fileTabs: [] })).toBe("browser")
    expect(resolveSidebarTab("agent" as never, { fileTabs: [] })).toBe("review")
    expect(resolveSidebarTab("files", { fileTabs: [] })).toBe("files")
    expect(
      resolveSidebarTab("bad" as "review", {
        fileTabs: [],
      })
    ).toBe("review")
  })

  test("a commit diff keeps its key for the sidebar to check", () => {
    expect(resolveSidebarTab("commit-diff:x", { fileTabs: [] })).toBe(
      "commit-diff:x"
    )
    expect(paneOfTab("commit-diff:x")).toBe("commit-diff")
    expect(paneOfTab("file:a.ts")).toBe("files")
  })

  test("visiting pins the inherited tab even if the user only resizes the sidebar", () => {
    const first = { open: true, tab: "issues" } as const
    const next = { open: false, tab: "review" } as const
    rememberRightSidebarChoice(LOCAL_MACHINE_ID, "a", first)
    expect(visitRightSidebar(LOCAL_MACHINE_ID, "b")).toEqual(first)
    rememberRightSidebarChoice(LOCAL_MACHINE_ID, "a", next)
    expect(visitRightSidebar(LOCAL_MACHINE_ID, "b")).toEqual(first)
    expect(visitRightSidebar(LOCAL_MACHINE_ID, "c")).toEqual(next)
    expect(visitRightSidebar("remote", "b")).toEqual(next)
  })

  test("bad stored entries are dropped", () => {
    expect(
      parseAgentEntries(
        JSON.stringify({
          a: { open: true, tab: "files", at: 3 },
          b: { open: "yes", tab: "files" },
          c: { open: true, tab: "file:" },
          d: null,
        })
      )
    ).toEqual({ a: { open: true, tab: "files", at: 3 } })
    expect(parseAgentEntries("{")).toEqual({})
    expect(parseAgentEntries("[]")).toEqual({})
  })
})

describe("pruning", () => {
  test("keeps the newest agents", () => {
    let entries: RightSidebarAgentEntries = {}
    for (let index = 0; index < 5; index += 1) {
      entries = withAgentChoice(
        entries,
        `agent-${index}`,
        { open: true, tab: "review" },
        index,
        3
      )
    }
    expect(Object.keys(entries).sort()).toEqual([
      "agent-2",
      "agent-3",
      "agent-4",
    ])
    // A change makes an old agent new again.
    entries = withAgentChoice(
      entries,
      "agent-2",
      { open: false, tab: "files" },
      10,
      3
    )
    entries = withAgentChoice(
      entries,
      "agent-5",
      { open: true, tab: "review" },
      11,
      3
    )
    expect(Object.keys(entries).sort()).toEqual([
      "agent-2",
      "agent-4",
      "agent-5",
    ])
  })

  test("storage keeps at most 200 agents", () => {
    for (let index = 0; index < 205; index += 1) {
      rememberRightSidebarChoice(LOCAL_MACHINE_ID, `agent-${index}`, {
        open: true,
        tab: "review",
      })
    }
    const stored = parseAgentEntries(
      items.get("smith-right-sidebar-agents") ?? null
    )
    expect(Object.keys(stored)).toHaveLength(200)
  })
})
