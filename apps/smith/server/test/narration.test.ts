/**
 * Narration: text that Claude writes between tool calls can come back as a
 * `thinking` block whose signature says `narration`. Clients get it as text;
 * the model context keeps the thinking block with its signature.
 */
import assert from "node:assert/strict"
import { join } from "node:path"
import { test } from "node:test"

import {
  createAssistantMessageEventStream,
  createModels,
  createProvider,
  type AssistantMessage,
  type Message,
  type Model,
} from "@earendil-works/pi-ai"
import { createRegistry, Harness } from "@earendil-works/pi-durable"
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node"

import { AgentMetaDoc, Agents, publicId } from "../src/core/agents.ts"
import { applyClientDelta } from "../src/core/client-items.ts"
import {
  assistantBlocks,
  messageText,
  streamingDelta,
  type AssistantItem,
  type ConversationItem,
} from "../src/core/items.ts"
import {
  isNarrationPart,
  thinkingKind,
  visiblePartText,
} from "../src/core/narration.ts"
import type { Runtime } from "../src/core/runtime.ts"
import { DEFAULT_SETTINGS } from "../src/core/settings.ts"
import { Viewers } from "../src/core/viewers.ts"
import { EventHub } from "../src/events.ts"
import { entryRow } from "../src/services/search-index.ts"
import { ctx, tempDir, TEST_MODEL } from "./support.ts"

function varint(value: number) {
  const bytes: number[] = []
  let rest = value
  while (rest >= 0x80) {
    bytes.push((rest & 0x7f) | 0x80)
    rest = Math.floor(rest / 128)
  }
  bytes.push(rest)
  return bytes
}

function lengthField(field: number, body: number[]) {
  return [...varint(field * 8 + 2), ...varint(body.length), ...body]
}

/**
 * A signature with the structure of the real ones: field 1 = 4, then field
 * 2 with a header (field 1 = 20, field 3 = 2, field 7 = 1, field 8 = kind)
 * and an opaque rest, so field 2 has a long (two-byte) length as in the
 * real signatures.
 */
function signature(kind: string, restBytes = 700) {
  const header = [
    0x08,
    0x14,
    0x18,
    0x02,
    0x38,
    0x01,
    ...lengthField(8, [...Buffer.from(kind, "latin1")]),
  ]
  const rest = Array.from({ length: restBytes }, (_, index) => index % 251)
  const envelope = [...lengthField(1, header), ...rest]
  return Buffer.from([0x08, 0x04, ...lengthField(2, envelope)]).toString(
    "base64"
  )
}

const NARRATION = signature("narration")
const REASONING = signature("thinking")

void test("test signatures start like the real ones", () => {
  // The decoded prefixes of two real signatures from a Smith database:
  // 08 04 12 <long length> 0a 10 08 14 18 02 38 01 42 08 "thinking" and
  // 08 04 12 <long length> 0a 11 08 14 18 02 38 01 42 09 "narration".
  const reasoning = Buffer.from(REASONING, "base64")
  assert.deepEqual([...reasoning.subarray(0, 3)], [0x08, 0x04, 0x12])
  assert.deepEqual(
    [...reasoning.subarray(5, 22)],
    [
      0x0a,
      0x10,
      0x08,
      0x14,
      0x18,
      0x02,
      0x38,
      0x01,
      0x42,
      0x08,
      ...Buffer.from("thinkin"),
    ]
  )
  const narration = Buffer.from(NARRATION, "base64")
  assert.deepEqual([...narration.subarray(0, 3)], [0x08, 0x04, 0x12])
  assert.deepEqual(
    [...narration.subarray(5, 17)],
    [
      0x0a,
      0x11,
      0x08,
      0x14,
      0x18,
      0x02,
      0x38,
      0x01,
      0x42,
      0x09,
      ...Buffer.from("na"),
    ]
  )
})

void test("thinkingKind reads the kind from a signature", () => {
  assert.equal(thinkingKind(NARRATION), "narration")
  assert.equal(thinkingKind(REASONING), "thinking")
  // A long envelope length (two-byte varint), as in the real signatures.
  assert.equal(thinkingKind(signature("narration", 2000)), "narration")
  // The start of a real reasoning signature from the user's database.
  assert.equal(
    thinkingKind(
      "CAQSiQYKEAgUGAI4AUIIdGhpbmtpbmcSDA/n+r6iIx52Zl1bqBoMNXlnEFszMtvldUXqIjDA/G/XoP+KTU+bs2oUlO2HQNcBhzkYGVmMNRUesfQQ7NTNvAvX8iB7b++ysNo+cTEqpgUCvZWeTIAY+TkgatNpWpfojJTsBcgmGOnY8mzproh8SPbDzNG82eLhmX9NJjPPlioiHrdlYvnR5BXunC6GVIbIK3+hbjzFK0LyRU1bUDAF2D"
    ),
    "thinking"
  )
})

