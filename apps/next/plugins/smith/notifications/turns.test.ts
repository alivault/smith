import assert from "node:assert/strict"
import test from "node:test"
import { setTimeout as sleep } from "node:timers/promises"
import { type TurnRow, Turns } from "./turns.ts"

type Run = "idle" | "busy" | "failed" | "stopped"
const row = (id: string, run: Run, answeredAt: number, busy = 0): TurnRow => ({
  row: id,
  name: id.toUpperCase(),
  attention: run === "failed" ? "failed" : run === "busy" ? "working" : "none",
  summary: { run, busy: run === "busy" ? 1 : busy, answeredAt },
})
function watch(waiting: (row: TurnRow) => boolean = () => false) {
  const told: string[] = []
  const turns = new Turns({
    settle: 5,
    waiting: async (row) => waiting(row),
    tell: ({ row, outcome, at }) => told.push(`${row.row} ${outcome} ${at}`),
  })
  return {
    told,
    turns,
    take: async (...rows: TurnRow[]) => {
      turns.take(rows)
      await sleep(15)
    },
  }
}

test("the first rows are history, and each turn is told once", async () => {
  const { told, take } = watch()
  await take(row("a", "idle", 10), row("b", "failed", 5))
  await take(row("a", "busy", 10), row("b", "failed", 5))
  await take(row("a", "idle", 20), row("b", "failed", 5))
  await take(row("a", "idle", 20), row("b", "failed", 5))
  assert.deepEqual(told, ["a finished 20"])
})

test("messages in the queue are one turn", async () => {
  const { told, turns, take } = watch()
  await take(row("a", "idle", 10))
  await take(row("a", "busy", 20))
  await take(row("a", "busy", 30))
  // Still for a moment between two messages.
  turns.take([row("a", "idle", 40)])
  await take(row("a", "busy", 40))
  assert.deepEqual(told, [])
  await take(row("a", "idle", 50))
  assert.deepEqual(told, ["a finished 50"])
})

test("nothing while a timer, a job or a subagent brings it back", async () => {
  let timer = true
  const { told, take } = watch(() => timer)
  await take(row("a", "idle", 10))
  await take(row("a", "idle", 20))
  timer = false
  await take(row("a", "idle", 20))
  await take(row("a", "idle", 30, 1))
  assert.deepEqual(told, [])
  await take(row("a", "idle", 40))
  assert.deepEqual(told, ["a finished 40"])
})

test("a failure is told once, a stop never", async () => {
  const { told, take } = watch()
  await take(row("a", "idle", 10))
  await take(row("a", "busy", 10))
  await take(row("a", "failed", 10))
  await take(row("a", "failed", 10))
  await take(row("a", "busy", 10))
  await take(row("a", "failed", 10))
  await take(row("a", "busy", 10))
  await take(row("a", "stopped", 20))
  await take(row("a", "idle", 20))
  assert.deepEqual(told, ["a failed 10", "a failed 10"])
})

test("a new agent is news, an old one that comes into the list is not", async () => {
  const { told, take } = watch()
  await take(row("a", "idle", 50))
  await take(row("a", "idle", 50), row("old", "idle", 20))
  await take(row("a", "idle", 50), row("new", "idle", 60))
  assert.deepEqual(told, ["new finished 60"])
})

test("nothing after the end", async () => {
  const { told, turns, take } = watch()
  await take(row("a", "idle", 10))
  turns.take([row("a", "idle", 20)])
  turns.end()
  await sleep(15)
  assert.deepEqual(told, [])
})
