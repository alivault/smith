import { test } from "node:test"
import assert from "node:assert/strict"
import { neighbors } from "./jumps.ts"
test("jump buttons skip the current prompt even between physical pixels", () => {
  const at = (...rows: number[]) => neighbors(rows.length, (i) => rows[i]!)
  assert.deepEqual(at(), { previous: undefined, next: undefined })
  assert.deepEqual(at(-212, 0.5, 100), { previous: -212, next: 100 })
  assert.deepEqual(at(-99, -2, -0.9), { previous: -2, next: undefined })
  assert.deepEqual(at(6, 48), { previous: undefined, next: 6 })
  let reads = 0
  assert.deepEqual(
    neighbors(100000, (i) => {
      reads++
      return 30 * (i - 1000)
    }),
    { previous: -30, next: 30 }
  )
  assert.ok(reads < 40)
})
