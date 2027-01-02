import { describe, expect, test } from "vite-plus/test"

import {
  agentLists,
  agentRowKey,
  agentRowStatus,
  agentsWithWorkingSubagents,
  buildAgentTree,
  pinDrop,
  pinId,
  projectsByLastUse,
  withPinBefore,
} from "@/features/smith/agent-rows"
import type { AgentListEntry } from "@/lib/smith/api"
import { NO_PROJECT } from "@/lib/smith/no-project"
import { agentListEntryKey } from "@/lib/smith/storage"

const DAY = 24 * 60 * 60 * 1000
const NOW = Date.parse("2026-01-31T12:00:00Z")

function agent(
  id: string,
  days: number,
  more: Partial<AgentListEntry> = {}
): AgentListEntry {
  return {
    id,
    path: `smith:${id}`,
    title: id,
    lastUserMessageAt: new Date(NOW - days * DAY).toISOString(),
    ...more,
  } as AgentListEntry
}

const keyOf = (id: string) => agentListEntryKey(agent(id, 0))

function source(
  machineId: string,
  agents: Array<AgentListEntry>,
  pins: Array<string> = []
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

const names = (rows: Array<{ machineId: string; key: string }>) =>
  rows.map(({ machineId, key }) => `${machineId}/${key.split(":").pop()}`)

const lists = (sources: Array<ReturnType<typeof source>>, older = 0) => {
  const view = agentLists(sources, { now: NOW, older })
  return {
    pinned: names(view.pinned),
    recent: names(view.recent),
    olderCount: view.olderCount,
  }
}

describe("buildAgentTree", () => {
  test("counts the subagents of all levels and says when one asks", () => {
    const tree = buildAgentTree([
      agent("a", 1),
      agent("b", 1, { parent: "a" }),
      agent("c", 1, { parent: "b", needsInput: true }),
      agent("d", 1, { parent: "a" }),
    ])
    expect(tree.subagentsByKey.get(keyOf("a"))).toEqual({
      count: 3,
      working: 0,
      asks: true,
    })
    expect(tree.subagentsByKey.get(keyOf("b"))).toEqual({
      count: 1,
      working: 0,
      asks: true,
    })
    expect(tree.subagentsByKey.get(keyOf("d"))).toBeUndefined()
  })

  test("a row works while a subagent at any level works", () => {
    const entries = [
      agent("a", 1, { waiting: "subagents" }),
      agent("b", 1, { parent: "a", waiting: "subagents" }),
      agent("c", 1, { parent: "b", streaming: true }),
      agent("d", 1, { waiting: "subagents" }),
      agent("e", 1, { parent: "d", streaming: true, needsInput: true }),
    ]
    const working = agentsWithWorkingSubagents(
      new Map(entries.map((entry) => [keyOf(entry.id!), entry]))
    )
    expect([...working]).toEqual(["a", "b"])

    const one = { working: 1 }
    expect(agentRowStatus({ waiting: "subagents" }, one)).toBe("working")
    expect(agentRowStatus({ waiting: "subagents" }, { working: 0 })).toBe(
      "pending"
    )
    expect(agentRowStatus({}, one)).toBe("working")
    expect(agentRowStatus({ unread: true }, one)).toBe("done")
    expect(agentRowStatus({ needsInput: true }, one)).toBe("waiting")
  })

  test("the row of a subagent is that of its parent, or the pinned one", () => {
    const tree = buildAgentTree([
      agent("c", 1, { parent: "b" }),
      agent("b", 1, { parent: "a" }),
      agent("a", 1),
      agent("lost", 1, { parent: "archived" }),
    ])
    expect(agentRowKey(tree, keyOf("c"))).toBe(keyOf("a"))
    expect(agentRowKey(tree, keyOf("c"), new Set([keyOf("b")]))).toBe(
      keyOf("b")
    )
    expect(agentRowKey(tree, keyOf("lost"))).toBe(keyOf("lost"))
  })

  test("agents that are the parents of each other keep a row", () => {
    const agents = [
      agent("a", 1, { parent: "b" }),
      agent("b", 1, { parent: "a" }),
      agent("self", 1, { parent: "self" }),
    ]
    const { recent } = lists([source("m1", agents)])
    expect(recent).toHaveLength(2)
    expect(recent).toContain("m1/self")
  })
})

describe("agentLists", () => {
  test("Recent mixes the machines, in the order of your last message", () => {
    expect(
      lists([
        source("m1", [agent("a", 3), agent("b", 1, { streaming: true })]),
        source("m2", [agent("a", 2), agent("c", 0)]),
      ]).recent
    ).toEqual(["m2/c", "m1/b", "m2/a", "m1/a"])
  })

  test("pinned agents are only in Pinned, in the order of the pins", () => {
    const view = lists([
      source("m1", [agent("a", 1), agent("b", 2), agent("c", 3)], ["c", "a"]),
      source("m2", [agent("d", 0)], ["d", "gone"]),
    ])
    expect(view.pinned).toEqual(["m1/c", "m1/a", "m2/d"])
    expect(view.recent).toEqual(["m1/b"])
  })

  test("a subagent has a row only when it is pinned or its parent is gone", () => {
    const agents = [
      agent("a", 1),
      agent("b", 0, { parent: "a" }),
      agent("lost", 2, { parent: "archived" }),
    ]
    expect(lists([source("m1", agents)])).toEqual({
      pinned: [],
      recent: ["m1/a", "m1/lost"],
      olderCount: 0,
    })
    expect(lists([source("m1", agents, ["b"])]).pinned).toEqual(["m1/b"])
  })

  test("shows a week, the agents that are not idle, and more on request", () => {
    const old = Array.from({ length: 6 }, (_, index) =>
      agent(`old${index}`, 20 + index)
    )
    const agents = [
      ...Array.from({ length: 5 }, (_, index) => agent(`new${index}`, index)),
      agent("week", 6.9),
      ...old,
      agent("works", 40, { streaming: true }),
      agent("unread", 41, { unread: true }),
      agent("parent", 42),
      agent("child", 0, { parent: "parent", streaming: true }),
    ]
    const first = lists([source("m1", agents)])
    expect(first.recent.slice(5)).toEqual([
      "m1/week",
      "m1/works",
      "m1/unread",
      "m1/parent",
    ])
    expect(first.olderCount).toBe(6)
    const more = lists([source("m1", agents)], 4)
    expect(more.recent.slice(6, 11)).toEqual([
      "m1/old0",
      "m1/old1",
      "m1/old2",
      "m1/old3",
      "m1/works",
    ])
    expect(more.olderCount).toBe(2)
  })

  test("shows some agents also after a long time", () => {
    const agents = Array.from({ length: 8 }, (_, index) =>
      agent(`a${index}`, 30 + index)
    )
    const view = lists([source("m1", agents)])
    expect(view.recent).toHaveLength(5)
    expect(view.olderCount).toBe(3)
  })
})

test("projectsByLastUse puts the project that you used last first", () => {
  expect(
    projectsByLastUse(["/new", "/a", "/other", "/b"], { "/a": 1, "/b": 2 })
  ).toEqual(["/b", "/a", "/new", "/other"])
})

describe("a drop in Pinned", () => {
  const row = (machineId: string, key: string) => ({ machineId, key })
  const pinned = [row("hub", "a"), row("mac", "b"), row("hub", "c")]
  const order = pinned.map(pinId)

  test("puts an agent of each machine at each place", () => {
    expect(pinDrop(pinned, order, row("mac", "x"), 0)).toEqual({
      order: ["mac\nx", ...order],
      before: "b",
    })
    expect(pinDrop(pinned, order, row("mac", "x"), 2)).toEqual({
      order: ["hub\na", "mac\nb", "mac\nx", "hub\nc"],
      before: undefined,
    })
    expect(pinDrop([], [], row("mac", "x"), 0).order).toEqual(["mac\nx"])
  })

  test("moves a pin, and keeps it at its own place", () => {
    const move = (gap: number) =>
      pinDrop(pinned, order, row("hub", "a"), gap).order
    expect(move(0)).toEqual(order)
    expect(move(1)).toEqual(order)
    expect(move(2)).toEqual(["mac\nb", "hub\na", "hub\nc"])
    expect(move(3)).toEqual(["mac\nb", "hub\nc", "hub\na"])
  })

  test("gives new pins a place, and keeps the pins that do not show", () => {
    const stored = ["mac\nb", "gone\noff", "hub\nc"]
    expect(pinDrop(pinned, stored, row("hub", "c"), 1).order).toEqual([
      "hub\na",
      "hub\nc",
      "mac\nb",
      "gone\noff",
    ])
  })

  test("adds or moves the pin", () => {
    expect(withPinBefore(["a", "b"], "x", "b")).toEqual(["a", "x", "b"])
    expect(withPinBefore(["a", "b"], "x")).toEqual(["a", "b", "x"])
    expect(withPinBefore(["a", "b", "c"], "c", "a")).toEqual(["c", "a", "b"])
  })
})

test("Pinned mixes the machines, with new pins on top", () => {
  const sources = [
    source("hub", [agent("a", 1), agent("b", 2)], ["a", "b"]),
    source("mac", [agent("c", 3)], ["c"]),
  ]
  const pinned = (pinOrder: Array<string>) =>
    names(agentLists(sources, { now: NOW, older: 0, pinOrder }).pinned)
  const id = (machineId: string, key: string) =>
    pinId({ machineId, key: keyOf(key) })
  expect(pinned([])).toEqual(["hub/a", "hub/b", "mac/c"])
  expect(pinned([id("hub", "b"), id("mac", "c"), id("hub", "a")])).toEqual([
    "hub/b",
    "mac/c",
    "hub/a",
  ])
  expect(pinned([id("mac", "c"), id("hub", "a")])).toEqual([
    "hub/b",
    "mac/c",
    "hub/a",
  ])
})

test("Recent has only agents without a project, Pinned has both", () => {
  const view = lists([
    source(
      "hub",
      [
        agent("free", 1),
        agent("shop", 1, { cwd: "/shop", needsInput: true }),
        agent("pinned", 1, { cwd: "/shop" }),
      ],
      ["pinned"]
    ),
  ])
  expect(view).toEqual({
    pinned: ["hub/pinned"],
    recent: ["hub/free"],
    olderCount: 0,
  })
})
