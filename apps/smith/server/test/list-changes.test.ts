import assert from "node:assert/strict"
import test from "node:test"

import { ListChanges } from "../src/core/list-changes.ts"

function trackedList(options?: ConstructorParameters<typeof ListChanges>[0]) {
  const lists = new ListChanges(options)
  const values = new Map<string, string>()
  const read = (since?: string, name = "project") =>
    lists.read(name, [...values.keys()], (id) => [values.get(id)], since)
  return { values, read }
}

test("a reader without a cursor gets no changes, only a cursor", () => {
  const { values, read } = trackedList()
  values.set("s1", "idle")
  assert.equal(read().changes, undefined)
  assert.equal(read("other.1").changes, undefined)
  assert.equal(read("junk").changes, undefined)
})

test("each reader gets what changed after its own cursor", () => {
  const { values, read } = trackedList()
  values.set("s1", "idle").set("s2", "idle")
  const first = read().cursor
  values.set("s1", "working")
  const second = read(first)
  assert.deepEqual(second.changes, { changed: ["s1"], removed: [] })
  values.set("s3", "idle")
  values.delete("s2")
  assert.deepEqual(read(second.cursor).changes, {
    changed: ["s3"],
    removed: ["s2"],
  })
  assert.deepEqual(read(first).changes, {
    changed: ["s1", "s3"],
    removed: ["s2"],
  })
})

test("nothing changed keeps the cursor", () => {
  const { values, read } = trackedList()
  values.set("s1", "idle")
  const { cursor } = read()
  assert.deepEqual(read(cursor), {
    cursor,
    changes: { changed: [], removed: [] },
  })
})

test("an agent that comes back is changed, not removed", () => {
  const { values, read } = trackedList()
  values.set("s1", "idle")
  const { cursor } = read()
  values.delete("s1")
  read(cursor)
  values.set("s1", "idle")
  assert.deepEqual(read(cursor).changes, { changed: ["s1"], removed: [] })
})

test("a list that is forgotten or lost many agents is sent in full again", () => {
  const lists = trackedList({ maxLists: 1 })
  lists.values.set("s1", "idle")
  const { cursor } = lists.read()
  lists.read(undefined, "another project")
  assert.equal(lists.read(cursor).changes, undefined)

  const agents = trackedList({ maxRemoved: 1 })
  agents.values.set("s1", "idle").set("s2", "idle")
  const before = agents.read().cursor
  agents.values.clear()
  assert.equal(agents.read(before).changes, undefined)
})
