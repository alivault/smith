import assert from "node:assert/strict"
import test from "node:test"
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1"
import { OwnerAccess, SessionAccess } from "@earendil-works/pi-roam/v1/server"
import { TimerWorker } from "./contract.ts"
import { serveTimerPane } from "./server.ts"

const principal = { kind: "person", person: "owner", signIn: "browser" }
const scope = { session: "s", conversation: "2" }
const request = { id: 8, createdAt: 12345, confirmed: true }
type Handlers = {
  list: (args: object, context: object) => Promise<unknown>
  cancel: (args: object, context: object) => Promise<unknown>
}
function fixture() {
  const owner = { value: true }
  const ticks = ["read", "send", "stop"]
  const calls: unknown[] = []
  const state = { during: () => {}, after: () => {} }
  const root = {
    get: async (key: unknown, params: unknown) => {
      assert.equal(key, TimerWorker)
      assert.deepEqual(params, scope)
      state.during()
      return {
        list: async () => {
          state.after()
          return []
        },
        cancel: async (args: unknown) => {
          calls.push(args)
          return null
        },
      }
    },
  }
  const self = {
    registry: () => ({
      value: { host: { root: (run: (r: object) => unknown) => run(root) } },
    }),
    get: (key: unknown) => {
      if (key === OwnerAccess) return { owner }
      if (key === SessionAccess) return { answer: { value: { ticks } } }
      throw Error("unexpected lookup")
    },
  }
  let api!: Handlers
  serveTimerPane({
    serve: (_key: unknown, make: (...args: object[]) => Handlers) => {
      api = make(scope, principal, {}, self)
    },
  } as never)
  return {
    owner,
    ticks,
    calls,
    state,
    list: (caller: object = principal) =>
      api.list({}, { ...ctx, principal: caller }),
    cancel: () => api.cancel(request, { ...ctx, principal }),
  }
}
test("timer pane list requires signed-in owner Read; cancel also needs live Send and Stop", async () => {
  const f = fixture()
  for (const caller of [
    { ...principal, signIn: undefined },
    { ...principal, person: "other" },
    { kind: "worker" },
  ])
    await assert.rejects(f.list(caller))
  assert.deepEqual(await f.list(), { rows: [], canCancel: true })
  await f.cancel()
  assert.deepEqual(f.calls, [request])
  for (const tick of ["send", "stop"]) {
    const g = fixture()
    g.state.during = () => {
      g.ticks.splice(g.ticks.indexOf(tick), 1)
    }
    await assert.rejects(g.cancel())
    g.state.during = () => {}
    assert.deepEqual(await g.list(), { rows: [], canCancel: false })
    assert.equal(g.calls.length, 0)
  }
  f.state.after = () => {
    f.owner.value = false
  }
  await assert.rejects(f.list())
  await assert.rejects(f.cancel())
  f.owner.value = true
  f.ticks.shift()
  await assert.rejects(f.list())
  await assert.rejects(f.cancel())
  assert.deepEqual(f.calls, [request])
})
