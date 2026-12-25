import assert from "node:assert/strict"
import test, { type TestContext } from "node:test"
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1"
import {
  createRegistry,
  Harness,
  MemoryStorage,
  type ToolExecutionApi,
} from "@earendil-works/pi-roam/v1/worker"
import { conversationKey } from "@earendil-works/pi-roam/v1/harness"
import type { SessionSettings } from "@earendil-works/pi-roam/v1/worker/harness"
import { horizon } from "./contract.ts"
import { parse } from "./schedule.ts"
import { cancelTimer, main, timerPart, Timers } from "./worker.ts"
const start = Date.parse("2026-02-15T10:00:00Z")
const message = "Check the test result"
const once = { message, in: "2s" }
const repeat = { message, every: "10s", max_runs: 2 }

test("relative, zoned absolute and explicitly bounded recurring reminders only", () => {
  for (const [args, delay] of [
    [{ in: "1h30m" }, 5400000],
    [{ in: "2.5" }, 2500],
    [{ at: String(start + 3000) }, 3000],
    [{ at: "2026-02-15T12:00:04+02:00" }, 4000],
    [repeat, 10000],
  ] as const) {
    const got = parse({ ...args, message }, start)
    assert.equal(got.action, "create")
    assert.equal(got.row.nextAt, start + delay)
  }
  for (const args of [
    { in: "-1" },
    { in: "1s bad" },
    { in: "999ms" },
    { in: "31d" },
    { at: "2026-02-30T00:00:00Z" },
    { at: "2026-02-16T13:00" },
    { at: String(start) },
    { in: "1m", at: String(start + 5000) },
    { every: "10s" },
    { every: "9s", max_runs: 2 },
    { every: "10s", max_runs: 21 },
    { every: "2d", max_runs: 16 },
    { in: "1m", max_runs: 3 },
    { cron: "* * * * *" },
    { in: "5s", shell: "echo hi" },
    { action: "cancel", id: 1 },
    { action: "list" },
  ])
    assert.throws(() => parse({ message, ...args } as never, start))
  assert.throws(() => parse({ ...once, message: "   " }, start))
})

// Durable runs entirely in memory. A fake host clock explicitly wakes tasks;
// no real alarms, provider calls, shell, login or disk storage.
class Store extends MemoryStorage {
  override async close() {}
}
async function setup(t: TestContext, store = new Store(), now = start) {
  const gate = { current: true, full: true, checks: Infinity }
  const registry = createRegistry()
  const part = timerPart({
    current: () => gate.current && gate.checks-- > 0,
    full: async () => gate.full,
  })
  registry.install({ name: "test.timers", ...part })
  const h = await Harness.open(
    store,
    {
      registry,
      now: () => now,
      onWake: () => {},
      models: () => {
        throw new Error("no model in test")
      },
    },
    ctx
  )
  t.after(() => h.close(ctx))
  const root = await h.root(ctx)
  const tool = part.tools[0]!
  let callIndex = 0
  const call = async (args: object, callId = String(++callIndex)) => {
    const api = {
      conversationId: root.id,
      callId,
      now: () => now,
      commit: h.commit.bind(h),
      snapshot: h.snapshot.bind(h),
    } as unknown as ToolExecutionApi
    const result = await tool.execute(args as never, api, ctx)
    return (result as { output: { text: string }[] }).output[0]!.text
  }
  const rows = async () => (await h.snapshot(Timers, root.id, ctx))?.rows ?? []
  const delivered = async () =>
    (await root.entries({}, 100, undefined, ctx)).items.filter((e) =>
      JSON.stringify(e.model).includes("[Timer ")
    )
  async function wake(at = now) {
    now = at
    h.resume()
    for (let i = 0; i < 100; i++) {
      await new Promise<void>((resolve) => setImmediate(resolve))
      if (!h.wake().active) return
    }
    throw Error("timer did not reach sleep or completion")
  }
  return { gate, store, tool, h, root, call, rows, delivered, wake }
}

