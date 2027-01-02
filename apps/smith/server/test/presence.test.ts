import assert from "node:assert/strict"
import { generateKeyPairSync } from "node:crypto"
import { spawn } from "node:child_process"
import { writeFileSync } from "node:fs"
import { mkdir, readFile } from "node:fs/promises"
import { createServer as createHttpServer } from "node:http"
import {
  createServer,
  type Http2Server,
  type ServerHttp2Stream,
} from "node:http2"
import type { AddressInfo } from "node:net"
import { join } from "node:path"
import { test } from "node:test"

import { ApnsSender, installApnsKey } from "../src/services/apns.ts"
import { eventNotifications } from "../src/services/notify-events.ts"
import { Notifier } from "../src/services/notify.ts"
import { Presence, PRESENCE_TTL_MS } from "../src/services/presence.ts"
import type { RemoteEvent } from "../src/machines/manager.ts"
import { tempDir } from "./support.ts"

const MAC_CHROME =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36"
const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1"
const IPAD = MAC_CHROME.replace("Chrome/140.0 ", "Version/18.0 ")

void test("a client counts as active until its last report is too old", () => {
  let now = 1_000_000
  const presence = new Presence({ now: () => now })
  assert.deepEqual(presence.status(), { active: 0, lastActiveAt: 0 })
  presence.report("a", true)
  presence.report("b", true)
  assert.deepEqual(presence.status(), { active: 2, lastActiveAt: now })
  now += 30_000
  presence.report("a", true)
  const heartbeat = now
  now += PRESENCE_TTL_MS - 30_000
  assert.equal(presence.status().active, 2)
  now += 1
  assert.deepEqual(presence.status(), { active: 1, lastActiveAt: heartbeat })
  assert.equal(presence.isActive(), true)
  now += 1_000
  presence.report("a", false)
  assert.deepEqual(presence.status(), { active: 0, lastActiveAt: now })
  assert.equal(presence.isActive(), false)
  now += 1_000
  presence.report("x", false)
  assert.equal(presence.status().lastActiveAt, now - 1_000)
})

void test("quiet period follows the last input, not focus, heartbeats or page lifetime", () => {
  let now = 1_000_000
  const p = new Presence({ now: () => now })
  p.report("desk", true, 0)
  now += 120_000
  assert.equal(p.isActive(), true)
  p.report("desk", true, 30_000)
  const last = now - 30_000
  p.report("desk", true, 120_000)
  now = last + 599_999
  p.report("desk", true, 599_999)
  assert.deepEqual(p.status(), { active: 1, lastActiveAt: last })
  now++
  assert.deepEqual(p.status(), { active: 0, lastActiveAt: last })
  p.report("desk", true, 0)
  now += 600_000
  assert.equal(p.isActive(), false)
})

async function fakeApns() {
  const paths: string[] = []
  const server: Http2Server = createServer()
  server.on(
    "stream",
    (stream: ServerHttp2Stream, headers: Record<string, unknown>) => {
      stream.resume()
      stream.on("end", () => {
        paths.push(String(headers[":path"]))
        stream.respond({ ":status": 200 })
        stream.end()
      })
    }
  )
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done))
  const { port } = server.address() as AddressInfo
  return {
    origin: `http://127.0.0.1:${port}`,
    paths,
    close: () => new Promise<void>((done) => server.close(() => done())),
  }
}

async function fakeNtfy() {
  const titles: string[] = []
  const server = createHttpServer((request, response) => {
    titles.push(String(request.headers.title))
    request.resume()
    request.on("end", () => response.end("{}"))
  })
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done))
  const { port } = server.address() as AddressInfo
  return {
    url: `http://127.0.0.1:${port}/topic`,
    titles,
    close: () => {
      server.closeAllConnections()
      return new Promise<void>((done) => server.close(() => done()))
    },
  }
}

const subscription = (name: string) => ({
  endpoint: `https://push.example/${name}`,
  keys: { p256dh: "key", auth: "auth" },
})