void test("thinkingKind never throws on bad signatures", () => {
  for (const value of [
    undefined,
    null,
    42,
    "",
    "not base64 !!!",
    "AAAA",
    "////////",
    Buffer.from([0x08, 0x04, 0x12, 0xff]).toString("base64"),
    Buffer.from([0x12, 0x05, 0x0a, 0x10, 0x42]).toString("base64"),
    Buffer.from(Array.from({ length: 64 }, () => 0xff)).toString("base64"),
    signature("other"),
    // A signature cut inside the kind string.
    NARRATION.slice(0, 20),
    "x".repeat(1_000_000),
  ]) {
    assert.equal(thinkingKind(value), undefined, String(value).slice(0, 40))
  }
  assert.equal(
    isNarrationPart({
      type: "thinking",
      thinking: "x",
      thinkingSignature: NARRATION,
      redacted: true,
    }),
    false,
    "a redacted block is never narration"
  )
})

const narrationPart = {
  type: "thinking" as const,
  thinking: "Here are the steps again.",
  thinkingSignature: NARRATION,
}
const reasoningPart = {
  type: "thinking" as const,
  thinking: "I should restate the steps.",
  thinkingSignature: REASONING,
}

void test("narration is text for clients, search, and previews", () => {
  const message = {
    role: "assistant",
    content: [
      reasoningPart,
      narrationPart,
      { type: "toolCall", id: "c1", name: "ask_user", arguments: {} },
    ],
  }
  const blocks = assistantBlocks(message, "entry:1")
  assert.deepEqual(
    blocks.map((block) => block.type),
    ["thinking", "text", "tool"]
  )
  assert.deepEqual(blocks[1], {
    type: "text",
    blockKey: "entry:1:part:1:thinking",
    text: "Here are the steps again.",
    narration: true,
  })
  assert.equal(messageText(message), "Here are the steps again.")
  assert.equal(visiblePartText(reasoningPart), undefined)
  const row = entryRow(
    JSON.stringify({ kind: "pi.assistant", model: [message] })
  )
  assert.match(row?.text ?? "", /Here are the steps again\./)
  assert.doesNotMatch(row?.text ?? "", /restate/)
})

void test("a streaming thinking block turns into text in place when its signature says narration", () => {
  const streaming = (content: unknown[]): AssistantItem => ({
    kind: "assistant",
    itemKey: "streaming",
    renderKey: "streaming",
    blocks: assistantBlocks({ role: "assistant", content }, "streaming"),
    streaming: true,
    done: false,
  })
  const first = streaming([{ type: "thinking", thinking: "Here are" }])
  const second = streaming([
    { type: "thinking", thinking: "Here are the steps again." },
  ])
  const third = streaming([narrationPart])
  const fourth = streaming([
    { ...narrationPart, thinking: "Here are the steps again. More." },
  ])
  const operations = [
    streamingDelta(undefined, first),
    streamingDelta(first, second),
    streamingDelta(second, third),
    streamingDelta(third, fourth),
  ]
  assert.equal(operations[1]![0]!.op, "appendBlock")
  assert.deepEqual(operations[2], [
    {
      op: "replaceBlock",
      contentIndex: 0,
      block: {
        type: "text",
        blockKey: "streaming:part:0:thinking",
        text: "Here are the steps again.",
        narration: true,
      },
    },
  ])
  // More narration text appends to the text block, which keeps its flag.
  assert.equal(operations[3]![0]!.op, "appendBlock")

  let items: ConversationItem[] = []
  for (const step of operations) {
    items = applyClientDelta(items, step) ?? []
  }
  const item = items[0]
  assert.equal(item?.kind, "assistant")
  assert.deepEqual(item?.kind === "assistant" ? item.blocks : [], [
    {
      type: "text",
      blockKey: "streaming:part:0:thinking",
      text: "Here are the steps again. More.",
      narration: true,
    },
  ])
})

void test("a narration block that first streams as text with its signature goes in a whole block", () => {
  const item = (content: unknown[]): AssistantItem => ({
    kind: "assistant",
    itemKey: "streaming",
    blocks: assistantBlocks({ role: "assistant", content }, "streaming"),
    streaming: true,
    done: false,
  })
  const empty = item([])
  const next = item([narrationPart])
  const operations = streamingDelta(empty, next)
  assert.equal(operations[0]?.op, "replaceBlock")
})

const PAUSE_MS = 150

