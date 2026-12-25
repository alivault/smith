import assert from "node:assert/strict"
import test from "node:test"
import { labelled, type Model, recentRows } from "./list.ts"

const model = (id: string, name: string): Model => ({
  key: `p\n${id}`,
  provider: "p",
  providerLabel: "P",
  info: { model: id, name, reasoning: true },
})
const rows = labelled([
  model("claude-haiku-4-5-20251001", "Claude Haiku 4.5"),
  model("claude-opus-4-10", "Claude Opus 4.10"),
  model("claude-opus-4-9", "Claude Opus 4.9"),
  model("claude-haiku-4-5", "Claude Haiku 4.5 (latest)"),
  model("claude-opus-5", "Claude Opus 5"),
])
test("families together, newest first, twins told apart", () => {
  assert.deepEqual(
    rows.map(({ label, detail }) =>
      [label, detail].filter(Boolean).join(" · ")
    ),
    [
      "Haiku 4.5 · Latest",
      "Haiku 4.5 · 2025-10-01",
      "Opus 5",
      "Opus 4.10",
      "Opus 4.9",
    ]
  )
})
test("the current model leads the recent ones, and gone ones are left out", () => {
  const recent = recentRows(rows, "p\nclaude-opus-5", [
    "p\ngone",
    "p\nclaude-haiku-4-5",
    "p\nclaude-opus-5",
  ])
  assert.deepEqual(
    recent.map(({ label }) => label),
    ["Opus 5", "Haiku 4.5"]
  )
  assert.deepEqual(recentRows(rows, undefined, []), [])
})
