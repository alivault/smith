/**
 * APNs to the native iOS app: the provider token, the request, the host of
 * each environment, removal of dead tokens, the CLI, and the API. A local
 * HTTP/2 server plays APNs; no test calls Apple.
 */
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import {
  createPublicKey,
  generateKeyPairSync,
  verify,
  type KeyObject,
} from "node:crypto"
import { readFileSync, statSync, writeFileSync } from "node:fs"
import { mkdir, readFile } from "node:fs/promises"
import {
  createServer,
  type Http2Server,
  type IncomingHttpHeaders,
  type ServerHttp2Session,
  type ServerHttp2Stream,
} from "node:http2"
import type { AddressInfo } from "node:net"
import { join } from "node:path"
import { test } from "node:test"

import {
  apnsRequest,
  ApnsSender,
  APNS_DEFAULT_BUNDLE_ID,
  APNS_DEFAULT_TEAM_ID,
  installApnsKey,
  readApnsConfig,
  type ApnsConfig,
} from "../src/services/apns.ts"
import { Notifier } from "../src/services/notify.ts"
import { tempDir } from "./support.ts"

const KEY_ID = "ABC123DEFG"
const TOKEN = (end: string) => `${"a".repeat(58)}${end}`

/** A throwaway P-256 key, as Apple gives it (PKCS #8 PEM). */
function makeKey() {
  const { privateKey, publicKey } = generateKeyPairSync("ec", {
    namedCurve: "prime256v1",
  })
  return {
    pem: privateKey.export({ type: "pkcs8", format: "pem" }) as string,
    publicKey,
  }
}

async function keyDir() {
  const dir = await tempDir("smith-apns-")
  const key = makeKey()
  const file = join(dir, `AuthKey_${KEY_ID}.p8`)
  writeFileSync(file, key.pem)
  return { dir, file, ...key }
}

function decodeJwt(jwt: string, publicKey: KeyObject) {
  const [header, claims, signature] = jwt.split(".")
  assert.ok(header && claims && signature)
  assert.equal(
    verify(
      "sha256",
      Buffer.from(`${header}.${claims}`),
      { key: publicKey, dsaEncoding: "ieee-p1363" },
      Buffer.from(signature, "base64url")
    ),
    true
  )
  return {
    header: JSON.parse(Buffer.from(header, "base64url").toString()) as Record<
      string,
      unknown
    >,
    claims: JSON.parse(Buffer.from(claims, "base64url").toString()) as Record<
      string,
      unknown
    >,
  }
}

type Received = {
  host: string
  path: string
  headers: IncomingHttpHeaders
  body: Record<string, unknown>
}

/**
 * A fake APNs over cleartext HTTP/2. `answers` maps the end of a device
 * token to a status and a reason; other tokens get 200.
 */
async function fakeApns(
  name: string,
  received: Received[],
  answers: Record<string, [number, string]> = {}
) {
  const server: Http2Server = createServer()
  const sessions = new Set<ServerHttp2Session>()
  server.on("session", (session) => {
    sessions.add(session)
    session.on("close", () => sessions.delete(session))
  })
  server.on(
    "stream",
    (stream: ServerHttp2Stream, headers: IncomingHttpHeaders) => {
      let data = ""
      stream.setEncoding("utf8")
      stream.on("data", (chunk: string) => (data += chunk))
      stream.on("end", () => {
        const path = String(headers[":path"])
        received.push({
          host: name,
          path,
          headers,
          body: JSON.parse(data) as Record<string, unknown>,
        })
        const answer = Object.entries(answers).find(([end]) =>
          path.endsWith(end)
        )?.[1]
        if (!answer) {
          stream.respond({ ":status": 200, "apns-id": "id-1" })
          stream.end()
          return
        }
        stream.respond({
          ":status": answer[0],
          "content-type": "application/json",
        })
        stream.end(JSON.stringify({ reason: answer[1] }))
      })
    }
  )
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done))
  const { port } = server.address() as AddressInfo
  return {
    origin: `http://127.0.0.1:${port}`,
    /** Cut every open connection, as a network error would. */
    drop() {
      for (const session of sessions) session.destroy()
    },
    sessions: () => sessions.size,
    async close() {
      this.drop()
      await new Promise((done) => server.close(done))
    },
  }
}

