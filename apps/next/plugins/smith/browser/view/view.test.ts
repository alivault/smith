import {
  OneThing,
  OwnerAccess,
  SessionAccess,
} from "@earendil-works/pi-roam/v1/server"
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in"
import assert from "node:assert/strict"
import test from "node:test"
import { BACKGROUND_CONTEXT as ctx, constant } from "@earendil-works/pi-roam/v1"
import {
  type OpenHarness,
  SessionHarness,
  SessionSettings,
} from "@earendil-works/pi-roam/v1/worker/harness"
import {
  Control,
  validControl,
  maxBytes,
  type Frame,
  type Scope,
} from "./contract.ts"
import { mayView, serveBrowserView } from "./server.ts"
import {
  serveBrowserViewWorker,
  inSession,
  readFrame,
  type BrowserView,
} from "./worker.ts"
import { watch } from "./watch.ts"

const scope = { session: "s", conversation: "3", machine: "local" } as Scope
const generation = "00000000-0000-4000-8000-000000000001"
const bytes = Buffer.from([255, 216, 1, 255, 217])
const shot = {
  generation,
  image: bytes.toString("base64"),
  url: "must not cross",
  text: "private",
}
const frame = { generation, jpeg: new Uint8Array(bytes) }

test("only owner with Read and local Use may view (no Send needed)", () => {
  assert.ok(mayView(true, ["read"], "use", true))
  assert.ok(!mayView(false, ["read"], "use", true))
  assert.ok(!mayView(true, ["read"], "read", true))
  assert.ok(!mayView(true, ["read"], "use", false))
  assert.ok(!mayView(true, ["send"], "use", true))
  assert.ok(!mayView(true, undefined, "use", true))
})
test("same numeric ID on another worker, unknown conversations and archived agents are denied", () => {
  const settings = {
    known: true,
    ended: false,
    main: scope.conversation,
    model: null,
    location: null,
    conversations: new Map(),
  } satisfies SessionSettings
  assert.ok(inSession(scope, scope.session, settings))
  assert.ok(!inSession(scope, "elsewhere" as Scope["session"], settings))
  assert.ok(!inSession(scope, scope.session, { ...settings, ended: true }))
  const alternate = { ...scope, conversation: "4" } as Scope
  assert.ok(!inSession(alternate, scope.session, settings))
  settings.conversations.set(alternate.conversation, {})
  assert.ok(inSession(alternate, scope.session, settings))
  settings.conversations.set(alternate.conversation, { archived: true })
  assert.ok(!inSession(alternate, scope.session, settings))
})
function fixture() {
  const state = { machine: "local", current: true }
  const open = {
    location: async (id: string) =>
      id === "3" ? { machine: state.machine } : undefined,
  } as unknown as OpenHarness
  function read(view: BrowserView, previous?: string, target = scope) {
    return readFrame(open, target, () => state.current, view, previous, ctx)
  }
  return { state, read }
}
test("uses only the scoped conversation, projects bounded image bytes, never the reply or URL", async () => {
  const { read } = fixture()
  assert.deepEqual(
    await read(async (id) => {
      assert.equal(id, "3")
      return shot
    }),
    frame
  )
  assert.deepEqual(await read(async () => ({ generation })), { generation })
  assert.equal(await read(async () => undefined), null)
  assert.equal(
    await read(async () => shot, generation.slice(0, -1) + "2"),
    null
  )
  for (const image of [
    "text",
    shot.image + "\n",
    Buffer.alloc(maxBytes + 1).toString("base64"),
  ])
    assert.equal(await read(async () => ({ generation, image })), null)
})
test("stale, changed or mismatched locations and harnesses discard the frame", async () => {
  const { read, state } = fixture()
  let calls = 0
  for (const overrides of [
    { conversation: "03" },
    { conversation: "4" },
    { machine: "other" },
  ])
    await assert.rejects(
      read(
        async () => {
          calls++
          return shot
        },
        undefined,
        { ...scope, ...overrides } as Scope
      )
    )
  assert.equal(calls, 0)
  await assert.rejects(
    read(async () => {
      state.machine = "other"
      return shot
    })
  )
  state.machine = "local"
  await assert.rejects(
    read(async () => {
      state.current = false
      return shot
    })
  )
})