function pause() {
  return new Promise((done) => setTimeout(done, PAUSE_MS))
}

/**
 * A model that streams a reasoning block, then a narration block whose
 * signature comes at its end (as pi-ai's `signature_delta`), then a text
 * answer. It records the messages of each request.
 */
function narrationModels(requests: Message[][]) {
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
    requests.push(structuredClone(context.messages))
    const events = createAssistantMessageEventStream()
    const message: AssistantMessage = {
      role: "assistant",
      api: "openai-completions",
      provider: "test",
      model: "test",
      content: [],
      stopReason: "stop",
      timestamp: Date.now(),
      usage,
    }
    const partial = () => structuredClone(message)
    void (async () => {
      events.push({ type: "start", partial: partial() })
      if (requests.length > 1) {
        message.content.push({ type: "text", text: "Again." })
        events.push({ type: "done", reason: "stop", message })
        return
      }
      message.content.push({ ...reasoningPart })
      events.push({
        type: "thinking_end",
        contentIndex: 0,
        content: "",
        partial: partial(),
      })
      const narration = {
        type: "thinking" as const,
        thinking: "Here are",
        thinkingSignature: "",
      }
      message.content.push(narration)
      events.push({
        type: "thinking_start",
        contentIndex: 1,
        partial: partial(),
      })
      await pause()
      narration.thinking = "Here are the steps again."
      events.push({
        type: "thinking_delta",
        contentIndex: 1,
        delta: " the steps again.",
        partial: partial(),
      })
      await pause()
      narration.thinkingSignature = NARRATION
      events.push({
        type: "thinking_end",
        contentIndex: 1,
        content: narration.thinking,
        partial: partial(),
      })
      await pause()
      message.content.push({ type: "text", text: "Done." })
      events.push({ type: "text_start", contentIndex: 2, partial: partial() })
      await pause()
      events.push({ type: "done", reason: "stop", message })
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

void test("a narration block reaches the client as text, and the model gets the thinking block back", async () => {
  const dir = await tempDir("smith-narration-test-")
  const registry = createRegistry()
  const requests: Message[][] = []
  const harness = await Harness.open(
    await openNodeSqliteStorage(join(dir, "smith.sqlite")),
    {
      models: narrationModels(requests),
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
          name: "Narration",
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
  const hub = new EventHub()
  const sent: string[] = []
  hub.subscribe((event) => {
    if (event.agentId === id) sent.push(JSON.stringify(event.payload))
  })
  const agents = new Agents(runtime, hub, new Viewers(join(dir, "viewers")))
  await agents.load()
  try {
    const stopWatching = agents.watch(id)
    await agents.prompt(id, { message: "steps?", images: [] })
    await conversation.waitForIdle(ctx)
    await new Promise((done) => setTimeout(done, 50))
    stopWatching()

    // While it streamed, the block first went out as thinking, then turned
    // into text with the same key when its signature arrived.
    const operations = sent.flatMap((payload) => {
      const value = JSON.parse(payload) as {
        operations?: Array<{ op: string; block?: { type?: string } }>
      }
      return value.operations ?? []
    })
    assert.ok(
      operations.some(
        (operation) =>
          operation.op === "replaceBlock" &&
          JSON.stringify(operation.block) ===
            JSON.stringify({
              type: "text",
              blockKey: "streaming:part:1:thinking",
              text: "Here are the steps again.",
              narration: true,
            })
      ),
      `a narration replacement in ${JSON.stringify(operations)}`
    )

    // The saved message reaches the client as text.
    const sync = (await agents.stateSync(id)) as {
      items: Array<{
        kind: string
        blocks?: Array<{ type: string; text?: string; narration?: boolean }>
      }>
    }
    const assistant = sync.items.find((item) => item.kind === "assistant")
    assert.deepEqual(
      assistant?.blocks?.map((block) => [
        block.type,
        block.text,
        block.narration,
      ]),
      [
        ["thinking", "I should restate the steps.", undefined],
        ["text", "Here are the steps again.", true],
        ["text", "Done.", undefined],
      ]
    )

    // The stored entry and the next request keep the thinking block.
    await agents.prompt(id, { message: "again", images: [] })
    await conversation.waitForIdle(ctx)
    const sentBack = requests[1]?.find(
      (message) => message.role === "assistant"
    )
    assert.deepEqual(
      sentBack?.role === "assistant" ? sentBack.content : undefined,
      [
        reasoningPart,
        {
          type: "thinking",
          thinking: "Here are the steps again.",
          thinkingSignature: NARRATION,
        },
        { type: "text", text: "Done." },
      ]
    )
    await agents.flushMeta()
  } finally {
    await harness.close(ctx)
  }
})
