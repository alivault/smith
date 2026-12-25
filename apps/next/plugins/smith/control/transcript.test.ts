import assert from "node:assert/strict"
import test from "node:test"
import {
  AssistantEntry,
  type Ctx,
  type PiRoamPrincipal,
  type Reference,
  ToolResultEntry,
  UserEntry,
} from "@earendil-works/pi-roam/v1"
import { INPUT_ENTRY } from "@earendil-works/pi-roam/v1/harness"
import type {
  AgentConversation,
  EntriesQuery,
} from "@earendil-works/pi-roam/v1/sessions"
import { readTranscript } from "./transcript.ts"

type Row = { id: number; kind: string; model?: unknown[]; data?: unknown }
const ctx = { principal: { kind: "person" } } as Ctx<PiRoamPrincipal>
const text = (text: string) => ({ type: "text", text })
const user = (id: number, value = `line ${id}`): Row => ({
  id,
  kind: UserEntry.kind,
  model: [{ role: "user", content: value }],
})
const assistant = (id: number, content: unknown[]): Row => ({
  id,
  kind: AssistantEntry.kind,
  model: [{ role: "assistant", content, stopReason: "stop" }],
})

// AgentConversation.entries returns ascending pages even when scanning backwards.
function feed(rows: Row[], onPage?: (query: EntriesQuery) => void) {
  const calls: EntriesQuery[] = []
  const granted = new Set(["read"])
  const state = { value: { kind: "live" } }
  const ref = {
    granted,
    state,
    view: { value: { entries: rows.slice(-2) } },
    entries: async (q: EntriesQuery) => {
      calls.push(q)
      onPage?.(q)
      const matches = rows.filter(
        (r) => r.id >= (q.minEntry ?? 1) && r.id <= (q.maxEntry ?? Infinity)
      )
      return {
        items:
          q.order === "ascending"
            ? matches.slice(0, q.limit)
            : matches.slice(-q.limit),
        more: matches.length > q.limit,
      }
    },
  } as unknown as Reference<typeof AgentConversation>
  return { ref, calls, state, granted }
}

test("read last 6 or 50, search across sparse id ranges and fill a centred window at either edge", async () => {
  const rows = Array.from({ length: 100 }, (_, i) => user(2 * i + 1))
  const { ref, calls } = feed(rows)
  const ids = async (options = {}) =>
    (await readTranscript(ctx, ref, options)).messages.map((m) => m.entry)
  assert.deepEqual(await ids(), [189, 191, 193, 195, 197, 199])
  assert.deepEqual(
    await ids({ last: 50 }),
    rows.slice(-50).map((r) => r.id)
  )
  assert.deepEqual(await ids({ last: 5, entry: 101 }), [97, 99, 101, 103, 105])
  assert.deepEqual(await ids({ last: 4, entry: 1 }), [1, 3, 5, 7])
  assert.deepEqual(await ids({ last: 4, entry: 199 }), [193, 195, 197, 199])
  assert.deepEqual(await ids({ last: 1, entry: 101 }), [101])
  assert.ok(calls.every((call) => call.limit <= 100))
  await assert.rejects(ids({ entry: 100 }), /unavailable/)
  await assert.rejects(ids({ entry: 203 }), /unavailable/)
})

