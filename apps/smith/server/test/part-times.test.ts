/**
 * Smith notes when each part of an answer streamed and when each compaction
 * ran, saves the times in a sidecar file, and puts them on the blocks.
 */
import assert from "node:assert/strict"
import { existsSync } from "node:fs"
import { join } from "node:path"
import { test } from "node:test"

import Type from "typebox"
import {
  createAssistantMessageEventStream,
  createModels,
  createProvider,
  type AssistantMessage,
  type Message,
  type Model,
} from "@earendil-works/pi-ai"
import {
  createRegistry,
  defineExtension,
  defineTool,
  Harness,
} from "@earendil-works/pi-durable"
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node"

import { AgentMetaDoc, Agents, publicId } from "../src/core/agents.ts"
import {
  itemsFromEntries,
  streamingDelta,
  streamingItem,
  type AssistantItem,
  type ConversationItem,
} from "../src/core/items.ts"
import { PartTimesStore, StreamTimes } from "../src/core/part-times.ts"
import type { Runtime } from "../src/core/runtime.ts"
import { DEFAULT_SETTINGS } from "../src/core/settings.ts"
import { Viewers } from "../src/core/viewers.ts"
import { EventHub } from "../src/events.ts"
import { textResult } from "../src/extensions/util.ts"
import { ctx, tempDir, TEST_MODEL } from "./support.ts"

const thinking = { type: "thinking", thinking: "Let me look." }
const call = {
  type: "toolCall",
  id: "a",
  name: "write",
  arguments: { path: "x" },
}
const text = { type: "text", text: "Done." }

function live(content: unknown[], attempt = 1) {
  return {
    run: {},
    generation: { attempt, message: { role: "assistant", content } },
  } as never
}

void test("parts get a start at their first delta and end when the next starts", () => {
  const times = new StreamTimes()
  times.observe("s1", live([thinking]), 1_000)
  times.observe(
    "s1",
    live([{ ...thinking, thinking: "Let me look more" }]),
    1_500
  )
  assert.deepEqual(times.streaming("s1"), { 0: { startedAt: 1_000 } })
  times.observe("s1", live([thinking, call]), 3_000)
  times.observe("s1", live([thinking, call, text]), 9_000)
  assert.deepEqual(times.streaming("s1"), {
    0: { startedAt: 1_000, endedAt: 3_000 },
    1: { startedAt: 3_000, endedAt: 9_000 },
    2: { startedAt: 9_000 },
  })
  // The partial leaves pi.live when the message ends.
  times.observe("s1", { run: {} } as never, 9_400)
  assert.equal(times.streaming("s1"), undefined)
  assert.deepEqual(times.takeAssistant("s1", [thinking, call, text], 9_500), {
    0: { startedAt: 1_000, endedAt: 3_000 },
    1: { startedAt: 3_000, endedAt: 9_000 },
    2: { startedAt: 9_000, endedAt: 9_400 },
  })
  // Taken: the next entry gets nothing.
  assert.equal(times.takeAssistant("s1", [text]), undefined)
})

void test("a new attempt starts the parts again, and parts seen at startup have no times", () => {
  const times = new StreamTimes()
  times.seed("s1", live([thinking]))
  times.observe("s1", live([thinking, call]), 2_000)
  assert.deepEqual(times.takeAssistant("s1", [thinking, call], 3_000), {
    1: { startedAt: 2_000, endedAt: 3_000 },
  })

  times.observe("s1", live([thinking]), 4_000)
  times.observe("s1", live([text], 2), 5_000)
  assert.deepEqual(times.takeAssistant("s1", [text], 6_000), {
    0: { startedAt: 5_000, endedAt: 6_000 },
  })
})

void test("a compaction runs from its live status to its entry", () => {
  const times = new StreamTimes()
  const compacting = {
    compactions: [
      { taskId: 7, trigger: "manual", blocking: false, attempt: 1 },
    ],
  } as never
  times.observe("s1", compacting, 1_000)
  assert.equal(times.compactionStartedAt("s1"), 1_000)
  times.observe("s1", {} as never, 8_000)
  assert.equal(times.compactionStartedAt("s1"), undefined)
  assert.deepEqual(times.takeCompaction("s1", 8_100), {
    startedAt: 1_000,
    endedAt: 8_000,
  })
  assert.equal(times.takeCompaction("s1"), undefined)
})

