import assert from "node:assert/strict"
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test, { type TestContext } from "node:test"
import {
  checkValue,
  type FacetHost,
  type PiRoamPrincipal,
} from "@earendil-works/pi-roam/v1"
import { admitOwner, People } from "@earendil-works/pi-roam/v1/server"
import { Phone, testBody } from "../notifications/phone.ts"
import { Push, SetPhone, TestPhone } from "./contract.ts"
import { webpush } from "./library.ts"
import { servePush } from "./server.ts"
import { save } from "./store.ts"

const owner = { kind: "person", person: "owner", signIn: "a" }
const ctx = { principal: owner }
const browser = { channel: "browser", confirmed: true }
const ntfy = { channel: "ntfy", confirmed: true }
const quiet = { setting: "silencePhoneAtComputer", value: false }
const topic = "http://127.0.0.1:7777/private"

function setup(t: TestContext, configured = false) {
  const dir = mkdtempSync(join(tmpdir(), "smith-phone-"))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, "smith-notifications.json")
  if (configured) writeFileSync(path, JSON.stringify({ ntfy: topic }))
  const posts: unknown[] = [],
    pushes: unknown[] = []
  t.mock.method(
    globalThis,
    "fetch",
    async (url: unknown, options: RequestInit) => {
      posts.push([url, options.body, options.redirect])
      return { ok: true }
    }
  )
  t.mock.method(
    webpush,
    "sendNotification",
    async (row: { endpoint: string }, message: string) => {
      pushes.push([row.endpoint, JSON.parse(message)])
    }
  )
  const generate = t.mock.method(webpush, "generateVAPIDKeys", () => {
    throw Error("No key generation")
  })
  t.after(() => assert.equal(generate.mock.callCount(), 0))
  const phone = new Phone(dir)
  const live = new Set(["a", "b"])
  const signs = {
    rows: {
      ofPersonByLastUse: {
        page: async () => ({
          items: [...live].map((signIn) => ({
            kind: "browser",
            signIn,
            principal: { ...owner, signIn },
          })),
        }),
      },
    },
  }
  const self = {
    registry: () => ({ value: { dataDir: dir } }),
    get: (kind: unknown) =>
      kind === People ? { owner: async () => ({ person: "owner" }) } : signs,
  }
  type Api = {
    phone: (
      args: object,
      context: object
    ) => Promise<ReturnType<Phone["status"]>>
    setPhone: (
      args: object,
      context: object
    ) => Promise<ReturnType<Phone["status"]>>
    testPhone: (args: object, context: object) => Promise<{ accepted: boolean }>
  }
  let api!: Api
  servePush(
    {
      serve: (kind: unknown, make: Function, options: { admit: unknown }) => {
        if (kind !== Push) return
        assert.equal(options.admit, admitOwner)
        api = make({}, owner, {}, self)
      },
    } as unknown as FacetHost<PiRoamPrincipal>,
    () => phone
  )
  return { dir, path, api, live, posts, pushes }
}
test("phone RPCs accept switches and confirmed channel only, not destinations or messages", () => {
  assert.equal(checkValue(TestPhone, browser), undefined)
  for (const bad of [
    { channel: "browser" },
    { ...ntfy, confirmed: false },
    { ...ntfy, url: topic },
    { ...browser, endpoint: topic },
    { ...browser, body: "private" },
  ])
    assert.ok(checkValue(TestPhone, bad))
  assert.ok(checkValue(SetPhone, { ...quiet, ntfy: topic }))
  assert.ok(checkValue(SetPhone, { setting: "url", value: topic }))
})
test("inspection and quiet preference never opt in or require ntfy or push keys", async (t) => {
  const { dir, api, posts, pushes } = setup(t)
  assert.deepEqual(await api.phone({}, ctx), {
    turnDone: true,
    needsInput: true,
    configured: false,
    ntfyEnabled: false,
    silencePhoneAtComputer: true,
  })
  assert.deepEqual(readdirSync(dir), [])
  assert.equal((await api.setPhone(quiet, ctx)).silencePhoneAtComputer, false)
  assert.equal(new Phone(dir).status().silencePhoneAtComputer, false)
  await assert.rejects(
    api.setPhone({ setting: "ntfyEnabled", value: true }, ctx)
  )
  for (const test of [browser, ntfy])
    assert.equal((await api.testPhone(test, ctx)).accepted, false)
  assert.deepEqual(readdirSync(dir), ["smith-phone-preferences.json"])
  assert.deepEqual([...posts, ...pushes], [])
})
test("each read, write and test rechecks current owner browser, not admission-time identity", async (t) => {
  const { api, live, posts, pushes } = setup(t, true)
  await api.phone({}, ctx)
  live.delete("a")
  for (const principal of [
    owner,
    { kind: "worker" },
    { ...owner, person: "other", signIn: "b" },
    { ...owner, signIn: undefined },
  ]) {
    await assert.rejects(api.phone({}, { principal }))
    await assert.rejects(api.setPhone(quiet, { principal }))
    await assert.rejects(api.testPhone(ntfy, { principal }))
    await assert.rejects(api.testPhone(browser, { principal }))
  }
  assert.deepEqual([...posts, ...pushes], [])
})
test("host topic is private and unchanged; tests bypass quiet time but not a paused channel", async (t) => {
  const { dir, path, api, posts, pushes } = setup(t, true)
  assert.deepEqual(await api.phone({}, ctx), {
    turnDone: true,
    needsInput: true,
    configured: true,
    ntfyEnabled: true,
    silencePhoneAtComputer: false,
  })
  await api.setPhone({ ...quiet, value: true }, ctx)
  await assert.rejects(api.testPhone({ ...ntfy, confirmed: false }, ctx))
  assert.equal((await api.testPhone(ntfy, ctx)).accepted, true)
  await api.setPhone({ setting: "ntfyEnabled", value: false }, ctx)
  assert.equal((await api.testPhone(ntfy, ctx)).accepted, false)
  assert.deepEqual(new Phone(dir).status(), {
    turnDone: true,
    needsInput: true,
    configured: true,
    ntfyEnabled: false,
    silencePhoneAtComputer: true,
  })
  assert.equal(readFileSync(path, "utf8"), JSON.stringify({ ntfy: topic }))
  assert.deepEqual(posts, [[topic, testBody, "error"]])
  assert.deepEqual(pushes, [])
})
test("a browser test never fans out to other bindings or ntfy", async (t) => {
  const { dir, api, posts, pushes } = setup(t, true)
  // Fixed public generator point and inert test data; both transports mocked.
  const point = Buffer.from(
    "046b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c2964fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5",
    "hex"
  ).toString("base64url")
  const rows = ["b", "a"].map((signIn) => ({
    person: "owner",
    signIn,
    endpoint: "https://web.push.apple.com/test_" + signIn,
    p256dh: point,
    auth: Buffer.alloc(16).toString("base64url"),
  }))
  save(join(dir, "smith-push.json"), {
    rows,
    vapid: { publicKey: point, privateKey: "_".repeat(43) },
  })
  assert.equal((await api.testPhone(browser, ctx)).accepted, true)
  assert.deepEqual(pushes, [
    [rows[1]!.endpoint, { title: "Smith", body: testBody }],
  ])
  assert.deepEqual(posts, [])
})
