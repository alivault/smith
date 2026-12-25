import test from "node:test"
import assert from "node:assert/strict"
import { EventEmitter } from "node:events"
import { randomUUID } from "node:crypto"
import { BrowserPool } from "./manager.ts"

function fixture() {
  const pool = new BrowserPool(),
    generation = randomUUID(),
    lease = randomUUID()
  const calls: unknown[] = []
  const child = Object.assign(new EventEmitter(), {
    connected: true,
    disconnect() {
      this.connected = false
    },
    kill() {},
    send(input: { frame?: string }) {
      if (input.frame)
        return queueMicrotask(() =>
          child.emit("message", { frame: input.frame, image: "jpeg" })
        )
      calls.push(input)
      queueMicrotask(() => child.emit("message", { text: "Done" }))
    },
  })
  const row = { generation, child, frames: new Set<string>(), busy: false }
  ;(pool as unknown as { instances: Map<string, unknown> }).instances.set(
    "1",
    row
  )
  return {
    pool,
    child,
    calls,
    request: { lease, generation },
    frame: async () => {
      const shot = await pool.view("1")
      assert.ok(shot?.frame)
      return shot.frame
    },
  }
}
test("control is bound to the exact browser, sign-in, lease and single-use frame", async (t) => {
  const { pool, calls, request, frame } = fixture()
  t.after(() => pool.shutdown())
  const take = { ...request, frame: await frame(), action: "take" as const }
  await assert.rejects(
    pool.control("1", { ...take, generation: randomUUID() }, "owner")
  )
  await assert.rejects(
    pool.control("1", { ...take, frame: randomUUID() }, "owner")
  )
  await pool.control("1", take, "owner")
  await assert.rejects(pool.control("1", take, "owner"))
  for (const action of ["open", "close", "snapshot"])
    await assert.rejects(pool.perform("1", { action }), /person/)
  const click = {
    ...request,
    frame: await frame(),
    action: "click" as const,
    x: 22,
    y: 23,
  }
  await assert.rejects(pool.control("1", click, "other"))
  await assert.rejects(
    pool.control("1", { ...click, lease: randomUUID() }, "owner")
  )
  await pool.control("1", click, "owner")
  await assert.rejects(pool.control("1", click, "owner"))
  assert.equal(calls.length, 2)
  assert.ok(!JSON.stringify(calls).includes(request.lease))
  const release = { ...request, action: "release" as const }
  await assert.rejects(pool.control("1", release, "other"))
  await pool.control("1", release, "owner")
  await assert.rejects(pool.control("1", release, "owner"))
  await pool.perform("1", { action: "snapshot" })
  assert.deepEqual(calls.at(-1), { agent: { action: "snapshot" } })
})
test("an expired or abandoned handoff discards the instance, never automatically returns it", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] })
  const { pool, child, request, frame } = fixture()
  t.after(() => pool.shutdown())
  await pool.control(
    "1",
    { ...request, action: "take", frame: await frame() },
    "owner"
  )
  t.mock.timers.tick(119999)
  await frame()
  assert.equal(child.connected, true)
  t.mock.timers.tick(1)
  assert.equal(child.connected, false)
  assert.equal(await pool.view("1"), undefined)
})
