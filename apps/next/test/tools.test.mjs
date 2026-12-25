import assert from "node:assert/strict"
import test from "node:test"
import { apply } from "../plugins/smith/todos/model.ts"
import { optionsFor, valid } from "../plugins/smith/questions/contract.ts"

test("tool replay does not overwrite edits to a task, IDs survive replacement", () => {
  const list = { items: [], nextId: 1, applied: [] }
  const set = {
    op: "set",
    items: [{ text: "Plan", status: "active" }, { text: "Build" }],
  }
  apply(list, set, "first")
  apply(list, { op: "update", id: "2", status: "active" })
  apply(list, set, "first")
  assert.deepEqual(
    list.items.map((i) => i.status),
    ["pending", "active"]
  )
  apply(list, set, "second")
  assert.throws(() => apply(list, { op: "remove", id: "1" }), /No such todo/)
  assert.deepEqual(
    list.items.map((i) => i.id),
    ["3", "4"]
  )
})

test("questions reject unknown, duplicate and incompatible selections", () => {
  const input = { kind: "choice", question: "Which?", options: ["One", "Two"] }
  const answer = (choices, text = "") => ({ choices, text })
  assert.equal(valid(input, answer(["One"])), true)
  assert.equal(valid(input, answer(["Three"])), false)
  assert.equal(valid(input, answer(["One", "Two"])), false)
  assert.equal(valid(input, answer([], "Other")), false)
  assert.equal(
    valid({ ...input, allow_other: true }, answer([], "Other")),
    true
  )
  assert.equal(
    valid({ ...input, kind: "multi" }, answer(["One", "One"])),
    false
  )
  assert.equal(valid({ ...input, kind: "multi" }, answer(["One", "Two"])), true)
  assert.deepEqual(
    optionsFor({ kind: "confirm", question: "Sure?" }).map((o) => o.label),
    ["Yes", "No"]
  )
})