void test("the sidecar is written and read back", async () => {
  const dir = await tempDir("smith-part-times-")
  const store = new PartTimesStore(dir)
  store.set("s1", "12", {
    parts: { 0: { startedAt: 1_000, endedAt: 2_000 }, 1: { startedAt: 2_000 } },
  })
  store.set("s1", "12", { parts: { 1: { startedAt: 2_000, endedAt: 2_500 } } })
  store.set("s1", "20", { compaction: { startedAt: 5_000, endedAt: 13_000 } })
  store.flush()
  assert.ok(existsSync(join(dir, "s1.json")))

  const reloaded = new PartTimesStore(dir)
  assert.deepEqual(reloaded.get("s1", "12"), {
    parts: {
      0: { startedAt: 1_000, endedAt: 2_000 },
      1: { startedAt: 2_000, endedAt: 2_500 },
    },
  })
  assert.deepEqual(reloaded.get("s1", "20"), {
    compaction: { startedAt: 5_000, endedAt: 13_000 },
  })
  assert.equal(reloaded.get("s1", "13"), undefined)
  assert.equal(reloaded.get("s2", "12"), undefined)
})

const entries = [
  {
    id: 1,
    conversationId: 1,
    kind: "pi.assistant",
    model: [
      {
        role: "assistant",
        content: [thinking, call],
        timestamp: 1_000,
        durationMs: 9_000,
      },
    ],
  },
  {
    id: 2,
    conversationId: 1,
    kind: "pi.tool-result",
    model: [
      {
        role: "toolResult",
        toolCallId: "a",
        content: [{ type: "text", text: "ok" }],
        timestamp: 10_100,
        durationMs: 100,
      },
    ],
  },
  {
    id: 3,
    conversationId: 1,
    kind: "pi.compaction",
    model: [{ role: "user", content: "summary" }],
  },
]

function blocks(items: ConversationItem[]) {
  return items.flatMap((item) => (item.kind === "assistant" ? item.blocks : []))
}

void test("blocks carry the saved times: thinking, the whole tool call, and compaction", () => {
  const store = new PartTimesStore()
  store.set("s1", "1", {
    parts: {
      0: { startedAt: 1_200, endedAt: 3_000 },
      1: { startedAt: 3_000, endedAt: 10_000 },
    },
  })
  store.set("s1", "3", { compaction: { startedAt: 20_000, endedAt: 28_000 } })
  const items = itemsFromEntries(entries as never, "s1", (entry) =>
    store.get(publicId(entry.conversationId), String(entry.id))
  )
  const [think, tool, compaction] = blocks(items)
  assert.deepEqual(
    think?.type === "thinking" && [think.startedAt, think.endedAt],
    [1_200, 3_000]
  )
  assert.equal(tool?.type, "tool")
  if (tool?.type !== "tool") return
  // Writing from 3s, running from 10s (result − durationMs), ended at 10.1s.
  assert.equal(tool.callStartedAt, 3_000)
  assert.equal(tool.startedAt, 10_000)
  assert.equal(tool.endedAt, 10_100)
  assert.deepEqual(
    compaction?.type === "compaction" && [
      compaction.startedAt,
      compaction.endedAt,
    ],
    [20_000, 28_000]
  )
})

void test("without a sidecar, blocks have no part times", () => {
  const store = new PartTimesStore()
  const items = itemsFromEntries(entries as never, "s1", (entry) =>
    store.get(publicId(entry.conversationId), String(entry.id))
  )
  for (const block of blocks(items)) {
    assert.equal("callStartedAt" in block, false)
    if (block.type !== "tool") {
      assert.equal("startedAt" in block, false)
      assert.equal("endedAt" in block, false)
    }
  }
})