function screen(
  read: (
    generation: string | undefined,
    signal: AbortSignal
  ) => Promise<Frame | null>
) {
  const state = { visible: false, ended: false, paints: 0 }
  const stop = watch({
    read,
    draw: async () => {
      state.visible = true
      state.paints++
    },
    clear: () => {
      state.visible = false
    },
    status: (_, ended) => {
      state.ended = ended
    },
  })
  return { state, stop }
}
const settle = () => new Promise<void>((resolve) => setImmediate(resolve))
test("busy, restart, closure and failed permission checks clear rather than freeze or reconnect", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] })
  for (const last of [
    null,
    { ...frame, generation: "new" },
    new Error("denied"),
  ]) {
    let calls = 0
    const { state } = screen(async (previous) => {
      calls++
      if (calls === 1) return frame
      assert.equal(previous, generation)
      if (calls === 2) return { generation }
      if (last instanceof Error) throw last
      return last
    })
    await settle()
    assert.equal(state.visible, true)
    t.mock.timers.tick(2500)
    await settle()
    assert.equal(state.visible, false)
    t.mock.timers.tick(2500)
    await settle()
    assert.deepEqual(state, { ended: true, visible: false, paints: 1 })
    t.mock.timers.tick(20000)
    await settle()
    assert.equal(calls, 3)
  }
})
test("hiding or a hung capture aborts, clears and ignores late results without overlapping polls", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] })
  for (const timeout of [false, true]) {
    const late = Promise.withResolvers<Frame>()
    let calls = 0,
      request: AbortSignal | undefined
    const { state, stop } = screen(async (_, signal) => {
      request = signal
      return ++calls === 1 ? frame : late.promise
    })
    await settle()
    t.mock.timers.tick(2500)
    await settle()
    assert.equal(calls, 2)
    if (timeout) t.mock.timers.tick(5000)
    else stop()
    assert.equal(request?.aborted, true)
    assert.equal(state.visible, false)
    late.resolve(frame)
    await settle()
    t.mock.timers.tick(10000)
    assert.equal(state.paints, 1)
    assert.equal(calls, 2)
  }
})

const lease = "00000000-0000-4000-8000-000000000002"
const frameId = "00000000-0000-4000-8000-000000000003"
const take: Control = { generation, lease, frame: frameId, action: "take" }
const click: Control = { ...take, action: "click", x: 0, y: 799 }
test("handoff accepts only UUID-scoped actions with matching frame and coordinate shapes", async () => {
  for (const action of ["take", "up", "down", "back"] as const) {
    assert.ok(validControl({ ...take, action }))
    assert.ok(!validControl({ generation, lease, action }))
    assert.ok(!validControl({ ...click, action }))
  }
  for (const action of ["release", "discard"] as const) {
    assert.ok(validControl({ generation, lease, action }))
    assert.ok(!validControl({ ...take, action }))
  }
  assert.ok(validControl(click))
  assert.ok(validControl({ ...click, x: 1279, y: 0 }))
  for (const bad of [
    { action: "type" },
    { cookies: [] },
    { signIn: "browser" },
    { generation: "a".repeat(36) },
    { lease: "a" },
    { frame: "a" },
    { x: 1280 },
    { y: 800 },
    { x: -1 },
    { y: -1 },
    { x: 1.5 },
    { y: 0.5 },
    { x: NaN },
  ])
    assert.ok(!validControl({ ...click, ...bad } as Control))
  assert.ok(!validControl({ ...take, action: "click" }))
  const { read } = fixture()
  assert.deepEqual(await read(async () => ({ ...shot, frame: frameId })), {
    ...frame,
    frame: frameId,
  })
  assert.equal(
    await read(async () => ({ ...shot, frame: "not a frame" })),
    null
  )
})

