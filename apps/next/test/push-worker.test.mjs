import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { runInNewContext } from "node:vm"

const path = "/at/w/01a2b142-073b-7306-8da6-c073e9a324cb"

test("a push says what happened, and a press leads only to an agent here", async () => {
  const listeners = {},
    shown = [],
    did = []
  const self = {
    location: { origin: "https://example.org" },
    addEventListener: (type, listener) => (listeners[type] = listener),
    registration: {
      showNotification: (title, options) => shown.push({ title, ...options }),
    },
    clients: {
      matchAll: async () => [],
      openWindow: (path) => did.push(`open ${path}`),
    },
  }
  runInNewContext(
    readFileSync(new URL("../lib/push-worker.js", import.meta.url), "utf8"),
    { self, URL }
  )
  let wait
  const waitUntil = (task) => (wait = task)
  const push = async (json) => {
    listeners.push({ data: { json }, waitUntil })
    await wait
    return shown.at(-1)
  }
  const press = async (data) => {
    listeners.notificationclick({
      notification: { close() {}, data },
      waitUntil,
    })
    await wait
    return did.splice(0)
  }
  const note = await push(() => ({
    title: "Smith · Agent finished",
    body: "Grid work",
    path,
    tag: "turn:1",
  }))
  assert.equal(note.title, "Smith · Agent finished")
  assert.equal(note.body, "Grid work")
  assert.equal(note.tag, "turn:1")
  assert.equal(note.data.path, path)

  const broken = await push(() => {
    throw new Error("Not JSON")
  })
  assert.equal(broken.title, "Smith")
  assert.equal(broken.body, "Open Smith to see what changed.")
  const elsewhere = await push(() => ({ path: "https://elsewhere.invalid" }))
  assert.equal(elsewhere.data.path, undefined)

  assert.deepEqual(await press({ path }), [`open ${path}`])
  for (const bad of ["https://elsewhere.invalid", `${path}/../../x`, 5])
    assert.deepEqual(await press({ path: bad }), ["open /"])

  // An open Smith goes there itself.
  const page = (name, more) => ({
    url: "https://example.org/at/w/x",
    focus: () => did.push(`focus ${name}`),
    postMessage: ({ type, path }) => did.push(`${name} ${type} ${path}`),
    ...more,
  })
  self.clients.matchAll = async () => [
    page("other", { url: "https://elsewhere.invalid/" }),
    page("hidden", { visibilityState: "hidden" }),
    page("seen", { visibilityState: "visible" }),
  ]
  assert.deepEqual(await press({ path }), [
    `seen smith:open ${path}`,
    "focus seen",
  ])
  assert.deepEqual(await press(undefined), ["focus seen"])
})