void test("streaming parts count up, and a thinking part's end comes as one block replacement", () => {
  const first = streamingItem(live([thinking]), undefined, {
    0: { startedAt: 1_000 },
  }) as AssistantItem
  const think = first.blocks[0]
  assert.equal(think?.type === "thinking" && think.startedAt, 1_000)
  assert.equal(think && "endedAt" in think, false)

  const more = streamingItem(
    live([{ ...thinking, thinking: "Let me look. Again" }]),
    undefined,
    { 0: { startedAt: 1_000 } }
  ) as AssistantItem
  assert.deepEqual(
    streamingDelta(first, more).map((operation) => operation.op),
    ["appendBlock"]
  )

  const next = streamingItem(live([thinking, call]), undefined, {
    0: { startedAt: 1_000, endedAt: 3_000 },
    1: { startedAt: 3_000 },
  }) as AssistantItem
  const tool = next.blocks[1]
  assert.equal(tool?.type === "tool" && tool.callStartedAt, 3_000)
  assert.equal(tool?.type === "tool" && tool.startedAt, undefined)
  const operations = streamingDelta(more, next)
  assert.deepEqual(
    operations.map((operation) => operation.op),
    ["replaceBlock", "replaceBlock"]
  )
})

// ---------------------------------------------------------------------------
// A real durable turn with a streamed answer.

const PAUSE_MS = 250

function pause() {
  return new Promise((done) => setTimeout(done, PAUSE_MS))
}

