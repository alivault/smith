import assert from "node:assert/strict"
import test from "node:test"
import {
  AssistantEntry,
  ToolResultEntry,
  UserEntry,
} from "@earendil-works/pi-roam/v1"
import type { EntryRecord } from "@earendil-works/pi-roam/v1/server"
import type { EntriesQuery } from "@earendil-works/pi-roam/v1/sessions"
import { scan } from "./scan.ts"

const text = (text: string) => ({ type: "text", text })
const row = (id: number, kind: string, message: unknown) =>
  ({ id, kind, model: [message] }) as unknown as EntryRecord
const user = (id: number, content: string) =>
  row(id, UserEntry.kind, { role: "user", content })
const answer = (id: number, ...content: unknown[]) =>
  row(id, AssistantEntry.kind, { role: "assistant", content })
const tool = (id: number, output: string) =>
  row(id, ToolResultEntry.kind, {
    role: "toolResult",
    toolName: "bash",
    content: [text(output)],
  })
/** Pages are in chronological order, also when they are read backwards. */
const pages = (rows: EntryRecord[]) => async (query: EntriesQuery) => {
  const all = rows.filter((each) => each.id <= (query.maxEntry ?? Infinity))
  return { items: all.slice(-query.limit), more: all.length > query.limit }
}

test("finds messages and tool output, newest first, in any case", async () => {
  const rows = [
    user(1, "Fix the Grid"),
    answer(3, text("I look at the grid."), { type: "toolCall", id: "a" }),
    tool(4, "display: GRID;"),
    answer(6, { type: "thinking", thinking: "the grid is odd" }),
    answer(9, text("Done.")),
  ]
  const found = await scan(pages(rows), "grid")
  assert.deepEqual(
    found.hits.map(({ entry, target, role }) => [entry, target, role]),
    [
      [4, 3, "tool"],
      [3, 3, "assistant"],
      [1, 1, "user"],
    ]
  )
  assert.equal(found.next, null)
  assert.deepEqual((await scan(pages(rows), "odd")).hits, [])
})

test("takes the words as they are written", async () => {
  const rows = [user(1, `${"a ".repeat(80)}f(x)[0]\n\n is ${"b ".repeat(99)}`)]
  const [hit] = (await scan(pages(rows), "F(X)[0]")).hits
  assert.match(hit!.snippet, /^….*f\(x\)\[0\] is b.*…$/)
  assert.deepEqual((await scan(pages(rows), "f.x")).hits, [])
})

test("goes on where it stopped, without a gap or a match twice", async () => {
  const rows = Array.from({ length: 2600 }, (_, i) =>
    user(i * 2 + 1, i % 20 === 0 ? `needle ${i}` : "hay")
  )
  const seen: number[] = []
  let before: number | undefined
  let calls = 0
  do {
    const found = await scan(pages(rows), "needle", before)
    seen.push(...found.hits.map((hit) => hit.entry))
    before = found.next ?? undefined
    assert.ok(++calls < 10)
  } while (before !== undefined)
  assert.equal(seen.length, 130)
  assert.equal(new Set(seen).size, 130)
  assert.deepEqual(
    seen,
    seen.toSorted((a, b) => b - a)
  )
})
