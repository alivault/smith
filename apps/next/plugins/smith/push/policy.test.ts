import { createECDH } from "node:crypto"
import assert from "node:assert/strict"
import test from "node:test"
import { webpush } from "./library.ts"
import { allowed, bind, current, payload, valid } from "./policy.ts"

const google = "https://fcm.googleapis.com/fcm/send/abc:def-G_1"
const apple = "https://web.push.apple.com/abc_X1"
const firefox = "https://updates.push.services.mozilla.com/wpush/v2/abc9_d-t"

test("official server library loads without creating credentials or sending", () => {
  assert.equal(typeof webpush.sendNotification, "function")
  assert.equal(typeof webpush.generateVAPIDKeys, "function")
})

test("only literal supported provider endpoints pass", () => {
  for (const url of [apple, google, firefox]) assert.ok(allowed(url))
  for (const url of [
    null,
    42,
    "",
    "https://127.0.0.1/send",
    "https://[::1]/send",
    "https://169.254.169.254/latest/",
    "https://web.push.apple.com.invalid/path",
    "https://web.push.apple.com@evil.example/send",
    "https://user@web.push.apple.com/abc",
    "https://web.push.apple.com:443/abc",
    "https://web.push.apple.com/../abc",
    "https://web.push.apple.com/",
    "https://web.push.apple.com\\@evil.example/send",
    "http://web.push.apple.com/abc",
    "https://fcm.googleapis.com/other/abc",
    "https://updates.push.services.mozilla.com/wpush/v3/abc",
    google + "%2f",
    apple + "?x",
    apple + "#x",
    apple + "\n",
    apple + "x".repeat(2048),
  ])
    assert.equal(allowed(url), false, String(url))
})

// Standard public P-256 generator point; not a subscription or generated key.
const point = Buffer.from(
  "046b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c2964fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5",
  "hex"
).toString("base64url")
const first = {
  person: "owner",
  signIn: "a",
  endpoint: apple,
  auth: Buffer.alloc(16).toString("base64url"),
  p256dh: point,
}
const second = { ...first, signIn: "b", endpoint: firefox }

test("canonical, correctly sized auth and valid uncompressed point required", () => {
  assert.ok(valid(first))
  for (const auth of [
    "",
    first.auth + "==",
    first.auth.slice(1),
    first.auth.slice(0, -1) + "B",
  ])
    assert.equal(valid({ ...first, auth }), false)
  for (const p256dh of [
    "",
    point + "=",
    Buffer.alloc(65, 4).toString("base64url"),
  ])
    assert.equal(valid({ ...first, p256dh }), false)
})
test("sign-out and owner change drop bindings; explicit transfer is unique and bounded", () => {
  const rows = [first, second]
  assert.deepEqual(current(rows, "owner", new Set(["b"])), [second])
  assert.deepEqual(current(rows, "new-owner", new Set(["a", "b"])), [])
  const transfer = { ...second, endpoint: first.endpoint }
  assert.deepEqual(bind(rows, transfer), [transfer])
  const full = Array.from({ length: 32 }, (_, i) => ({
    ...first,
    signIn: String(i),
    endpoint: google + i,
  }))
  assert.throws(() => bind(full, first))
  assert.equal(bind(full, full[0]!).length, 32)
})
test("a push names the agent, leads to it, and replaces the one before", () => {
  const session = "01a2b142-073b-7306-8da6-c073e9a324cb"
  const done = payload("finished", { session, name: " Grid\n work " })
  assert.deepEqual(JSON.parse(done.message), {
    title: "Smith · Agent finished",
    body: "Grid work",
    path: `/at/w/${session}`,
    tag: `turn:${session}`,
  })
  // What a push service takes as a topic.
  assert.match(done.topic, /^[\w-]{32}$/)
  const client = createECDH("prime256v1")
  client.generateKeys()
  const request = webpush.generateRequestDetails(
    {
      endpoint: google,
      keys: {
        p256dh: client.getPublicKey("base64url"),
        auth: Buffer.alloc(16, 1).toString("base64url"),
      },
    },
    done.message,
    { TTL: 3600, topic: done.topic }
  )
  assert.equal(request.headers.Topic, done.topic)
  assert.ok(!request.body!.includes("Grid work"), "Not encrypted")
  const failed = payload("failed", { session, name: "x".repeat(5000) })
  assert.equal(failed.topic, done.topic)
  assert.ok(failed.message.length < 400)
  assert.notEqual(payload("question", { session, name: "" }).topic, done.topic)
  const lost = JSON.parse(
    payload("question", { session: "/../x", name: "" }).message
  )
  assert.equal(lost.path, undefined)
  assert.equal(lost.body, "Open Smith to see what changed.")
})