void test("the provider token is an ES256 JWT that lives 50 minutes", async () => {
  const { file, publicKey } = await keyDir()
  let now = 1_700_000_000_000
  const sender = new ApnsSender({ now: () => now })
  const config: ApnsConfig = {
    keyId: KEY_ID,
    teamId: APNS_DEFAULT_TEAM_ID,
    bundleId: APNS_DEFAULT_BUNDLE_ID,
    keyPath: file,
  }
  const first = sender.token(config)
  const { header, claims } = decodeJwt(first, publicKey)
  assert.deepEqual(header, { alg: "ES256", kid: KEY_ID })
  assert.deepEqual(claims, {
    iss: APNS_DEFAULT_TEAM_ID,
    iat: Math.floor(now / 1000),
  })
  now += 49 * 60_000
  assert.equal(sender.token(config), first)
  now += 2 * 60_000
  const second = sender.token(config)
  assert.notEqual(second, first)
  assert.equal(decodeJwt(second, publicKey).claims.iat, Math.floor(now / 1000))
  // Another key gets its own token.
  assert.notEqual(sender.token({ ...config, keyId: "ZZZ999ZZZZ" }), second)
})

void test("APNs gets the headers and payload, on the host of the environment, and dead tokens go", async () => {
  const { dir, file } = await keyDir()
  installApnsKey(dir, { keyFile: file })
  const received: Received[] = []
  const production = await fakeApns("production", received, {
    dead01: [410, "Unregistered"],
    e50000: [500, "InternalServerError"],
  })
  const development = await fakeApns("development", received, {
    bad002: [400, "BadDeviceToken"],
  })
  const notifier = new Notifier(dir, () => "", {
    sendPush: async () => {
      throw new Error("no Web Push in this test")
    },
    apns: new ApnsSender({
      origins: {
        production: production.origin,
        development: development.origin,
      },
    }),
  })
  try {
    notifier.registerApns({
      token: TOKEN("c0de01"),
      environment: "production",
      label: "Phone",
    })
    notifier.registerApns({
      token: TOKEN("c0de02"),
      environment: "development",
      label: "Pad",
      bundleId: "net.example.dev",
    })
    notifier.registerApns({ token: TOKEN("dead01"), environment: "production" })
    notifier.registerApns({
      token: TOKEN("bad002"),
      environment: "development",
    })
    notifier.registerApns({ token: TOKEN("e50000"), environment: "production" })
    const tag = `done-${"m".repeat(80)}`
    const result = await notifier.sendDetailed({
      title: "Smith (box): turn finished",
      body: "Fix the build",
      url: "https://smith.example/?machine=box&agent=s12",
      tag,
      level: "success",
      machineId: "box",
      agentId: "s12",
    })
    assert.equal(result.delivered, 2)
    assert.deepEqual(result.apns, {
      sent: 2,
      failed: 3,
      removed: 2,
      errors: [
        "500 from 127.0.0.1:" +
          new URL(production.origin).port +
          ": InternalServerError",
      ],
    })
    assert.deepEqual(
      notifier.apnsDevices.map((device) => device.tokenSuffix).sort(),
      ["c0de01", "c0de02", "e50000"]
    )

    const byToken = (end: string) =>
      received.find((item) => item.path.endsWith(end))!
    // Each environment has its own host.
    assert.equal(byToken("c0de01").host, "production")
    assert.equal(byToken("dead01").host, "production")
    assert.equal(byToken("c0de02").host, "development")
    assert.equal(byToken("bad002").host, "development")

    const { headers, body, path } = byToken("c0de01")
    assert.equal(path, `/3/device/${TOKEN("c0de01")}`)
    assert.equal(headers[":method"], "POST")
    assert.match(
      String(headers.authorization),
      /^bearer [\w-]+\.[\w-]+\.[\w-]+$/
    )
    assert.equal(headers["apns-topic"], APNS_DEFAULT_BUNDLE_ID)
    assert.equal(headers["apns-push-type"], "alert")
    assert.equal(headers["apns-priority"], "10")
    assert.equal(headers["apns-collapse-id"], tag.slice(0, 64))
    const expiration = Number(headers["apns-expiration"])
    assert.ok(
      Math.abs(expiration - (Math.floor(Date.now() / 1000) + 3600)) < 10
    )
    assert.deepEqual(body, {
      machineId: "box",
      agentId: "s12",
      url: "https://smith.example/?machine=box&agent=s12",
      tag,
      level: "success",
      aps: {
        alert: { title: "Smith (box): turn finished", body: "Fix the build" },
        sound: "default",
        "thread-id": "box:s12",
      },
    })
    // A device with its own bundle ID gets that topic.
    assert.equal(byToken("c0de02").headers["apns-topic"], "net.example.dev")
    // One token for all requests.
    assert.equal(
      new Set(received.map((item) => item.headers.authorization)).size,
      1
    )

    // A badge only when the notification has a count.
    received.length = 0
    await notifier.send({ title: "T", body: "B", badge: 3 })
    assert.equal((byToken("c0de01").body.aps as { badge?: number }).badge, 3)
    assert.equal(byToken("c0de01").headers["apns-collapse-id"], undefined)
  } finally {
    notifier.close()
    await production.close()
    await development.close()
  }
})

