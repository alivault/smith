/**
 * The transcript cache under memory pressure, and the items of a long
 * history. A jump to the first message asks for the head page of a long
 * agent; it must not load the whole history from the store again each time.
 */
import assert from "node:assert/strict"
import { join } from "node:path"
import { test } from "node:test"

import { createRegistry, Harness } from "@earendil-works/pi-durable"
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node"

import {
  AgentMetaDoc,
  Agents,
  conversationIdOf,
  publicId,
  type HeapUsage,
} from "../src/core/agents.ts"
import {
  ItemsBuilder,
  itemsFromEntries,
  type ConversationItem,
} from "../src/core/items.ts"
import type { Runtime } from "../src/core/runtime.ts"
import { DEFAULT_SETTINGS } from "../src/core/settings.ts"
import { Viewers } from "../src/core/viewers.ts"
import { EventHub } from "../src/events.ts"
import { ctx, scriptedModels, tempDir, TEST_MODEL } from "./support.ts"

const assistant = (callId: string, text: string) => ({
  kind: "pi.assistant",
  model: [
    {
      role: "assistant",
      content: [
        { type: "text", text },
        { type: "toolCall", id: callId, name: "bash", arguments: {} },
      ],
      api: "test",
      provider: "test",
      model: "test",
      usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
      stopReason: "toolUse",
      timestamp: 1,
    },
  ],
})
const result = (callId: string, text: string) => ({
  kind: "pi.tool-result",
  model: [
    {
      role: "toolResult",
      toolCallId: callId,
      toolName: "bash",
      content: [{ type: "text", text }],
      isError: false,
      timestamp: 2,
    },
  ],
})
const user = (text: string) => ({
  kind: "pi.user",
  model: [{ role: "user", content: [{ type: "text", text }], timestamp: 0 }],
})

/** `turns` turns of a user message, a tool call, and its result. */
function turnDrafts(turns: number, prefix = "") {
  return Array.from({ length: turns }, (_, turn) => [
    user(`${prefix}question ${turn}`),
    assistant(`${prefix}call-${turn}`, `answer ${turn}`),
    result(`${prefix}call-${turn}`, `output ${turn}`),
  ]).flat()
}

/** A real `Agents` with `count` agents of `turns` turns each. */
async function setup(count: number, turns: number, heap: HeapUsage) {
  const dir = await tempDir("smith-transcripts-test-")
  const harness = await Harness.open(
    await openNodeSqliteStorage(join(dir, "smith.sqlite")),
    {
      models: scriptedModels(() => ({ text: "unused" })),
      registry: createRegistry(),
    },
    ctx
  )
  const ids: string[] = []
  for (let index = 0; index < count; index += 1) {
    const conversation = await harness.createConversation(
      {
        ownership: { kind: "ownerless" },
        agent: { model: TEST_MODEL, cwd: dir },
        init: async (tx, id) => {
          Object.assign(await tx.doc(AgentMetaDoc, id), {
            cwd: dir,
            createdAt: Date.now(),
            modifiedAt: Date.now(),
            firstMessage: "",
            messageCount: 0,
          })
        },
      },
      ctx
    )
    await harness.commit(async (tx) => {
      for (const draft of turnDrafts(turns))
        await tx.appendEntry(conversation.id, draft as never)
    }, ctx)
    ids.push(publicId(conversation.id))
  }
  const runtime = {
    harness,
    registry: createRegistry(),
    settings: { data: { ...DEFAULT_SETTINGS } },
    resources: { get: async () => ({ skills: [], prompts: [] }) },
    models: { getModel: () => undefined, getAvailableSnapshot: () => [] },
    piSettings: () => ({
      getDefaultThinkingLevel: () => "off",
      getDefaultProvider: () => undefined,
      getDefaultModel: () => undefined,
    }),
  } as unknown as Runtime
  const agents = new Agents(
    runtime,
    new EventHub(),
    new Viewers(join(dir, "viewers")),
    undefined,
    heap
  )
  await agents.load()
  return { harness, agents, ids }
}

