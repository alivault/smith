import { describe, expect, test } from "vite-plus/test"

import type { AgentListEntry } from "@/lib/smith/api"

import {
  dismissInboxItems,
  EMPTY_INBOX,
  inboxItemId,
  inboxLabel,
  nextInbox,
  undismissInboxItems,
  type Inbox,
  type InboxSource,
} from "./inbox-model"

function agent(
  id: string,
  minute: number,
  fields: Partial<AgentListEntry> = {}
): AgentListEntry {
  return {
    id,
    path: `smith:${id}`,
    cwd: "/code/app",
    title: id,
    lastMessageAt: new Date(Date.UTC(2026, 0, 1, 0, minute)).toISOString(),
    ...fields,
  }
}

function source(
  machineId: string,
  agents: Array<AgentListEntry>,
  activeId = ""
): InboxSource {
  return {
    machineId,
    entriesByKey: new Map(agents.map((entry) => [`path:${entry.path}`, entry])),
    activeAgent: {
      agentId: activeId,
      agentKey: activeId ? `path:smith:${activeId}` : "",
    },
  }
}

const idOf = (id: string, machineId = "local") =>
  inboxItemId(machineId, `path:smith:${id}`)

/** The inbox after each of these states, one after the other. */
const after = (states: Array<Array<InboxSource>>, start: Inbox = EMPTY_INBOX) =>
  states.reduce(nextInbox, start)

const shown = (inbox: Inbox) =>
  inbox.items.map((item) => `${item.group}:${item.machineId}/${item.title}`)

const done = { unread: true }
const asks = { needsInput: true, streaming: true }

describe("which agents are in the inbox", () => {
  test("those that ask and those that finished, not the others", () => {
    const inbox = after([
      [
        source("local", [
          agent("asks", 1, { ...asks, question: "Which one?" }),
          agent("done", 2, {
            ...done,
            lastMessagePreview: "**It** works in `a.ts`.",
          }),
          agent("works", 3, { streaming: true, unread: true }),
          agent("job", 4, { waiting: "a job", unread: true }),
          agent("read", 5),
        ]),
      ],
    ])
    expect(shown(inbox)).toEqual(["waiting:local/asks", "done:local/done"])
    expect(inbox.items.map((item) => item.text)).toEqual([
      "Which one?",
      "It works in a.ts.",
    ])
  })
  test("no text for the question of an older server", () => {
    const inbox = after([
      [source("local", [agent("a", 1, { ...asks, lastMessagePreview: "x" })])],
    ])
    expect(inbox.items[0]?.text).toBe("")
  })
  test("a subagent only with its own question, one time", () => {
    const inbox = after([
      [
        source("local", [
          agent("parent", 1, { waiting: "subagents" }),
          agent("child", 2, { ...asks, parent: "parent" }),
          agent("ready", 3, { ...done, parent: "parent" }),
        ]),
      ],
    ])
    expect(shown(inbox)).toEqual(["waiting:local/child"])
  })
  test("all machines together, questions first, the newest first", () => {
    const inbox = after([
      [
        source("local", [agent("a", 1, done), agent("b", 4, asks)]),
        source("m_1", [
          agent("a", 3, done),
          agent("c", 5, asks),
          agent("d", 2, done),
        ]),
      ],
    ])
    expect(shown(inbox)).toEqual([
      "waiting:m_1/c",
      "waiting:local/b",
      "done:m_1/a",
      "done:m_1/d",
      "done:local/a",
    ])
  })
})

describe("the agent on the screen is not in the inbox", () => {
  const list = (activeId: string, fields: Partial<AgentListEntry>) => [
    source("local", [agent("a", 1, fields), agent("b", 2)], activeId),
  ]

  test("a finished agent leaves when the user opens it, for good", () => {
    expect(shown(after([list("b", done)]))).toEqual(["done:local/a"])
    // The page shows it before the server says that it is read.
    expect(after([list("b", done), list("a", done)]).items).toHaveLength(0)
    expect(
      after([list("b", done), list("a", {}), list("b", {})]).items
    ).toHaveLength(0)
  })
  test("a question comes back when the user leaves it open", () => {
    expect(after([list("a", asks)]).items).toHaveLength(0)
    expect(shown(after([list("a", asks), list("b", asks)]))).toEqual([
      "waiting:local/a",
    ])
  })
  test("Mark as unread puts it back after the user leaves", () => {
    expect(shown(after([list("a", done), list("", done)]))).toEqual([
      "done:local/a",
    ])
  })
  test("an agent of another machine with the same key stays", () => {
    const inbox = after([
      [
        source("local", [agent("a", 1, done)], "a"),
        source("m_1", [agent("a", 2, done)]),
      ],
    ])
    expect(shown(inbox)).toEqual(["done:m_1/a"])
  })
})

describe("Done", () => {
  const states = [
    source("local", [
      agent("a", 1, done),
      agent("b", 2, done),
      agent("c", 3, asks),
    ]),
  ]
  const all = new Set([idOf("a"), idOf("b"), idOf("c")])

  test("takes the finished agents away, not a question", () => {
    const inbox = dismissInboxItems(after([states]), all)
    expect(shown(inbox)).toEqual(["waiting:local/c"])
  })
  test("holds until the list says that they are read", () => {
    const inbox = dismissInboxItems(after([states]), all)
    expect(shown(after([states], inbox))).toEqual(["waiting:local/c"])
    // Read, then finished again: a new item.
    const read = [source("local", [agent("a", 1)])]
    expect(shown(after([read, states], inbox))).toContain("done:local/a")
  })
  test("comes back when the server did not take it", () => {
    const inbox = dismissInboxItems(after([states]), all)
    expect(after([states], undismissInboxItems(inbox, all)).items).toHaveLength(
      3
    )
  })
})

test("the same items keep their list, so nothing draws again", () => {
  const list = () => [source("local", [agent("a", 1, done), agent("b", 2)])]
  const first = after([list()])
  expect(after([list()], first).items).toBe(first.items)
})

test("the label says how many agents need the user", () => {
  expect(inboxLabel(0)).toBe("Inbox")
  expect(inboxLabel(1)).toBe("Inbox, 1 agent needs you")
  expect(inboxLabel(3)).toBe("Inbox, 3 agents need you")
})