test("display only the human text and ordinary assistant text, never headers, mentions, tool data, images or reasoning", async () => {
  const person = { kind: "person", name: "hidden", person: "id" }
  const input = {
    kind: INPUT_ENTRY,
    data: { author: person, chat: { messages: 1 }, mentions: [{ blocks: 1 }] },
    model: [
      {
        role: "user",
        content: [
          text("hidden header"),
          text("hidden chat"),
          text("hello"),
          text("hidden mention"),
        ],
      },
    ],
  }
  const { ref } = feed([
    { id: 1, ...input },
    { id: 2, ...input, data: { ...input.data, author: { kind: "plugin" } } },
    {
      id: 3,
      kind: "pi.system",
      model: [{ role: "system", content: "hidden" }],
    },
    {
      id: 4,
      kind: "pi.compaction",
      model: [{ role: "user", content: "hidden" }],
    },
    assistant(5, [
      { type: "thinking", thinking: "hidden" },
      { type: "image", data: "hidden" },
      { ...text("hidden"), redacted: true },
      { type: "toolCall", name: "bash", arguments: { key: "hidden" } },
      text("done"),
    ]),
    {
      id: 6,
      kind: ToolResultEntry.kind,
      model: [
        {
          role: "toolResult",
          toolName: "bash",
          content: [text("hidden output")],
          details: { auth: "hidden" },
          isError: false,
        },
      ],
    },
    {
      id: 7,
      kind: ToolResultEntry.kind,
      model: [
        {
          role: "toolResult",
          toolName: "hidden plugin name",
          content: [],
          isError: true,
        },
      ],
    },
  ])
  const result = await readTranscript(ctx, ref)
  assert.deepEqual(result.messages, [
    { entry: 1, role: "user", text: "hello" },
    { entry: 5, role: "assistant", text: "done" },
  ])
  const tools = await readTranscript(ctx, ref, { includeTools: true })
  assert.deepEqual(tools.messages.slice(-2), [
    { entry: 6, role: "tool", text: "bash: completed (output omitted)" },
    { entry: 7, role: "tool", text: "Tool: failed (output omitted)" },
  ])
  assert.doesNotMatch(JSON.stringify(tools), /hidden/)
  await assert.rejects(readTranscript(ctx, ref, { entry: 6 }), /unavailable/)
})

test("pasted secrets and terminal controls are withheld; message and total budgets apply", async () => {
  const sensitive = [
    "Authorization: Bearer private",
    "-----BEGIN PRIVATE KEY-----\nprivate",
    "https://user:private@example.org",
    'OPENAI_API_KEY="private"',
    "ghp_privateabcdef",
    "data:image/png;base64,private",
    "<think>private</think>",
  ]
  const { ref } = feed([
    ...sensitive.map((v, i) => user(i + 1, v)),
    user(8, "hello\u001b\u0007"),
  ])
  const read = await readTranscript(ctx, ref, { last: 8 })
  assert.doesNotMatch(JSON.stringify(read), /private/)
  assert.equal(read.messages.at(-1)?.text, "hello")
  const large = feed(
    Array.from({ length: 50 }, (_, i) => user(i + 1, "abc ".repeat(2000)))
  )
  const long = await readTranscript(ctx, large.ref, { last: 50, entry: 26 })
  assert.ok(long.truncated)
  assert.equal(long.messages.length, 50)
  assert.ok(long.messages.every((m) => m.text.length <= 4096))
  assert.ok(long.messages.reduce((n, m) => n + m.text.length, 0) <= 24000)
})

test("no privileged caller, missing tick, ended reference, revoked page or raw upstream errors", async () => {
  const { ref, granted, state, calls } = feed([user(1)])
  for (const bad of [{ last: 0 }, { last: 51 }, { entry: 0 }, { entry: 1.1 }])
    await assert.rejects(readTranscript(ctx, ref, bad))
  await assert.rejects(
    readTranscript(
      { principal: { kind: "server" } } as Ctx<PiRoamPrincipal>,
      ref
    )
  )
  state.value.kind = "ended"
  await assert.rejects(readTranscript(ctx, ref))
  state.value.kind = "live"
  granted.clear()
  await assert.rejects(readTranscript(ctx, ref))
  assert.equal(calls.length, 0)
  const revoked = feed([user(1)], () => revoked.granted.clear())
  await assert.rejects(readTranscript(ctx, revoked.ref), /unavailable/)
  const failed = feed([user(1)], () => {
    throw Error("hidden detail")
  })
  await assert.rejects(
    readTranscript(ctx, failed.ref),
    /^Error: Transcript unavailable\./
  )
})

test("scan work is capped even for huge stretches of invisible entries", async () => {
  const { ref, calls } = feed(
    Array.from({ length: 1000 }, (_, i) => ({ id: i + 1, kind: "pi.system" }))
  )
  assert.deepEqual(await readTranscript(ctx, ref), {
    messages: [],
    truncated: true,
  })
  assert.ok(calls.length <= 12)
})
