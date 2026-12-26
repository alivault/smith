import assert from "node:assert/strict"
import test from "node:test"
import { type Mode, moveItem, placed, type Waiting } from "./order.ts"

const rows: Waiting[] = [
  { id: 1, mode: "steer" },
  { id: 2, mode: "steer" },
  { id: 3, mode: "followUp" },
  { id: 4, mode: "followUp" },
]
test("a message takes the kind of where it is dropped", () => {
  assert.deepEqual(placed(rows, 3, 2), { item: 4, mode: "followUp", before: 3 })
  assert.deepEqual(placed(rows, 3, 1), { item: 4, mode: "steer", before: 2 })
  assert.deepEqual(placed(rows, 0, 3), {
    item: 1,
    mode: "followUp",
    before: null,
  })
  assert.deepEqual(placed(rows, 0, 2), {
    item: 1,
    mode: "followUp",
    before: 4,
  })
  // At the border it stays what it is.
  assert.deepEqual(placed(rows, 0, 1), { item: 1, mode: "steer", before: null })
  for (const to of [-1, 0, 4]) assert.equal(placed(rows, 0, to), undefined)
})
test("the agent's list, which has them as they came", () => {
  const items = () => [
    { id: 3, mode: "followUp", content: ["c"] },
    { id: 9, mode: "write" },
    { id: 1, mode: "steer" },
    { id: 4, mode: "followUp" },
  ]
  const move = (item: number, before: number | null, mode: Mode) => {
    const list = items()
    const moved = moveItem(list, { item, before, mode })
    return moved && list.map((each) => `${each.id}${each.mode[0]}`).join(" ")
  }
  assert.equal(move(4, 3, "followUp"), "4f 3f 9w 1s")
  assert.equal(move(3, 1, "steer"), "9w 3s 1s 4f")
  assert.equal(move(3, null, "followUp"), "9w 1s 4f 3f")
  assert.equal(move(9, null, "steer"), false)
  assert.equal(move(5, null, "steer"), false)
  assert.equal(move(4, 5, "steer"), false)
})
