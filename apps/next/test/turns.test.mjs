import assert from "node:assert/strict"
import test from "node:test"
import { smithTurns } from "../lib/transcript/smith-turns.ts"

const entry = (id, timestamp, kind = "pi.assistant") => ({
  id,
  kind,
  model: [{ timestamp }],
})
const user = (id, at) => ({
  kind: "user",
  key: `e:${id}`,
  entry: entry(id, at, "pi.user"),
})
const run = (id, at, end = at, more = {}) => ({
  kind: "activity",
  key: `act:${id}`,
  steps: [
    {
      kind: "call",
      call: { toolCall: id, entry: entry(id, at), result: entry(id, end) },
    },
  ],
  ...more,
})
const answer = (id, at, final = false) => ({
  kind: "answer",
  key: `a:${id}`,
  entry: entry(id, at),
  final,
})
const edge = (more = false) => ({ kind: "edge", key: "edge", more })
const results = { kind: "results", key: "r:1", results: [] }
const turns = (rows, { busy = false, reveal, kept = new Map() } = {}) =>
  smithTurns(rows, busy, reveal, (each) => each.kind === "example.news", kept)
const shape = (rows) =>
  rows
    .map((row) =>
      row.kind === "work" ? `work(${row.rows.map((r) => r.kind)})` : row.kind
    )
    .join(" ")

test("the work before an answer is one row, with its time", () => {
  const rows = [
    edge(),
    user(1, 1000),
    run("a", 2000),
    answer(2, 3000),
    run("b", 4000, 5000),
    answer(3, 9000, true),
  ]
  const shown = turns(rows)
  assert.equal(shape(shown), "edge user work(activity,answer,activity) answer")
  assert.deepEqual([shown[2].from, shown[2].to], [1000, 9000])
  assert.equal(shape(turns(rows.slice(0, 2))), "edge user")
})
test("the turn that goes on stays open, and earlier ones closed", () => {
  const first = [edge(), user(1, 1), run("a", 2), answer(2, 3, true)]
  const now = [user(3, 4), run("b", 5), answer(4, 6), run("c", 7)]
  const rows = [...first, ...now]
  assert.equal(
    shape(turns(rows, { busy: true })),
    "edge user work(activity) answer user activity answer activity"
  )
  // A correction meanwhile does not close what came before it.
  assert.equal(
    shape(turns([...rows, user(5, 8), run("d", 9)], { busy: true })),
    "edge user work(activity) answer user activity answer activity user activity"
  )
})
test("work that ended without an answer stays closed in the next turn", () => {
  const kept = new Map()
  const rows = [edge(), user(1, 1), run("a", 2, 7)]
  const [, , work] = turns(rows, { kept })
  assert.deepEqual([work.kind, work.from, work.to], ["work", 1, 7])
  const next = [...rows, user(2, 9), run("b", 10)]
  const shown = turns(next, { busy: true, kept })
  assert.equal(shape(shown), "edge user work(activity) user activity")
  assert.equal(shown[2], work, "the same object")
})
test("what was made for the reader stays in view", () => {
  const news = {
    kind: "entry",
    key: "e:9",
    entry: entry(9, 5, "example.news"),
  }
  assert.equal(
    shape(
      turns([
        edge(),
        user(1, 1),
        run("a", 2),
        results,
        run("b", 3),
        answer(2, 4, true),
        news,
        run("c", 6),
        answer(3, 7, true),
      ])
    ),
    "edge user work(activity,activity) results answer entry work(activity) answer"
  )
  const failed = { kind: "failed", key: "fail:1", entry: entry(8, 3) }
  assert.equal(
    shape(turns([edge(), user(1, 1), run("a", 2), failed])),
    "edge user work(activity) failed"
  )
})
test("no time without the start, no fold over a message looked for", () => {
  const rows = [edge(true), run("a", 2), answer(5, 3), run("b", 4)]
  assert.equal(turns([...rows, answer(6, 9, true)])[1].from, undefined)
  assert.equal(
    shape(turns(rows, { reveal: 5 })),
    "edge activity answer activity"
  )
})
test("an answer of only thinking is known", () => {
  const rows = [edge(), user(1, 1), run("a", 2, 2, { answeredAt: 2 })]
  assert.equal(turns(rows)[2].answeredAt, 2)
})