async function setup() {
  const dir = await tempDir("smith-presence-")
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" })
  const keyFile = join(dir, "AuthKey_ABC123DEFG.p8")
  writeFileSync(
    keyFile,
    privateKey.export({ type: "pkcs8", format: "pem" }) as string
  )
  installApnsKey(dir, { keyFile, keyId: "ABC123DEFG" })
  const apns = await fakeApns()
  const ntfy = await fakeNtfy()
  let now = 1_000_000
  const presence = new Presence({ now: () => now })
  const settings = {
    notifyTurnDone: true,
    notifyNeedsInput: true,
    publicUrl: "",
    silencePhoneAtComputer: true,
  }
  const pushed: string[] = []
  const notifier = new Notifier(dir, () => ntfy.url, {
    sendPush: async (target) => {
      pushed.push(target.endpoint.split("/").pop()!)
      return { statusCode: 201, body: "", headers: {} }
    },
    apns: new ApnsSender({
      origins: { production: apns.origin, development: apns.origin },
    }),
    silencePush: () => settings.silencePhoneAtComputer && presence.isActive(),
  })
  notifier.subscribe(subscription("mac"), {
    label: "Chrome on macOS",
    userAgent: MAC_CHROME,
  })
  notifier.subscribe(subscription("iphone"), {
    label: "Safari on iOS",
    userAgent: IPHONE,
  })
  notifier.subscribe(subscription("ipad"), {
    label: "Safari on macOS",
    userAgent: IPAD,
  })
  notifier.registerApns({
    token: "a".repeat(64),
    environment: "production",
    label: "Phone",
  })
  const sent = () => {
    const result = {
      webPush: [...pushed].sort(),
      apns: apns.paths.length,
      ntfy: ntfy.titles.length,
    }
    pushed.length = 0
    apns.paths.length = 0
    ntfy.titles.length = 0
    return result
  }
  return {
    notifier,
    presence,
    settings,
    sent,
    tick: (ms: number) => (now += ms),
    async close() {
      notifier.close()
      await apns.close()
      await ntfy.close()
    },
  }
}

const EVERYTHING = { webPush: ["ipad", "iphone", "mac"], apns: 1, ntfy: 1 }
const NOTHING = { webPush: [], apns: 0, ntfy: 0 }

void test("while a computer is active, a send skips every push channel", async () => {
  const t = await setup()
  try {
    const notice = { title: "Smith: turn finished", body: "Fix the build" }
    await t.notifier.send(notice)
    assert.deepEqual(t.sent(), EVERYTHING)

    t.presence.report("desk", true)
    const result = await t.notifier.sendDetailed(notice)
    assert.equal(result.delivered, 0)
    assert.deepEqual(t.sent(), NOTHING)

    await t.notifier.send(notice, { push: true })
    assert.deepEqual(t.sent(), EVERYTHING)

    t.tick(PRESENCE_TTL_MS + 1)
    await t.notifier.send(notice)
    assert.deepEqual(t.sent(), EVERYTHING)

    t.presence.report("desk", true)
    t.settings.silencePhoneAtComputer = false
    await t.notifier.send(notice)
    assert.deepEqual(t.sent(), EVERYTHING)
  } finally {
    await t.close()
  }
})

