/** Tool blocks and user messages carry their times. */
import assert from "node:assert/strict"
import { test } from "node:test"

import {
  applyLiveTools,
  itemsFromEntries,
  streamingItem,
  type ConversationItem,
  type ToolBlock,
} from "../src/core/items.ts"

function toolCall(id: string) {
  return { type: "toolCall", id, name: "bash", arguments: { command: id } }
}

function assistant(
  id: number,
  calls: string[],
  times: { timestamp?: number; durationMs?: number } = {}
) {
  return {
    id,
    kind: "pi.assistant",
    model: [{ role: "assistant", content: calls.map(toolCall), ...times }],
  }
}

function result(
  id: number,
  callId: string,
  timestamp?: number,
  durationMs?: number
) {
  return {
    id,
    kind: "pi.tool-result",
    model: [
      {
        role: "toolResult",
        toolCallId: callId,
        content: [{ type: "text", text: `done ${callId}` }],
        ...(timestamp !== undefined ? { timestamp } : {}),
        ...(durationMs !== undefined ? { durationMs } : {}),
      },
    ],
  }
}

function tools(items: ConversationItem[]): ToolBlock[] {
  return items.flatMap((item) =>
    item.kind === "assistant"
      ? item.blocks.filter((block): block is ToolBlock => block.type === "tool")
      : []
  )
}

void test("a finished tool starts when its message ends and ends with its result", () => {
  const items = itemsFromEntries(
    [
      assistant(1, ["a"], { timestamp: 1_000, durationMs: 500 }),
      result(2, "a", 4_000),
    ] as never,
    "abc"
  )
  const [block] = tools(items)
  assert.equal(block?.running, false)
  assert.equal(block?.startedAt, 1_500)
  assert.equal(block?.endedAt, 4_000)
})

void test("a running tool has a start and no end", () => {
  const items = itemsFromEntries(
    [assistant(1, ["a"], { timestamp: 1_000, durationMs: 500 })] as never,
    "abc"
  )
  const live = {
    run: {},
    tools: [{ callId: "a", name: "bash", status: "running", output: "x" }],
  }
  const [block] = tools(applyLiveTools(items, live as never, true))
  assert.equal(block?.running, true)
  assert.equal(block?.output, "x")
  assert.equal(block?.startedAt, 1_500)
  assert.equal("endedAt" in (block ?? {}), false)
})

void test("parallel calls share their start and have their own ends", () => {
  const items = itemsFromEntries(
    [
      assistant(1, ["a", "b", "c"], { timestamp: 1_000, durationMs: 250 }),
      result(2, "b", 2_000),
      result(3, "a", 3_000),
    ] as never,
    "abc"
  )
  const [a, b, c] = tools(items)
  assert.deepEqual(
    [a, b, c].map((block) => [block?.startedAt, block?.endedAt]),
    [
      [1_250, 3_000],
      [1_250, 2_000],
      [1_250, undefined],
    ]
  )
  assert.equal(c?.running, true)
})

void test("a sequential call starts at its own execution, not its message end", () => {
  const items = itemsFromEntries(
    [
      assistant(1, ["a", "b"], { timestamp: 1_000, durationMs: 500 }),
      result(2, "a", 3_500, 2_000),
      result(3, "b", 6_000, 2_400),
    ] as never,
    "abc"
  )
  const [a, b] = tools(items)
  assert.deepEqual(
    [a, b].map((block) => [block?.startedAt, block?.endedAt]),
    [
      [1_500, 3_500],
      [3_600, 6_000],
    ]
  )
})

void test("a call's execution start is never before its message start", () => {
  const items = itemsFromEntries(
    [
      assistant(1, ["a"], { timestamp: 1_000, durationMs: 500 }),
      result(2, "a", 2_000, 5_000),
    ] as never,
    "abc"
  )
  const [block] = tools(items)
  assert.equal(block?.startedAt, 1_000)
  assert.equal(block?.endedAt, 2_000)
})

void test("a message without a duration starts its calls at its timestamp", () => {
  const items = itemsFromEntries(
    [assistant(1, ["a"], { timestamp: 1_000 }), result(2, "a", 1_400)] as never,
    "abc"
  )
  const [block] = tools(items)
  assert.equal(block?.startedAt, 1_000)
  assert.equal(block?.endedAt, 1_400)
})

void test("tools without times have no time fields", () => {
  const items = itemsFromEntries(
    [assistant(1, ["a", "b"]), result(2, "a")] as never,
    "abc"
  )
  for (const block of tools(items)) {
    assert.equal("startedAt" in block, false)
    assert.equal("endedAt" in block, false)
  }
})

