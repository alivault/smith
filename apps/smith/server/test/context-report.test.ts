import assert from "node:assert/strict"
import test from "node:test"

import type { Message } from "@earendil-works/pi-ai"
import type { EntryRecord } from "@earendil-works/pi-durable"

import {
  contextHistory,
  contextParts,
  promptDetails,
} from "../src/core/context-report.ts"
import type { PromptTokens } from "../src/core/prompt-tokens.ts"
import type { SystemPromptSection } from "../src/core/system-prompt.ts"
import { png } from "./fixtures/png.ts"

const count = (tokens: number) => ({ tokens, exact: true })
const prompt: PromptTokens = {
  method: "exact",
  pending: false,
  parts: { project_context: count(800), rules: count(200) },
  prompt: count(1000),
  tools: { total: count(500), items: [{ name: "bash", ...count(500) }] },
  total: count(1500),
}
const text = (length: number) => [{ type: "text", text: "a".repeat(length) }]

function parts(
  items: Array<[id: number, kind: string, message: unknown]>,
  total: number | null
) {
  return contextParts({
    entries: items.map(([id, kind]) => ({ id, kind })) as unknown as Pick<
      EntryRecord,
      "id" | "kind"
    >[],
    contributions: items.map(([, , message]) => [message as Message]),
    isReport: (value) => value.startsWith("[Job"),
    prompt,
    promptDetails: [{ label: "Rules", tokens: 1000 }],
    total,
  })
}

const conversation: Array<[number, string, unknown]> = [
  [9, "pi.compaction", { role: "user", content: text(700) }],
  // Kept by the compaction, but the prompt after it takes its place.
  [
    3,
    "pi.system",
    { role: "system", content: "", sections: { skills: "e".repeat(7000) } },
  ],
  [4, "pi.user", { role: "user", content: "Fix the button\nplease" }],
  [
    5,
    "pi.assistant",
    {
      role: "assistant",
      content: [
        { type: "thinking", thinking: "b".repeat(350) },
        { type: "text", text: "c".repeat(350) },
        { type: "toolCall", name: "bash", arguments: { command: "ls" } },
      ],
    },
  ],
  [
    6,
    "pi.tool-result",
    { role: "toolResult", toolName: "bash", content: text(3500) },
  ],
  [
    7,
    "pi.tool-result",
    {
      role: "toolResult",
      toolName: "read",
      content: [
        ...text(35),
        {
          type: "image",
          mimeType: "image/png",
          data: Buffer.from(png(1500, 1000)).toString("base64"),
        },
      ],
    },
  ],
  [8, "pi.user", { role: "user", content: "[Job finished] ok" }],
  [
    10,
    "pi.system",
    { role: "system", content: "", sections: { rules: "r".repeat(3500) } },
  ],
  [
    11,
    "pi.system",
    { role: "system", content: "", sections: { rules: "d".repeat(700) } },
  ],
]

test("the parts of the context add up to the size that the provider told", () => {
  const report = parts(conversation, 20_000)
  assert.ok(Math.abs(report.tokens - 20_000) < 10, String(report.tokens))
  const by = Object.fromEntries(report.parts.map((part) => [part.id, part]))
  assert.deepEqual(
    report.parts.map(({ id }) => id),
    [
      "instructions",
      "tools",
      "summary",
      "user",
      "reports",
      "replies",
      "results",
      "images",
    ]
  )
  // The counts of the prompt and the tools do not take part in the scaling.
  assert.equal(by.tools?.tokens, 500)
  assert.equal(
    by.instructions?.details.find(({ label }) => label === "Rules")?.tokens,
    1000
  )
  // A section that changed is in the context a second time.
  assert.ok(
    by.instructions?.details.some(
      ({ label, tokens }) => label === "Rules, sent again" && tokens > 100
    )
  )
  assert.equal(by.instructions?.details.length, 2)
  assert.deepEqual(
    by.user?.details.map(({ label, entryId }) => [label, entryId]),
    [["Fix the button", "4"]]
  )
  assert.deepEqual(by.replies?.details.map(({ label }) => label).sort(), [
    "Text",
    "Thinking",
    "Tool calls",
  ])
  assert.deepEqual(
    by.results?.details.map(({ label }) => label),
    ["bash", "read"]
  )
  // 1500 × 1000 pixels are about 2000 tokens: twice the 3500 characters.
  const ratio = by.images!.tokens / by.results!.details[0]!.tokens
  assert.ok(ratio > 1.5 && ratio < 2.5, String(ratio))
})

test("without a count of the provider, the parts are estimates", () => {
  const report = parts(conversation, null)
  assert.ok(report.tokens > 4000 && report.tokens < 6000, String(report.tokens))
})

test("the files of the project context share its count", () => {
  const block = (path: string, length: number) =>
    `<project_instructions path="${path}">${"a".repeat(length)}</project_instructions>`
  const sections = [
    {
      id: "project_context",
      title: "Project context",
      text: block("/a/AGENTS.md", 300) + block("/b/AGENTS.md", 100),
      tagged: true,
    },
    { id: "rules", title: "Rules", text: "x", tagged: true },
    { id: "empty", title: "Empty", text: "", tagged: true },
  ] satisfies SystemPromptSection[]
  assert.deepEqual(promptDetails(sections, prompt), [
    { label: "/a/AGENTS.md", tokens: 600 },
    { label: "/b/AGENTS.md", tokens: 200 },
    { label: "Rules", tokens: 200, section: "rules" },
  ])
})

const reply = (id: number, tokens: number) =>
  ({
    id,
    kind: "pi.assistant",
    model: [
      { role: "assistant", timestamp: id, usage: { totalTokens: tokens } },
    ],
  }) as unknown as EntryRecord
const mark = (id: number, kind = "pi.compaction") =>
  ({
    id,
    kind,
    model: [{ role: "user", timestamp: id }],
  }) as unknown as EntryRecord

test("the history has the size at each reply and each compaction", () => {
  const history = contextHistory(
    [
      reply(1, 100),
      reply(2, 300),
      mark(3),
      reply(4, 80),
      mark(5),
      mark(6, "pi.reset"),
    ],
    "all"
  )
  assert.deepEqual(history.points, [
    ["1", 1, 100],
    ["2", 2, 300],
    ["4", 4, 80],
  ])
  assert.deepEqual(history.compactions, [
    { entryId: "3", at: 3, before: 300, after: 80 },
    { entryId: "5", at: 5, before: 80, after: null },
  ])
  assert.equal(history.replies, 3)
})

test("a long history has fewer points, and the recent one starts at a compaction", () => {
  const entries: EntryRecord[] = []
  for (let climb = 0; climb < 20; climb += 1) {
    if (climb > 0) entries.push(mark(climb * 1000))
    for (let index = 1; index <= 201; index += 1)
      entries.push(reply(climb * 1000 + index, index * 1000))
  }
  const all = contextHistory(entries, "all")
  assert.ok(all.points.length <= 1300, String(all.points.length))
  // The top of each climb stays.
  assert.equal(
    all.points.filter(([, , tokens]) => tokens === 201_000).length,
    20
  )
  assert.equal(all.compactions.length, 19)
  const recent = contextHistory(entries, "recent")
  assert.equal(recent.points.length, 603)
  assert.equal(recent.points[0]?.[0], "17001")
  assert.equal(recent.compactions.length, 19)
})