void test("APNs keeps one connection and connects again after an error", async () => {
  const { dir, file } = await keyDir()
  const { config } = readApnsConfig(dir)
  assert.equal(config, undefined)
  const installed = installApnsKey(dir, { keyFile: file, keyId: KEY_ID })
  const received: Received[] = []
  const apns = await fakeApns("production", received)
  const sender = new ApnsSender({ origins: { production: apns.origin } })
  const device = { token: TOKEN("c0de01"), environment: "production" as const }
  const alert = { title: "T", body: "B" }
  try {
    assert.equal((await sender.send(installed, device, alert)).ok, true)
    assert.equal((await sender.send(installed, device, alert)).ok, true)
    assert.equal(apns.sessions(), 1)
    apns.drop()
    await new Promise((done) => setTimeout(done, 20))
    assert.equal((await sender.send(installed, device, alert)).ok, true)
    assert.equal(received.length, 3)
  } finally {
    sender.close()
    await apns.close()
  }
})

void test("a device replaces its old token and its old entry by label", async () => {
  const dir = await tempDir("smith-apns-")
  const notifier = new Notifier(dir, () => "", {})
  assert.throws(
    () => notifier.registerApns({ token: "xyz", environment: "production" }),
    /hex/
  )
  assert.throws(
    () =>
      notifier.registerApns({
        token: TOKEN("aaaaaa"),
        environment: "staging" as never,
      }),
    /environment/
  )
  const first = notifier.registerApns({
    token: TOKEN("aaaaaa"),
    environment: "development",
    label: "Phone",
    bundleId: "b",
  })
  // The same token again: one entry, the same ID.
  const again = notifier.registerApns({
    token: TOKEN("AAAAAA"),
    environment: "production",
    label: "Phone",
    bundleId: "b",
  })
  assert.equal(again.id, first.id)
  assert.equal(notifier.apnsDevices.length, 1)
  assert.equal(notifier.apnsDevices[0]!.environment, "production")
  // A new token with the same label and bundle replaces it.
  notifier.registerApns({
    token: TOKEN("bbbbbb"),
    environment: "production",
    label: "Phone",
    bundleId: "b",
  })
  // Another app on the same phone is another device.
  notifier.registerApns({
    token: TOKEN("cccccc"),
    environment: "production",
    label: "Phone",
    bundleId: "other",
  })
  assert.deepEqual(
    notifier.apnsDevices.map((device) => device.tokenSuffix),
    ["bbbbbb", "cccccc"]
  )
  // The devices are stored in push.json.
  assert.equal(new Notifier(dir, () => "").apnsDevices.length, 2)
  assert.equal(notifier.unregisterApns({ token: TOKEN("bbbbbb") }), true)
  assert.equal(notifier.unregisterApns({ token: TOKEN("bbbbbb") }), false)
  assert.equal(
    notifier.unregisterApns({ id: notifier.apnsDevices[0]!.id }),
    true
  )
  assert.equal(notifier.apnsDevices.length, 0)
})

