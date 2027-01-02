import { describe, expect, test } from "vite-plus/test"

import { buildAgentTree, pinId } from "@/features/smith/agent-rows"
import {
  canBeMainAgent,
  mainAgentKeys,
  projectAgentLists,
  projectOfAgent,
  projectRows,
  searchProjects,
  summarizeProjects,
} from "@/features/smith/project-agents"
import { withMainAgent } from "@/features/smith/main-agent"
import type { AgentListEntry } from "@/lib/smith/api"
import { NO_PROJECT } from "@/lib/smith/no-project"
import { agentListEntryKey } from "@/lib/smith/storage"

const SHOP = "/code/shop"
const BLOG = "/code/blog"
const NOW = Date.parse("2026-01-31T12:00:00Z")

function agent(
  id: string,
  minutes: number,
  more: Partial<AgentListEntry> = {}
): AgentListEntry {
  const at = new Date(NOW - minutes * 60_000).toISOString()
  return {
    id,
    path: `smith:${id}`,
    title: id,
    cwd: SHOP,
    lastUserMessageAt: at,
    lastMessageAt: at,
    lastMessagePreview: `text of ${id}`,
    ...more,
  }
}

const keyOf = (id: string) => agentListEntryKey(agent(id, 0))

function source(
  agents: Array<AgentListEntry>,
  {
    pins = [],
    machineId = "local",
  }: { pins?: Array<string>; machineId?: string } = {}
) {
  return {
    machineId,
    entries: new Map(agents.map((entry) => [agentListEntryKey(entry), entry])),
    tree: buildAgentTree(agents),
    projectByKey: new Map(
      agents.map((entry) => [agentListEntryKey(entry), entry.cwd ?? NO_PROJECT])
    ),
    pinnedKeys: pins.map(keyOf),
  }
}

const pin = (id: string) => pinId({ machineId: "local", key: keyOf(id) })

describe("the main agent of a project", () => {
  test("is the agent with the flag, also when another one is pinned", () => {
    const agents = source([agent("a", 1, { main: true }), agent("b", 2)], {
      pins: ["b"],
    })
    expect(mainAgentKeys(agents, []).get(SHOP)).toBe(keyOf("a"))
  })

  test("is else the first pinned agent in the order of the pins", () => {
    const agents = source([agent("a", 1), agent("b", 2), agent("c", 3)], {
      pins: ["a", "b"],
    })
    expect(mainAgentKeys(agents, []).get(SHOP)).toBe(keyOf("a"))
    expect(mainAgentKeys(agents, [pin("b"), pin("a")]).get(SHOP)).toBe(
      keyOf("b")
    )
  })

  test("is never a subagent or an agent without a project", () => {
    const agents = source(
      [
        agent("a", 1),
        agent("sub", 1, { parent: "a" }),
        agent("free", 1, { cwd: NO_PROJECT }),
      ],
      { pins: ["sub", "free"] }
    )
    expect(mainAgentKeys(agents, []).size).toBe(0)
    expect(canBeMainAgent(agent("a", 1))).toBe(true)
    expect(canBeMainAgent(agent("sub", 1, { parent: "a" }))).toBe(false)
    expect(canBeMainAgent(agent("free", 1, { cwd: NO_PROJECT }))).toBe(false)
  })

  test("moves to the chosen agent in the lists of the web", () => {
    const indexes = {
      [SHOP]: { agents: [agent("a", 1, { main: true }), agent("b", 2)] },
      [BLOG]: { agents: [agent("c", 1, { cwd: BLOG, main: true })] },
    }
    const next = withMainAgent(indexes, "smith:b")
    expect(next[SHOP]!.agents.map(({ main }) => Boolean(main))).toEqual([
      false,
      true,
    ])
    expect(next[BLOG]).toBe(indexes[BLOG])
    expect(withMainAgent(indexes, "smith:gone")).toBe(indexes)
  })
})