void test("under heap pressure, a load keeps its own transcript and the watched ones", async () => {
  // The heap is always over its line: each load drops what it may.
  const { agents, ids } = await setup(3, 20, () => ({ used: 100, limit: 100 }))
  const [watched, other, loaded] = ids as [string, string, string]
  const stop = agents.watch(watched)
  try {
    const watchedTranscript = await agents.transcript(watched)
    const otherTranscript = await agents.transcript(other)
    const first = await agents.transcript(loaded)
    // The load of `loaded` dropped `other`, not itself, not the watched one.
    assert.equal(await agents.transcript(loaded), first)
    assert.equal(await agents.transcript(watched), watchedTranscript)
    // Head pages again and again: no load from the store.
    const page = await agents.history(loaded, { after: 0 }, 5)
    assert.equal(page.offset, 0)
    assert.equal(page.items.length, 5)
    assert.equal(await agents.transcript(loaded), first)
    // `other` was dropped: it loads again.
    assert.notEqual(await agents.transcript(other), otherTranscript)
  } finally {
    stop()
  }
})

void test("eviction under heap pressure stops when it freed enough", async () => {
  let over = 0
  const limit = 1_000_000_000
  const { agents, ids } = await setup(4, 10, () => ({
    used: limit * 0.6 + over,
    limit,
  }))
  const loaded: unknown[] = []
  for (const id of ids.slice(0, 3)) loaded.push(await agents.transcript(id))
  // Over the line by a little less than one transcript: drop only the oldest.
  const bytes = (loaded[0] as { bytes: number }).bytes
  over = bytes - 1
  const fourth = await agents.transcript(ids[3]!)
  over = 0
  assert.equal(await agents.transcript(ids[1]!), loaded[1])
  assert.equal(await agents.transcript(ids[2]!), loaded[2])
  assert.equal(await agents.transcript(ids[3]!), fourth)
  assert.notEqual(await agents.transcript(ids[0]!), loaded[0])
})

void test("history pages of a cached transcript share the built items", async () => {
  const { agents, ids, harness } = await setup(1, 30, () => ({
    used: 0,
    limit: 1,
  }))
  const id = ids[0]!
  const head = await agents.history(id, { after: 0 }, 6)
  const again = await agents.history(id, { after: 0 }, 6)
  assert.equal(head.totalCount, 60)
  assert.deepEqual(
    head.items.map((item) => item.itemKey),
    again.items.map((item) => item.itemKey)
  )
  // The same item objects: the items were not built again.
  assert.equal(head.items[0], again.items[0])
  const tail = await agents.history(id, {}, 4)
  assert.equal(tail.offset, 56)
  assert.equal(tail.hasMoreAfter, false)

  // A new entry adds to the items; the old items stay the same objects.
  const conversationId = conversationIdOf(id)
  await harness.commit(async (tx) => {
    await tx.appendEntry(conversationId, user("one more") as never)
  }, ctx)
  const deadline = Date.now() + 5000
  let after = await agents.history(id, { after: 0 }, 6)
  while (after.totalCount !== 61 && Date.now() < deadline) {
    await new Promise((done) => setTimeout(done, 20))
    after = await agents.history(id, { after: 0 }, 6)
  }
  assert.equal(after.totalCount, 61)
  assert.equal(after.items[0], head.items[0])
})

void test("the items builder adds entries like a full build, without changing a snapshot", () => {
  const drafts = turnDrafts(4).map((draft, index) => ({
    ...draft,
    id: index + 1,
    conversationId: 1,
  }))
  const full = itemsFromEntries(drafts as never, "s1")
  const builder = new ItemsBuilder("s1")
  // Split between a tool call and its result.
  builder.add(drafts.slice(0, 5) as never)
  const before = builder.items()
  const beforeJson = JSON.stringify(before)
  builder.add(drafts as never, 5)
  const after = builder.items()
  assert.equal(builder.entryCount, drafts.length)
  assert.deepEqual(after, full)
  // The snapshot did not change: the result went into a copy of its item.
  assert.equal(JSON.stringify(before), beforeJson)
  const running = (items: ConversationItem[], index: number) => {
    const item = items[index]
    return item?.kind === "assistant" &&
      item.blocks.some((block) => block.type === "tool" && block.running)
      ? "running"
      : "done"
  }
  assert.equal(running(before, 3), "running")
  assert.equal(running(after, 3), "done")
  assert.notEqual(before[3], after[3])
  // Items that did not change are the same objects.
  assert.equal(before[0], after[0])
  assert.equal(before[1], after[1])
})