test("durable sleep survives restart; overdue delivery and next checkpoint commit together, no catch-up or duplicates", async (t) => {
  const s = await setup(t)
  assert.equal(s.tool.replay, "unsafe")
  assert.equal(s.tool.scope, "main")
  assert.deepEqual(s.tool.callers, ["model"])
  assert.match(await s.call(repeat, "unique"), /scheduled/)
  assert.match(await s.call(repeat, "unique"), /already recorded/)
  assert.equal((await s.rows()).length, 1)
  await s.wake()
  assert.equal(s.h.wake().at, start + 10000)
  await s.h.close(ctx)
  const second = await setup(t, s.store, start + 60000)
  await second.wake()
  assert.equal((await second.delivered()).length, 1)
  assert.equal(second.h.wake().at, start + 70000)
  assert.equal((await second.rows())[0]?.runs, 1)
  await second.h.close(ctx)
  const third = await setup(t, s.store, start + 62000)
  await third.wake()
  assert.equal((await third.delivered()).length, 1)
  await third.wake(start + 70000)
  assert.equal((await third.delivered()).length, 2)
  assert.equal((await third.rows())[0]?.status, "done")
  assert.equal(third.h.wake().at, undefined)
  await third.h.close(ctx)
  const last = await setup(t, s.store, start + 90000)
  await last.wake()
  assert.equal((await last.delivered()).length, 2)
})

test("cancel a queued or sleeping timer atomically, never a stale or unrelated target", async (t) => {
  for (const sleep of [true, false]) {
    const s = await setup(t)
    await s.call(once)
    const [{ id, createdAt }] = (await s.rows()) as [
      NonNullable<Awaited<ReturnType<typeof s.rows>>[number]>,
    ]
    if (sleep) await s.wake()
    assert.match(await s.call({ action: "list" }), /pending/)
    await assert.rejects(s.call({ action: "cancel", id: id + 1 }))
    await assert.rejects(
      s.h.commit(
        (tx) =>
          cancelTimer(tx, s.root.id, id, () => true, {
            id,
            createdAt: createdAt + 1,
            confirmed: true,
          }),
        ctx
      )
    )
    await assert.rejects(
      s.h.commit(
        (tx) =>
          cancelTimer(tx, s.root.id, id, () => false, {
            id,
            createdAt,
            confirmed: true,
          }),
        ctx
      )
    )
    assert.equal((await s.rows())[0]!.status, "pending")
    if (sleep)
      await s.h.commit(
        (tx) =>
          cancelTimer(tx, s.root.id, id, () => true, {
            id,
            createdAt,
            confirmed: true,
          }),
        ctx
      )
    else await s.call({ action: "cancel", id })
    await assert.rejects(s.call({ action: "cancel", id }))
    await s.wake(start + 5000)
    assert.equal((await s.rows())[0]!.status, "cancelled")
    assert.equal((await s.delivered()).length, 0)
    assert.equal((await s.h.getTask(id, ctx))?.state.status, "terminal")
  }
})

test("only the current live main retains delivery, with full profile and bounded lifetime", async (t) => {
  for (const reason of ["full", "current", "expired"] as const) {
    const s = await setup(t)
    const key = conversationKey(s.root.id)
    const settings = {
      known: true,
      ended: false,
      main: key,
      conversations: new Map(),
      model: null,
      location: null,
    } satisfies SessionSettings
    assert.ok(main(settings, key))
    assert.ok(!main({ ...settings, ended: true }, key))
    settings.conversations.set(key, { archived: true })
    assert.ok(!main(settings, key))
    await s.call(once)
    await s.wake()
    if (reason !== "expired") {
      s.gate[reason] = false
      await assert.rejects(s.call(once))
    }
    await s.wake(start + (reason === "expired" ? horizon + 1 : 3000))
    assert.equal((await s.rows())[0]?.status, "skipped")
    assert.equal((await s.delivered()).length, 0)
  }
})

test("pending cap and abort are durable", async (t) => {
  const s = await setup(t)
  for (let i = 0; i < 8; i++) await s.call(once)
  await assert.rejects(s.call(once), /Eight/)
  const id = (await s.rows())[0]!.id
  await s.h.abortTask(id, ctx)
  await s.wake()
  assert.equal((await s.rows())[0]!.status, "cancelled")
  await s.call(once)
})

test("a main change during admission rolls back the submission and settles the row without retry", async (t) => {
  const s = await setup(t)
  await s.call(once)
  await s.wake()
  // Still current at the phase start and within the transaction before admit,
  // no longer current by the time that admission would commit.
  s.gate.checks = 2
  await s.wake(start + 3000)
  assert.equal((await s.rows())[0]!.status, "skipped")
  assert.equal((await s.delivered()).length, 0)
  assert.equal(s.h.wake().at, undefined)
})