void test("agent events of the hub and of remote machines follow the same rule", async () => {
  const t = await setup()
  const sends: Array<Promise<unknown>> = []
  const texts: string[] = []
  const notices = eventNotifications({
    notifier: {
      send: (notification, options) => {
        texts.push(`${notification.title} | ${notification.body}`)
        const sent = t.notifier.send(notification, options)
        sends.push(sent)
        return sent
      },
    },
    settings: () => t.settings,
    agent: (id) =>
      id === "s1"
        ? { title: "Fix the build" }
        : { title: "Run the tests", parent: "s1" },
    localMachineId: "local",
  })
  const flush = async () => {
    await Promise.all(sends.splice(0))
    return t.sent()
  }
  const remote = (payload: RemoteEvent["payload"]): RemoteEvent => ({
    machine: { id: "m_box1", label: "box" } as RemoteEvent["machine"],
    payload,
  })
  try {
    const done = { type: "agent_done", reason: "agent", agentId: "s1" }
    const ask = { type: "agent_status", needsInput: true, agentId: "s1" }

    notices.fromEvent(done)
    assert.deepEqual(await flush(), EVERYTHING)
    notices.fromRemote(remote(ask))
    assert.deepEqual(await flush(), { ...EVERYTHING, ntfy: 0 })

    notices.fromEvent({ ...done, agentId: "s2", parent: "s1" })
    notices.fromEvent({ ...ask, agentId: "s2" })
    notices.fromRemote(remote({ ...done, agentId: "s2", parent: "s1" }))
    notices.fromRemote({
      ...remote({ ...ask, agentId: "s2" }),
      machine: {
        id: "m_box1",
        label: "box",
        summary: { agents: [{ id: "s2", parent: "s1" }] },
      } as unknown as RemoteEvent["machine"],
    })
    assert.deepEqual(await flush(), NOTHING)

    t.presence.report("desk", true)
    notices.fromEvent(done)
    notices.fromEvent(ask)
    notices.fromRemote(remote(done))
    notices.fromRemote(remote({ ...ask, reason: "job", jobName: "build" }))
    assert.deepEqual(await flush(), NOTHING)

    t.settings.silencePhoneAtComputer = false
    notices.fromRemote(remote(done))
    assert.deepEqual(await flush(), { ...EVERYTHING, ntfy: 0 })

    texts.length = 0
    const title = "Fix the build"
    const job = { reason: "job", jobName: "deploy", prompt: "Password:" }
    notices.fromEvent({ ...done, title, text: "It works." })
    notices.fromEvent({ ...done, title, outcome: "error" })
    notices.fromEvent({ ...ask, question: "May I push?" })
    notices.fromEvent({ ...ask, ...job })
    notices.fromRemote(remote({ ...done, title, text: "It works." }))
    notices.fromRemote(remote({ ...ask, title, question: "May I push?" }))
    notices.fromRemote(remote({ ...done, title }))
    await flush()
    assert.deepEqual(texts, [
      "Fix the build | It works.",
      "Fix the build | Stopped with an error",
      "Fix the build | May I push?",
      "Fix the build | deploy: Password:",
      "Fix the build | It works.",
      "Fix the build | May I push?",
      "Fix the build | Done",
    ])
  } finally {
    await t.close()
  }
})

void test("the presence routes keep client IDs on the hub, and the setting is stored", async () => {
  const data = await tempDir("smith-presence-server-")
  const agentDir = join(data, "agent")
  await mkdir(agentDir, { recursive: true })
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
      env: { ...process.env, PI_CODING_AGENT_DIR: agentDir, SMITH_URL: "" },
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
      return { status: response.status, body: await response.text() }
    }

    assert.deepEqual(JSON.parse((await call("/api/presence")).body), {
      ok: true,
      active: 0,
      lastActiveAt: 0,
      pushes: { done: true, question: true },
    })
    assert.equal((await call("/api/presence", { active: true })).status, 400)
    assert.equal(
      (
        await call("/api/presence", {
          clientId: "c1",
          active: true,
          inputAgeMs: -1,
        })
      ).status,
      400
    )
    assert.equal(
      (await call("/api/presence", { clientId: "c1", active: "yes" })).status,
      400
    )
    const before = Date.now()
    assert.equal(
      (await call("/api/presence", { clientId: "secret-1", active: true }))
        .status,
      200
    )
    const status = await call("/api/presence")
    assert.deepEqual(
      (JSON.parse(status.body) as { pushes: unknown }).pushes,
      { done: false, question: false },
      "the hub sends no push while someone is at a computer"
    )
    assert.ok(!status.body.includes("secret-1"))
    const parsed = JSON.parse(status.body) as {
      active: number
      lastActiveAt: number
    }
    assert.equal(parsed.active, 1)
    assert.ok(parsed.lastActiveAt >= before)
    await call("/api/presence", { clientId: "secret-1", active: false })
    assert.equal(
      (JSON.parse((await call("/api/presence")).body) as { active: number })
        .active,
      0
    )

    const settings = async (change?: Record<string, unknown>) =>
      JSON.parse((await call("/api/settings/agent", change)).body) as {
        silencePhoneAtComputer: boolean
      }
    assert.equal((await settings()).silencePhoneAtComputer, true)
    assert.equal(
      (await settings({ silencePhoneAtComputer: false }))
        .silencePhoneAtComputer,
      false
    )
    assert.equal(
      (
        JSON.parse(await readFile(join(data, "settings.json"), "utf8")) as {
          silencePhoneAtComputer: boolean
        }
      ).silencePhoneAtComputer,
      false
    )
  } finally {
    child.kill("SIGTERM")
    await exited
  }
})
