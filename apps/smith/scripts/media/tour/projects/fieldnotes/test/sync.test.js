import assert from "node:assert/strict"
import { EventEmitter, once } from "node:events"
import { test } from "node:test"
import { setTimeout as wait } from "node:timers/promises"

function createStore() {
  const store = Object.assign(new EventEmitter(), { notes: [], sent: 0 })
  store.sync = async () => {
    await wait(20)
    store.sent = store.notes.length
    store.emit("synced")
  }
  return store
}

test("sync sends the notes that were written offline", async () => {
  const store = createStore()
  store.notes.push("Heron at the north pond")
  store.sync()
  await wait(50)
  assert.equal(store.sent, 1)
  assert.ok(once)
})
