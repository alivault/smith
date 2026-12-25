import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { runInNewContext } from "node:vm"

test("phone worker displays generic text and never opens a payload URL", async () => {
  const listeners = {},
    shown = [],
    opened = []
  const self = {
    location: { origin: "https://example.org" },
    addEventListener: (type, listener) => (listeners[type] = listener),
    registration: {
      showNotification: (title, { body }) => shown.push([title, body]),
    },
    clients: {
      matchAll: async () => [],
      openWindow: (path) => opened.push(path),
    },
  }
  runInNewContext(
    readFileSync(new URL("../lib/push-worker.js", import.meta.url), "utf8"),
    { self, URL }
  )
  let wait
  const waitUntil = (task) => {
    wait = task
  }
  for (const body of [
    "private conversation",
    "An agent needs your input.",
    "This is a Smith test notification.",
  ]) {
    listeners.push({
      data: { json: () => ({ title: "untrusted", body }) },
      waitUntil,
    })
    await wait
  }
  assert.deepEqual(shown, [
    ["Smith", "Open Smith to see what changed."],
    ["Smith", "An agent needs your input."],
    ["Smith", "This is a Smith test notification."],
  ])
  listeners.notificationclick({
    notification: { close() {}, data: { url: "https://elsewhere.invalid" } },
    waitUntil,
  })
  await wait
  assert.deepEqual(opened, ["/"])
  self.clients.matchAll = async () => [
    { url: "https://example.org/w/abc", focus: () => opened.push("focused") },
  ]
  listeners.notificationclick({ notification: { close() {} }, waitUntil })
  await wait
  assert.deepEqual(opened, ["/", "focused"])
})