void test("a running call without a message time takes its live start", () => {
  const items = itemsFromEntries([assistant(1, ["a"])] as never, "abc")
  const live = {
    run: {},
    tools: [{ callId: "a", name: "bash", status: "running" }],
  }
  const starts = new Map([["a", 7_000]])
  const [block] = tools(
    applyLiveTools(items, live as never, true, (callId) => starts.get(callId))
  )
  assert.equal(block?.startedAt, 7_000)
})

void test("a streaming message's calls have no start until they run", () => {
  const live = {
    run: {},
    generation: {
      attempt: 1,
      message: {
        role: "assistant",
        content: [toolCall("a"), toolCall("b")],
        timestamp: 1_000,
      },
    },
  }
  const starts = new Map([["b", 5_000]])
  const item = streamingItem(live as never, (callId) => starts.get(callId))
  const [a, b] = tools(item ? [item] : [])
  assert.equal(a?.startedAt, undefined)
  assert.equal(b?.startedAt, 5_000)
})

void test("a call without a result ends when a later assistant message exists", () => {
  // The user closed a question with a chat message: its call has no result,
  // and the agent works on a later turn.
  const items = itemsFromEntries(
    [
      assistant(1, ["ask"], { timestamp: 1_000, durationMs: 500 }),
      assistant(2, ["b"], { timestamp: 5_000, durationMs: 500 }),
    ] as never,
    "abc"
  )
  const live = {
    run: {},
    tools: [{ callId: "b", name: "bash", status: "running", output: "" }],
  }
  const [ask, b] = tools(applyLiveTools(items, live as never, true))
  assert.equal(ask?.running, false)
  assert.equal(ask?.isError, true)
  assert.equal(ask?.output, "Interrupted")
  assert.equal(b?.running, true)
})

void test("a call of the last assistant message that has not started still waits", () => {
  const items = itemsFromEntries(
    [assistant(1, ["a", "b"], { timestamp: 1_000, durationMs: 500 })] as never,
    "abc"
  )
  const live = {
    run: {},
    tools: [{ callId: "a", name: "bash", status: "running", output: "" }],
  }
  const [, b] = tools(applyLiveTools(items, live as never, true))
  assert.equal(b?.running, true)
})

void test("a user message has the time when the agent got it", () => {
  const user = (id: number, timestamp?: number) => ({
    id,
    kind: "pi.user",
    model: [
      { role: "user", content: "hi", ...(timestamp ? { timestamp } : {}) },
    ],
  })
  const items = itemsFromEntries([user(1, 7_000), user(2)] as never, "abc")
  assert.deepEqual(
    items.map((item) => (item.kind === "user" ? item.receivedAt : "none")),
    [7_000, undefined]
  )
})

void test("a report has the time when its work began", () => {
  const call = (id: number, name: string, args: object, timestamp: number) => ({
    id,
    kind: "pi.assistant",
    model: [
      {
        role: "assistant",
        content: [{ type: "toolCall", id: `c${id}`, name, arguments: args }],
        timestamp,
        durationMs: 0,
      },
    ],
  })
  const done = (id: number, details: object, timestamp: number) => ({
    id: id + 1,
    kind: "pi.tool-result",
    model: [
      {
        role: "toolResult",
        toolCallId: `c${id}`,
        content: [{ type: "text", text: "ok" }],
        details,
        timestamp,
      },
    ],
  })
  const user = (id: number, text: string, timestamp: number) => ({
    id,
    kind: "pi.user",
    model: [{ role: "user", content: text, timestamp }],
  })
  const send = { action: "send", id: "s2", message: "more" }
  const items = itemsFromEntries(
    [
      call(1, "spawn_subagent", { goal: "x" }, 1_000),
      done(1, { agentId: "s2" }, 1_100),
      user(3, "[Subagent s2: question] T\nWhich?", 5_000),
      call(4, "agents", send, 6_000),
      done(4, { agentId: "s2" }, 6_100),
      user(6, "[Subagent s2: done] T\nDone.", 9_000),
      // It gets two messages, and answers the first one.
      call(7, "agents", send, 10_000),
      done(7, { agentId: "s2" }, 10_100),
      call(9, "agents", send, 19_000),
      done(9, { agentId: "s2" }, 19_100),
      user(11, "[Subagent s2: done] T\nFirst.", 20_000),
      user(12, "[Subagent s2: done] T\nSecond.", 26_000),
      call(13, "watch", { kind: "url" }, 30_000),
      done(13, { id: "77" }, 30_100),
      user(
        15,
        "[Watch] Up\n(watch 77: url, 3 check(s))\nLast check:\nok",
        40_000
      ),
      // No call gave this work, and a prompt is no report.
      user(16, "[Subagent s9: done] T\nDone.", 41_000),
      user(17, "hi", 42_000),
    ] as never,
    "abc"
  )
  assert.deepEqual(
    items.flatMap((item) => (item.kind === "user" ? [item.workStartedAt] : [])),
    [1_000, 1_000, 10_000, 20_000, 30_000, undefined, undefined]
  )
})