describe("the summary of a project", () => {
  const summaryOf = (agents: Array<AgentListEntry>) =>
    summarizeProjects(source(agents), []).get(SHOP)!

  test("has the mark of its most urgent agent", () => {
    const main = agent("a", 1, { main: true })
    const unread = agent("b", 2, { unread: true })
    const working = agent("c", 3, { streaming: true })
    const asks = agent("d", 4, { needsInput: true, question: "Which one?" })
    expect(summaryOf([main]).mark).toEqual({})
    expect(summaryOf([main, unread]).mark).toEqual({ unread: true })
    expect(summaryOf([main, unread, working]).mark.streaming).toBe(true)
    const all = summaryOf([main, unread, working, asks])
    expect(all.mark.needsInput).toBe(true)
    expect(all.asker).toEqual({ key: keyOf("d"), question: "Which one?" })
  })

  test("counts working subagents, and takes its text from the agents above", () => {
    const summary = summaryOf([
      agent("a", 5, { main: true }),
      agent("s1", 1, { parent: "a", streaming: true }),
      agent("s2", 2, { parent: "s1", streaming: true }),
      agent("s3", 2, { parent: "a" }),
    ])
    expect(summary.workingSubagents).toBe(2)
    expect(summary.lastText).toBe("text of a")
  })

  test("puts a subagent in the project of its parent", () => {
    const agents = source([
      agent("a", 1),
      agent("s", 1, { parent: "a", cwd: "/worktrees/shop-1" }),
    ])
    expect(projectOfAgent(agents, keyOf("s"))).toBe(SHOP)
  })
})

describe("the lists of the Project tab", () => {
  const ids = (keys: Array<string>) => keys.map((key) => key.split(":").pop())

  test("shows live subagents, and the other agents with the newest first", () => {
    const agents = source([
      agent("main", 1, { main: true }),
      agent("works", 1, { parent: "main", streaming: true }),
      agent("done", 1, { parent: "main" }),
      agent("old", 50),
      agent("new", 2),
      agent("elsewhere", 1, { cwd: BLOG }),
    ])
    const lists = projectAgentLists(agents, SHOP, {
      mainKey: keyOf("main"),
      older: 0,
    })
    expect(ids(lists.subagents)).toEqual(["works"])
    expect(ids(lists.others)).toEqual(["new", "old"])
    expect(lists.olderCount).toBe(0)
  })

  test("hides older agents after 8, but never one that needs the user", () => {
    const agents = source([
      ...Array.from({ length: 10 }, (_, index) => agent(`n${index}`, index)),
      agent("asks", 100, { needsInput: true }),
    ])
    const all = { mainKey: undefined, older: 0 }
    const lists = projectAgentLists(agents, SHOP, all)
    expect(ids(lists.others)).toHaveLength(9)
    expect(ids(lists.others)).toContain("asks")
    expect(lists.olderCount).toBe(2)
    expect(
      projectAgentLists(agents, SHOP, { ...all, older: 8 }).olderCount
    ).toBe(0)
  })
})

describe("the Projects page", () => {
  const rows = projectRows(
    [
      {
        ...source([
          agent("a", 30, { main: true, title: "The shop" }),
          agent("b", 20, { cwd: BLOG }),
        ]),
        projects: [SHOP, BLOG, "/code/empty"],
      },
      {
        ...source([agent("c", 10)], { machineId: "server" }),
        projects: [SHOP],
      },
    ],
    []
  )

  test("mixes the machines with the newest first", () => {
    expect(rows.map(({ machineId, title }) => [machineId, title])).toEqual([
      ["server", "shop"],
      ["local", "blog"],
      ["local", "The shop"],
      ["local", "empty"],
    ])
  })

  test("finds the name of the main agent, the folder and the path", () => {
    const found = (query: string) =>
      searchProjects(rows, query).map(({ title }) => title)
    expect(found("the shop")).toEqual(["The shop"])
    expect(found("shop").sort()).toEqual(["The shop", "shop"])
    expect(found("code bl")).toEqual(["blog"])
    expect(found("nothing")).toEqual([])
    expect(found("")).toHaveLength(4)
  })
})

describe("a row of the Projects page", () => {
  const rowsOf = (agents: Array<AgentListEntry>, projects: Array<string>) =>
    projectRows([{ ...source(agents), projects }], [])

  test("shows the last text without Markdown", () => {
    const [row] = rowsOf(
      [
        agent("a", 1, {
          lastMessagePreview: "**Out:** [0.2.12](https://x.dev) on `main`",
        }),
      ],
      [SHOP]
    )
    expect(row?.text).toBe("Out: 0.2.12 on main")
  })

  test("shows the folder only when another project has the same name", () => {
    const rows = rowsOf([], ["/Users/me/work", "/Users/me/code/work", SHOP])
    expect(rows.map(({ folder }) => folder)).toEqual([
      "~/work",
      "~/code/work",
      undefined,
    ])
  })
})