/** A model that streams thinking, then a write call; then a text answer. */
function streamingModels() {
  const model: Model<"openai-completions"> = {
    id: "test",
    name: "Test",
    provider: "test",
    api: "openai-completions",
    baseUrl: "http://localhost",
    reasoning: true,
    input: ["text"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 64000,
    maxTokens: 1024,
  }
  const usage = {
    input: 1,
    output: 1,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 2,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  }
  const stream = (_model: unknown, context: { messages: Message[] }) => {
    const events = createAssistantMessageEventStream()
    const answered = context.messages.at(-1)?.role === "toolResult"
    const message: AssistantMessage = {
      role: "assistant",
      api: "openai-completions",
      provider: "test",
      model: "test",
      content: [],
      stopReason: answered ? "stop" : "toolUse",
      timestamp: Date.now(),
      usage,
    }
    const partial = () => ({ ...message, content: [...message.content] })
    void (async () => {
      events.push({ type: "start", partial: partial() })
      if (answered) {
        message.content.push({ type: "text", text: "Done." })
        events.push({ type: "text_start", contentIndex: 0, partial: partial() })
        await pause()
        events.push({ type: "done", reason: "stop", message })
        return
      }
      message.content.push({ type: "thinking", thinking: "Let me" })
      events.push({
        type: "thinking_start",
        contentIndex: 0,
        partial: partial(),
      })
      await pause()
      message.content[0] = { type: "thinking", thinking: "Let me write." }
      events.push({
        type: "thinking_delta",
        contentIndex: 0,
        delta: " write.",
        partial: partial(),
      })
      await pause()
      message.content.push({
        type: "toolCall",
        id: "call-1",
        name: "write",
        arguments: { path: "a" },
      })
      events.push({
        type: "toolcall_start",
        contentIndex: 1,
        partial: partial(),
      })
      await pause()
      await pause()
      events.push({ type: "done", reason: "toolUse", message })
    })()
    return events
  }
  const models = createModels()
  models.setProvider(
    createProvider({
      id: "test",
      models: [model],
      auth: {
        apiKey: {
          name: "Test",
          async resolve() {
            return { auth: { apiKey: "test" } }
          },
        },
      },
      api: { stream: stream as never, streamSimple: stream as never },
    })
  )
  return models
}

void test("a streamed turn saves its part times, and a reload reads them", async () => {
  const dir = await tempDir("smith-part-times-turn-")
  const write = defineTool({
    name: "write",
    description: "Write a file",
    parameters: Type.Object({ path: Type.String() }),
    execute: async () => textResult("written"),
  })
  const registry = createRegistry()
  registry.install(defineExtension({ name: "write", tools: [write] }))
  const harness = await Harness.open(
    await openNodeSqliteStorage(join(dir, "smith.sqlite")),
    {
      models: streamingModels(),
      registry,
      settings: { progress: { persistWithinMs: 0 } },
    },
    ctx
  )
  const conversation = await harness.createConversation(
    {
      ownership: { kind: "ownerless" },
      agent: { model: TEST_MODEL, cwd: dir },
      init: async (tx, id) => {
        Object.assign(await tx.doc(AgentMetaDoc, id), {
          cwd: dir,
          name: "Times",
          nameSource: "user",
          createdAt: Date.now(),
          modifiedAt: Date.now(),
          firstMessage: "",
          messageCount: 0,
        })
      },
    },
    ctx
  )
  const id = publicId(conversation.id)
  const runtime = {
    harness,
    registry,
    settings: { data: { ...DEFAULT_SETTINGS } },
    resources: { get: async () => ({ skills: [], prompts: [] }) },
    models: { getModel: () => undefined, getAvailableSnapshot: () => [] },
    piSettings: () => ({
      getDefaultThinkingLevel: () => "off",
      getDefaultProvider: () => undefined,
      getDefaultModel: () => undefined,
    }),
  } as unknown as Runtime
  const timesDir = join(dir, "part-times")
  const hub = new EventHub()
  const sent: string[] = []
  hub.subscribe((event) => {
    if (event.agentId === id) sent.push(JSON.stringify(event.payload))
  })
  const agents = new Agents(
    runtime,
    hub,
    new Viewers(join(dir, "viewers")),
    new PartTimesStore(timesDir)
  )
  await agents.load()
  try {
    const before = Date.now()
    const stopWatching = agents.watch(id)
    await agents.prompt(id, { message: "write", images: [] })
    await conversation.waitForIdle(ctx)
    await new Promise((done) => setTimeout(done, 50))
    stopWatching()
    // Live: the thinking and the call went out with a start and no end.
    const streamedBlocks = sent.flatMap((payload) => {
      const value = JSON.parse(payload) as {
        operations?: Array<{
          block?: Record<string, unknown>
          item?: { blocks: Array<Record<string, unknown>> }
        }>
      }
      return (value.operations ?? []).flatMap((operation) => [
        ...(operation.block ? [operation.block] : []),
        ...(operation.item?.blocks ?? []),
      ])
    })
    assert.ok(
      streamedBlocks.some(
        (block) =>
          block.type === "thinking" &&
          typeof block.startedAt === "number" &&
          block.endedAt === undefined
      ),
      "a streaming thinking block without an end"
    )
    assert.ok(
      streamedBlocks.some(
        (block) =>
          block.type === "tool" &&
          typeof block.callStartedAt === "number" &&
          block.running === true
      ),
      "a streaming call with its start"
    )
    await agents.flushMeta()
    assert.ok(existsSync(join(timesDir, `${id}.json`)))

    const check = (items: ConversationItem[]) => {
      const all = blocks(items)
      const think = all.find((block) => block.type === "thinking")
      const tool = all.find((block) => block.type === "tool")
      assert.ok(think?.type === "thinking")
      assert.ok(tool?.type === "tool")
      assert.ok(think.startedAt !== undefined && think.startedAt >= before)
      assert.ok(think.endedAt !== undefined)
      // The thinking streamed for about two pauses, until the call started.
      assert.ok(think.endedAt - think.startedAt >= PAUSE_MS)
      assert.equal(tool.callStartedAt, think.endedAt)
      // The call's arguments streamed for about two pauses before it ran.
      assert.ok(tool.startedAt !== undefined && tool.endedAt !== undefined)
      assert.ok(tool.startedAt - tool.callStartedAt >= PAUSE_MS)
    }
    check((await agents.items(id)).committed)

    // A clone shares the entries, so it reads their times from this file.
    const cloned = await agents.clone(id, "context")
    assert.notEqual(cloned, id)
    check((await agents.items(cloned)).committed)

    // A new process reads the times from the sidecar.
    const reloaded = new Agents(
      runtime,
      new EventHub(),
      new Viewers(join(dir, "viewers-2")),
      new PartTimesStore(timesDir)
    )
    await reloaded.load()
    check((await reloaded.items(id)).committed)
    await reloaded.flushMeta()
  } finally {
    await agents.flushMeta()
    await harness.close(ctx)
  }
})
