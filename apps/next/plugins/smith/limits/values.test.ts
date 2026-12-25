import assert from "node:assert/strict"
import test from "node:test"
import { FIRST, parsePatterns, PATTERNS, Starts } from "./values.ts"

const busy = (name: string) => ({ name, run: { kind: "busy" } })
const idle = (name: string) => ({ name, run: { kind: "idle" } })

test("subagents started at the same moment count before they are listed", () => {
  const starts = new Starts()
  assert.equal(starts.allow("a", [], 2, 0), undefined)
  assert.equal(starts.allow("b", [], 2, 1), undefined)
  assert.deepEqual(starts.allow("c", [], 2, 2), { running: 2 })
  // Listed now, and not counted twice.
  assert.deepEqual(starts.allow("c", [busy("a"), busy("b")], 2, 3), {
    running: 2,
  })
  assert.equal(starts.allow("c", [idle("a"), busy("b")], 2, 4), undefined)
})
test("a repeated start is one start, and one that never came is forgotten", () => {
  const starts = new Starts()
  assert.equal(starts.allow("a", [], 1, 0), undefined)
  assert.equal(starts.allow("a", [], 1, 10), undefined)
  assert.deepEqual(starts.allow("b", [], 1, 20), { running: 1 })
  assert.equal(starts.allow("b", [], 1, 40_000), undefined)
})
test("0 is no limit", () => {
  const starts = new Starts()
  const rows = Array.from({ length: 80 }, (_, i) => busy(`${i}`))
  assert.equal(starts.allow("more", rows, 0, 0), undefined)
})
test("patterns name files, never paths", () => {
  assert.deepEqual(parsePatterns(FIRST.copy.join(", ")), [".env*"])
  assert.deepEqual(parsePatterns(" .env, .env ,\nlocal settings.json,"), [
    ".env",
    "local settings.json",
  ])
  assert.deepEqual(parsePatterns(""), [])
  for (const text of ["../secret", "a/b", "..", ".", "a\\b", "a\u0000b"])
    assert.equal(typeof parsePatterns(text), "string", text)
  assert.match(
    parsePatterns(
      Array.from({ length: PATTERNS + 1 }, (_, i) => i).join()
    ) as string,
    /at most/
  )
})
