import { describe, expect, test } from "vite-plus/test"

import type { AgentListEntry } from "@/lib/smith/api"

import {
  dismissInboxItems,
  EMPTY_INBOX,
  inboxCountLabel,
  inboxItemId,
  inboxLabel,
  nextInbox,
  undismissInboxItems,
  type Inbox,
  type InboxSource,
} from "./sidebar-inbox-model"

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
  inbox.items.map(
    (item) =>
      `${item.group}:${item.machineId}/${item.title}${item.open ? " open" : ""}`
  )

const done = { unread: true }
const asks = { needsInput: true, streaming: true }

describe("which agents are in the inbox", () => {
  test("those that ask and those that finished, not the others", () => {
    const inbox = after([
      [
        source("local", [
          agent("asks", 1, { ...asks, question: "Which one?" }),
          agent("done", 2, { ...done, lastMessagePreview: "It works." }),
          agent("works", 3, { streaming: true, unread: true }),
          agent("job", 4, { waiting: "a job", unread: true }),
          agent("read", 5),
        ]),
      ],
    ])
    expect(shown(inbox)).toEqual(["waiting:local/asks", "done:local/done"])
    expect(inbox.items.map((item) => item.text)).toEqual([
      "Which one?",
      "It works.",
    ])
    expect(inbox.count).toBe(2)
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

describe("the agent that the user opens", () => {
  const before = [source("local", [agent("a", 1, done), agent("b", 2)], "b")]
  const opened = [source("local", [agent("a", 1), agent("b", 2)], "a")]

  test("stays, marked as open, and does not count", () => {
    const inbox = after([before, opened])
    expect(shown(inbox)).toEqual(["done:local/a open"])
    expect(inbox.items[0]?.unread).toBe(false)
    expect(inbox.count).toBe(0)
  })
  test("leaves when the user goes to another agent, or to a new one", () => {
    const list = [agent("a", 1), agent("b", 2)]
    expect(
      after([before, opened, [source("local", list, "b")]]).items
    ).toHaveLength(0)
    expect(after([before, opened, [source("local", list)]]).items).toHaveLength(
      0
    )
  })
  test("does not come back when the user returns to it", () => {
    const elsewhere = [source("local", [agent("a", 1), agent("b", 2)], "b")]
    expect(after([before, opened, elsewhere, opened]).items).toHaveLength(0)
  })
  test("leaves when it works again, also after the new turn", () => {
    const works = [source("local", [agent("a", 1, { streaming: true })], "a")]
    expect(after([before, opened, works]).items).toHaveLength(0)
    expect(after([before, opened, works, opened]).items).toHaveLength(0)
  })
  test("leaves with Done, and stays away while it is open", () => {
    const inbox = dismissInboxItems(
      after([before, opened]),
      new Set([idOf("a")])
    )
    expect(inbox.items).toHaveLength(0)
    expect(after([opened], inbox).items).toHaveLength(0)
  })
  test("is not in the inbox when it was read before", () => {
    const read = [source("local", [agent("a", 1), agent("b", 2)], "b")]
    expect(after([read, opened]).items).toHaveLength(0)
  })
  test("on another machine: its list can be away while it opens", () => {
    const local = source("local", [agent("b", 2)], "b")
    const inbox = after([
      [local, source("m_1", [agent("a", 1, done)])],
      [source("local", [agent("b", 2)])],
      [source("local", [agent("b", 2)]), source("m_1", [], "a")],
      [source("local", [agent("b", 2)]), source("m_1", [agent("a", 1)], "a")],
    ])
    expect(shown(inbox)).toEqual(["done:m_1/a open"])
  })
  test("a question of the open agent shows, but does not count", () => {
    const inbox = after([[source("local", [agent("a", 1, asks)], "a")]])
    expect(shown(inbox)).toEqual(["waiting:local/a open"])
    expect(inbox.count).toBe(0)
  })
  test("Mark as unread puts it back, and it counts after the user leaves", () => {
    const unread = [agent("a", 1, done), agent("b", 2)]
    expect(shown(after([[source("local", unread, "a")]]))).toEqual([
      "done:local/a open",
    ])
    expect(after([[source("local", unread, "b")]]).count).toBe(1)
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
    expect(inbox.count).toBe(1)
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
    expect(after([states], undismissInboxItems(inbox, all)).count).toBe(3)
  })
})

test("the same items keep their list, so nothing draws again", () => {
  const list = () => [source("local", [agent("a", 1, done), agent("b", 2)])]
  const first = after([list()])
  expect(after([list()], first).items).toBe(first.items)
})

test("the count is empty at 0 and stops at 99+", () => {
  expect([0, 1, 99, 100].map(inboxCountLabel)).toEqual(["", "1", "99", "99+"])
  expect(inboxLabel(0)).toBe("Inbox")
  expect(inboxLabel(1)).toBe("Inbox, 1 agent needs you")
  expect(inboxLabel(3)).toBe("Inbox, 3 agents need you")
})
