import { describe, expect, test } from "vite-plus/test"

import type { AgentListEntry } from "@/lib/smith/api"
import { inboxItemId, type InboxSource } from "./inbox-model"
import { NO_ASKING_AGENTS, nextAskingAgents } from "./question-notices-model"

const agent = (id: string, needsInput = false, question?: string) =>
  ({ id, title: `Agent ${id}`, needsInput, question }) as AgentListEntry

function source(
  machineId: string,
  agents: Array<AgentListEntry>,
  activeAgent: Partial<InboxSource["activeAgent"]> = {}
): InboxSource {
  return {
    machineId,
    entriesByKey: new Map(agents.map((entry) => [`key-${entry.id}`, entry])),
    activeAgent: { agentId: "", agentKey: "", ...activeAgent },
  }
}

function run(...steps: Array<Array<InboxSource>>) {
  let state = NO_ASKING_AGENTS
  return steps.map((sources) => {
    const { next, started, seen } = nextAskingAgents(state, sources)
    state = next
    return { started, seen }
  })
}

describe("nextAskingAgents", () => {
  test("finds a new question on each machine, one time", () => {
    const asks = [
      source("local", [agent("a", true, " Which one? ")]),
      source("m1", [agent("b", true)]),
    ]
    const [first, second, third] = run(
      [source("local", [agent("a")]), source("m1", [agent("b")])],
      asks,
      asks
    )
    expect(first!.started).toEqual([])
    expect(second!.started).toEqual([
      {
        id: inboxItemId("local", "key-a"),
        machineId: "local",
        agentId: "a",
        title: "Agent a",
        text: "Which one?",
        shown: false,
      },
      expect.objectContaining({ machineId: "m1", agentId: "b", text: "" }),
    ])
    expect(third!.started).toEqual([])
  })

  test("leaves the questions of subagents to their parent", () => {
    const subagent = { ...agent("b", true), parent: "a" }
    const [, second] = run(
      [source("local", [agent("a")])],
      [source("local", [agent("a"), subagent])]
    )
    expect(second!.started).toEqual([])
  })

  test("says nothing of the questions that are there at the start", () => {
    const [empty, loaded, other] = run(
      [source("local", [])],
      [source("local", [agent("a", true)])],
      [source("local", [agent("a", true)]), source("m1", [agent("b", true)])]
    )
    expect(empty!.started).toEqual([])
    expect(loaded!.started).toEqual([])
    expect(other!.started).toEqual([])
  })

  test("a machine that is away for a moment does not ask again", () => {
    const asks = source("m1", [agent("b", true)])
    const [, started, , back] = run(
      [source("m1", [agent("b")])],
      [asks],
      [],
      [asks]
    )
    expect(started!.started).toHaveLength(1)
    expect(back!.started).toEqual([])
  })

  test("the notice ends with the answer, and the next question is new", () => {
    const [, , answered, again] = run(
      [source("local", [agent("a")])],
      [source("local", [agent("a", true)])],
      [source("local", [agent("a")])],
      [source("local", [agent("a", true)])]
    )
    expect(answered!.seen).toEqual([inboxItemId("local", "key-a")])
    expect(again!.started).toHaveLength(1)
  })

  test("knows the agent on the screen", () => {
    const asks = (agentId: string) =>
      source("local", [agent("a", true)], { agentId })
    const start = [source("local", [agent("a")])]
    const [, open] = run(start, [asks("a")])
    const [, behind] = run(start, [asks("")])
    expect(open!.started[0]!.shown).toBe(true)
    expect(open!.seen).toHaveLength(1)
    expect(behind!.started[0]!.shown).toBe(false)
    expect(behind!.seen).toEqual([])
  })
})