void test("without a key, APNs reports why and keeps the devices", async () => {
  const dir = await tempDir("smith-apns-")
  const notifier = new Notifier(dir, () => "", {})
  notifier.registerApns({ token: TOKEN("aaaaaa"), environment: "production" })
  const result = await notifier.sendDetailed({ title: "T", body: "B" })
  assert.equal(result.apns.failed, 1)
  assert.match(result.apns.errors[0]!, /no APNs key/)
  assert.equal(notifier.apnsDevices.length, 1)
  assert.equal(notifier.apnsStatus.configured, false)
  // A config without its key file is not configured either.
  writeFileSync(join(dir, "apns.json"), JSON.stringify({ keyId: KEY_ID }))
  assert.deepEqual(readApnsConfig(dir).status, {
    configured: false,
    keyId: KEY_ID,
    teamId: APNS_DEFAULT_TEAM_ID,
    bundleId: APNS_DEFAULT_BUNDLE_ID,
    error: "The APNs key file is missing",
  })
})

/** Run `smith-server …` and wait for its exit. */
function cli(args: string[], env: NodeJS.ProcessEnv) {
  return new Promise<{ code: number; stdout: string; stderr: string }>(
    (done) => {
      const child = spawn(
        process.execPath,
        ["dist/smith-server.mjs", ...args],
        {
          env,
          stdio: ["ignore", "pipe", "pipe"],
        }
      )
      let stdout = ""
      let stderr = ""
      child.stdout.on("data", (chunk) => (stdout += chunk.toString()))
      child.stderr.on("data", (chunk) => (stderr += chunk.toString()))
      child.on("exit", (code) => done({ code: code ?? 1, stdout, stderr }))
    }
  )
}

