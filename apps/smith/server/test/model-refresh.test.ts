import assert from "node:assert/strict"
import { test } from "node:test"
import { setImmediate } from "node:timers/promises"

import { ModelRefresh } from "../src/core/model-refresh.ts"
import { eventMatches, EventHub } from "../src/events.ts"

const opus = {
  provider: "anthropic",
  id: "claude-opus-5-6",
  name: "Opus 5.6",
  reasoning: true,
}
const ok = { aborted: false, errors: new Map<string, Error>() }
const fourHours = 4 * 60 * 60_000

void test("the periodic refresh makes Opus 5.6 available to every agent and draft without a picker open", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "Date"] })
  const hub = new EventHub()
  let runs = 0
  const refresh = new ModelRefresh(
    {
      async refresh(options) {
        assert.equal(options?.allowNetwork, true)
        assert.equal(options.force, false)
        runs++
        return ok
      },
    },
    { availableModels: () => (runs ? [opus] : []) },
    hub
  )
  refresh.start()
  t.after(() => refresh.stop())
  assert.deepEqual(await refresh.refresh(false), {
    availableModels: [],
    errors: [],
  })
  t.mock.timers.tick(fourHours - 1)
  await setImmediate()
  assert.equal(runs, 0)
  t.mock.timers.tick(1)
  await setImmediate()
  const events = hub.eventsAfter(hub.firstSequence)!
  assert.equal(events.length, 1)
  const event = events[0]!
  assert.deepEqual(event.payload, {
    type: "state_sync",
    availableModels: [opus],
  })
  assert.ok(eventMatches(event, "web", "a"))
  assert.ok(eventMatches(event, "ios", "b"))
  assert.ok(eventMatches(event, "preview", undefined))
  assert.deepEqual(await refresh.refresh(false), {
    availableModels: [opus],
    errors: [],
  })
  assert.equal(runs, 1)
  t.mock.timers.tick(fourHours)
  await setImmediate()
  assert.equal(runs, 2)
  assert.equal(hub.currentSequence, event.sequence)
  refresh.stop()
  t.mock.timers.tick(fourHours)
  await setImmediate()
  assert.equal(runs, 2)
})

void test("picker opens share one refresh and one queued force; provider failures return only safe IDs", async (t) => {
  t.mock.timers.enable({ apis: ["Date"] })
  const calls: boolean[] = []
  let active = false
  const refresh = new ModelRefresh(
    {
      async refresh(options) {
        assert.ok(!active)
        active = true
        calls.push(options?.force === true)
        await setImmediate()
        active = false
        const failure = new Error("private response body")
        return {
          aborted: false,
          errors: new Map([
            ["openai-codex", failure],
            ["https://private.example", failure],
          ]),
        }
      },
    },
    { availableModels: () => [opus] },
    new EventHub()
  )
  t.mock.timers.tick(5 * 60_000)
  const results = await Promise.all(
    [false, false, true, true].map((force) => refresh.refresh(force))
  )
  assert.deepEqual(calls, [false, true])
  for (const result of results)
    assert.deepEqual(result, {
      availableModels: [opus],
      errors: ["openai-codex"],
    })
  await refresh.refresh(false)
  await refresh.refresh(true)
  assert.deepEqual(calls, [false, true, true])
})

void test("a picker waits for the active refresh, then reads auth changes during the throttle window", async () => {
  let available = false
  let reads = 0
  const refresh = new ModelRefresh(
    {
      async refresh() {
        await setImmediate()
        available = true
        return ok
      },
    },
    {
      availableModels() {
        reads++
        return available ? [opus] : []
      },
    },
    new EventHub()
  )
  const forced = refresh.refresh(true)
  await Promise.resolve()
  const picker = refresh.refresh(false)
  assert.equal(reads, 1)
  assert.deepEqual((await picker).availableModels, [opus])
  assert.deepEqual(await picker, await forced)
  available = false // The user logged out.
  assert.deepEqual((await refresh.refresh(false)).availableModels, [])
})

void test("a failed pass can be retried and shutdown aborts the pending request", async () => {
  let attempts = 0
  const hub = new EventHub()
  const refresh = new ModelRefresh(
    {
      async refresh(options) {
        if (++attempts === 1) throw new Error("offline")
        const signal = options!.signal!
        await new Promise<void>((resolve) =>
          signal.addEventListener("abort", () => resolve())
        )
        return ok
      },
    },
    { availableModels: () => (attempts > 1 ? [opus] : []) },
    hub
  )
  await assert.rejects(refresh.refresh(true), /offline/)
  const pending = refresh.refresh(true)
  await setImmediate()
  refresh.stop()
  await assert.rejects(pending, { name: "AbortError" })
  assert.equal(hub.currentSequence, hub.firstSequence)
})