// Exercise the actual handlers with inert registries. No browser or process.
type Method = (args: unknown, ctx: unknown) => Promise<unknown>
type Handler = (
  scope: Scope,
  principal: object,
  admitted: object,
  self: object
) => { control: Method }
const caller = { kind: "person", person: "owner", signIn: "current" }
function pane() {
  const state = {
    owner: true,
    local: "local",
    reach: "use",
    ticks: ["read", "send", "stop"],
    main: "3",
    live: true,
    kind: "browser",
    during: () => {},
  }
  const calls: unknown[] = []
  const worker = {
    control: async (input: unknown) => {
      calls.push(input)
      return null
    },
  }
  const self = {
    registry: () => ({
      value: {
        host: {
          root: (invoke: (root: unknown) => unknown) =>
            invoke({ get: async () => worker }),
        },
      },
    }),
    get: (key: unknown) => {
      if (key === OwnerAccess)
        return {
          owner: {
            get value() {
              return state.owner
            },
          },
        }
      if (key === SessionAccess)
        return {
          answer: { value: { agentThing: "agent", ticks: state.ticks } },
        }
      if (key === OneThing)
        return {
          thing: {
            get value() {
              return state.local
            },
          },
        }
      if (key === SignIns)
        return {
          rows: {
            ofPersonByLastUse: {
              page: async (
                _who: unknown,
                _n: number,
                _ctx: unknown,
                { after }: { after?: string }
              ) => {
                state.during()
                return after
                  ? {
                      items: state.live
                        ? [
                            {
                              kind: state.kind,
                              signIn: caller.signIn,
                              principal: caller,
                            },
                          ]
                        : [],
                    }
                  : { items: [], next: "page2" }
              },
            },
          },
        }
      return { answers: {} }
    },
    derive: () => ({
      get value() {
        return { kind: state.reach }
      },
    }),
  }
  let control!: Method
  serveBrowserView({
    serve: (_key: unknown, make: Handler) => {
      control = make(scope, { ...caller, signIn: "previous" }, {}, self).control
    },
  } as never)
  function call(input: unknown = take, principal: object = caller) {
    return control(input, {
      ...ctx,
      principal,
      get: async () => ({
        state: { value: { kind: "live" } },
        main: constant(state.main),
        release: () => {},
      }),
    })
  }
  return { call, state, calls }
}
test("control uses the calling owner browser sign-in, not the shared facet sign-in or a supplied ID", async () => {
  const { call, calls } = pane()
  await assert.rejects(call({ ...take, signIn: "forged" }))
  await assert.rejects(call(take, { ...caller, person: "other" }))
  await assert.rejects(call(take, { ...caller, signIn: "revoked" }))
  await assert.rejects(call(take, { kind: "server" }))
  assert.equal(await call(), null)
  assert.deepEqual(calls, [{ request: take, signIn: "current" }])
})
test("lost Read/Send/Stop, owner, local Use, current main or live browser refuses dispatch", async () => {
  for (const permission of ["read", "send", "stop"]) {
    const { call, state, calls } = pane()
    state.during = () => {
      state.ticks.splice(state.ticks.indexOf(permission), 1)
    }
    await assert.rejects(call())
    assert.equal(calls.length, 0)
  }
  for (const change of [
    { owner: false },
    { reach: "read" },
    { local: "different" },
    { main: "4" },
    { live: false },
    { kind: "device" },
  ]) {
    const { call, state, calls } = pane()
    Object.assign(state, change)
    await assert.rejects(call())
    assert.equal(calls.length, 0)
  }
})
function workerFixture() {
  const state = {
    machine: "local",
    main: "3",
    session: "s",
    closing: false,
    archived: false,
    during: () => {},
    dispatch: () => {},
  }
  const open = {
    get closing() {
      return state.closing
    },
    location: async () => {
      state.during()
      return { machine: state.machine }
    },
  }
  const known = {
    known: true,
    get main() {
      return state.main
    },
    conversations: new Map([["3", state]]),
  }
  const self = {
    registry: (key: unknown) => {
      const value =
        key === SessionHarness ? open : key === SessionSettings ? known : state
      return { value, watch: async () => ({ value, stop: () => {} }) }
    },
  }
  const calls: unknown[] = []
  let control!: Method
  const host = {
    serve: (_key: unknown, make: Handler) => {
      control = make(scope, { kind: "server" }, {}, self).control
    },
  }
  serveBrowserViewWorker(
    host as never,
    async () => undefined,
    async (...args) => {
      calls.push(args)
      state.dispatch()
    }
  )
  const controller = new AbortController()
  const call = (kind = "server", request: unknown = click) =>
    control(
      { request, signIn: "verified" },
      { ...ctx, principal: { kind }, abortSignal: controller.signal }
    )
  return { calls, state, controller, call }
}
test("server only, scoped main worker and live location; forwarded once, no retries or diagnostic leaks", async () => {
  const { call, calls, controller, state } = workerFixture()
  await assert.rejects(call("person"))
  await assert.rejects(call("worker"))
  await assert.rejects(call("server", { ...click, x: 1280 }))
  assert.equal(await call(), null)
  assert.deepEqual(calls, [["3", click, "verified", controller.signal]])
  state.dispatch = () => {
    throw Error("private child failure")
  }
  await assert.rejects(call(), (error) => !String(error).includes("private"))
  assert.equal(calls.length, 2)
  controller.abort()
  await assert.rejects(call())
  assert.equal(calls.length, 2)
})
test("worker denies stale main, archived branch, changed machine or session, and closure", async () => {
  for (const change of [
    { main: "4" },
    { archived: true },
    { machine: "other" },
    { session: "other" },
    { closing: true },
  ]) {
    const { call, state, calls } = workerFixture()
    state.during = () => Object.assign(state, change)
    await assert.rejects(call())
    assert.equal(calls.length, 0)
  }
  const { call, state, calls } = workerFixture()
  state.dispatch = () => {
    state.machine = "other"
  }
  await assert.rejects(call())
  assert.equal(calls.length, 1)
})