void test("smith push apns stores the key, and the API never shows it", async () => {
  const home = await tempDir("smith-apns-home-")
  const data = join(home, "data")
  await mkdir(join(home, "agent"), { recursive: true })
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    HOME: home,
    PI_CODING_AGENT_DIR: join(home, "agent"),
  }
  delete env.SMITH_HOME
  delete env.SMITH_SUPERVISED
  delete env.SMITH_DATA_DIR
  const key = makeKey()
  const source = join(home, "MyKey.p8")
  writeFileSync(source, key.pem)

  const missing = await cli(
    ["push", "apns", "--key", source, "--data-dir", data],
    env
  )
  assert.equal(missing.code, 1)
  assert.match(missing.stderr, /--key-id/)
  const stored = await cli(
    ["push", "apns", "--key-id", KEY_ID, "--key", source, "--data-dir", data],
    env
  )
  assert.equal(stored.code, 0, stored.stderr)
  const keyPath = join(data, "apns", `AuthKey_${KEY_ID}.p8`)
  assert.equal(readFileSync(keyPath, "utf8"), key.pem)
  assert.equal(statSync(keyPath).mode & 0o777, 0o600)
  assert.deepEqual(JSON.parse(readFileSync(join(data, "apns.json"), "utf8")), {
    keyId: KEY_ID,
    teamId: APNS_DEFAULT_TEAM_ID,
    keyPath,
    bundleId: APNS_DEFAULT_BUNDLE_ID,
  })
  const shown = await cli(["push", "apns", "--data-dir", data], env)
  assert.match(shown.stdout, new RegExp(`key ${KEY_ID}`))

  const received: Received[] = []
  const apns = await fakeApns("fake", received)
  const child = spawn(
    process.execPath,
    [
      "dist/smith-server.mjs",
      "serve",
      "--port",
      "0",
      "--data-dir",
      data,
      "--web-dir",
      "none",
    ],
    {
      env: { ...env, SMITH_APNS_ORIGIN: apns.origin },
      stdio: ["ignore", "pipe", "pipe"],
    }
  )
  let log = ""
  child.stdout.on("data", (chunk) => (log += chunk.toString()))
  child.stderr.on("data", (chunk) => (log += chunk.toString()))
  const exited = new Promise<void>((done) => child.once("exit", () => done()))
  try {
    let port: number | undefined
    for (let i = 0; i < 150 && !port; i++) {
      try {
        port = (
          JSON.parse(await readFile(join(data, "server.json"), "utf8")) as {
            port: number
          }
        ).port
      } catch {
        if (child.exitCode !== null) throw new Error(log)
        await new Promise((done) => setTimeout(done, 100))
      }
    }
    assert.ok(port, log)
    const url = `http://127.0.0.1:${port}`
    const call = async (path: string, body?: unknown) => {
      const response = await fetch(`${url}${path}`, {
        method: body === undefined ? "GET" : "POST",
        ...(body === undefined
          ? {}
          : {
              headers: { "content-type": "application/json" },
              body: JSON.stringify(body),
            }),
      })
      return {
        status: response.status,
        text: await response.text(),
      }
    }

    const manifest = JSON.parse((await call("/api/client/manifest")).text) as {
      capabilities?: { features?: string[] }
    }
    assert.ok(manifest.capabilities?.features?.includes("apns-push"))

    const bad = await call("/api/push/apns/register", {
      token: "nope",
      environment: "production",
    })
    assert.equal(bad.status, 400)
    const registered = await call("/api/push/apns/register", {
      token: TOKEN("f00d01"),
      environment: "development",
      label: "Ali's iPhone",
      bundleId: APNS_DEFAULT_BUNDLE_ID,
    })
    assert.equal(registered.status, 200, registered.text)
    const device = (
      JSON.parse(registered.text) as { device: Record<string, unknown> }
    ).device
    assert.equal(device.tokenSuffix, "f00d01")
    assert.equal(device.label, "Ali's iPhone")
    assert.ok(!registered.text.includes(TOKEN("f00d01")))

    const status = await call(`/api/push/apns/status?token=${TOKEN("f00d01")}`)
    assert.deepEqual(JSON.parse(status.text), {
      ok: true,
      configured: true,
      keyId: KEY_ID,
      teamId: APNS_DEFAULT_TEAM_ID,
      bundleId: APNS_DEFAULT_BUNDLE_ID,
      devices: 1,
      registered: true,
    })
    const pemBody = key.pem.split("\n")[1]!
    for (const text of [status.text, registered.text]) {
      assert.ok(!text.includes(pemBody))
      assert.ok(!text.includes("AuthKey"))
    }

    const devices = await call("/api/push/devices")
    const listed = JSON.parse(devices.text) as {
      devices: unknown[]
      apnsDevices: Array<Record<string, unknown>>
    }
    assert.deepEqual(listed.devices, [])
    assert.equal(listed.apnsDevices.length, 1)
    assert.deepEqual(Object.keys(listed.apnsDevices[0]!).sort(), [
      "addedAt",
      "bundleId",
      "environment",
      "id",
      "label",
      "tokenSuffix",
    ])
    assert.ok(!devices.text.includes(TOKEN("f00d01")))

    const tested = JSON.parse((await call("/api/push/test", {})).text) as {
      delivered: number
      apns: { sent: number; failed: number }
      webPush: { sent: number }
      ntfy: { sent: number }
    }
    assert.equal(tested.delivered, 1)
    assert.equal(tested.apns.sent, 1)
    assert.equal(tested.webPush.sent, 0)
    assert.equal(received.length, 1)
    assert.equal(received[0]!.path, `/3/device/${TOKEN("f00d01")}`)
    // The JWT is signed with the stored key.
    const jwt = String(received[0]!.headers.authorization).slice(7)
    assert.equal(decodeJwt(jwt, createPublicKey(key.pem)).header.kid, KEY_ID)

    const removed = await call("/api/push/apns/unregister", {
      token: TOKEN("f00d01"),
    })
    assert.deepEqual(JSON.parse(removed.text), {
      ok: true,
      removed: true,
      devices: 0,
    })
    assert.equal((await call("/api/push/apns/unregister", {})).status, 400)
  } finally {
    child.kill("SIGTERM")
    await exited
    await apns.close()
  }
})

void test("a device chooses its sound: a file in the app, the default, or none", async () => {
  const config = { bundleId: "net.aliabbas.smith.native" }
  const alert = { title: "t", body: "b" }
  const sound = (device: { sound?: string }) =>
    (
      JSON.parse(
        apnsRequest(
          config,
          { token: TOKEN("aaaaaa"), environment: "production", ...device },
          alert,
          0
        ).body
      ) as { aps: { sound?: string } }
    ).aps.sound
  assert.equal(sound({}), "default")
  assert.equal(sound({ sound: "smile.caf" }), "smile.caf")
  assert.equal(sound({ sound: "none" }), undefined)

  const notifier = new Notifier(await tempDir("smith-apns-"), () => "", {})
  const device = notifier.registerApns({
    token: TOKEN("bbbbbb"),
    environment: "production",
    sound: "smile.caf",
  })
  assert.equal(device.sound, "smile.caf")
  assert.throws(
    () =>
      notifier.registerApns({
        token: TOKEN("cccccc"),
        environment: "production",
        sound: "../x.caf",
      }),
    /sound/
  )
})
