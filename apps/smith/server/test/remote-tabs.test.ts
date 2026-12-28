import assert from "node:assert/strict"
import { on, once } from "node:events"
import { createServer, type Server } from "node:http"
import { connect, type AddressInfo } from "node:net"
import { test, type TestContext } from "node:test"
import { WebSocket } from "ws"

import { Router, sendError } from "../src/http.ts"
import { Security } from "../src/security.ts"
import {
  BrowserExtensionHub,
  EXTENSION_PATH,
} from "../src/services/browser-extension.ts"
import {
  remoteTabsHandler,
  RemoteTabs,
  secureTransport,
  type Target,
} from "../src/services/remote-tabs.ts"
import { UserTabs } from "../src/services/user-tab.ts"
import { tempDir } from "./support.ts"

const token = "f".repeat(64)
const agent = {
  agentId: "s7",
  conversationId: 7,
  title: "Review",
  reason: "Check the receipt",
}
const tab = { title: "Receipt", url: "https://example.org/receipt" }
const listed = { id: "opaque", title: tab.title, origin: "https://example.org" }
const list = { action: "list", machineId: "local", agentId: agent.agentId }
const pair = { action: "pair", code: "01234567" }
const share = (at: number) => ({
  ...list,
  action: "share",
  at,
  tabId: listed.id,
})

async function listen(t: TestContext, server: Server) {
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  return (server.address() as AddressInfo).port
}

async function setup(
  t: TestContext,
  machines?: ConstructorParameters<typeof BrowserExtensionHub>[0]["machines"]
) {
  const local = new UserTabs()
  const hub = new BrowserExtensionHub({
    dataDir: await tempDir(),
    local,
    localLabel: () => "Local",
    ...(machines ? { machines } : {}),
  })
  const security = new Security("127.0.0.1")
  const path = "/api/browser/extensions/remote"
  const router = new Router().post(path, remoteTabsHandler(hub))
  const server = createServer((req, res) => {
    try {
      security.check(req)
      void router.handle(req, res)
    } catch (error) {
      sendError(res, error)
    }
  })
  server.on("upgrade", (req, socket, head) => {
    security.checkExtension(req)
    hub.upgrade(req, socket, head)
  })
  const port = await listen(t, server)
  const socket = new WebSocket(`ws://127.0.0.1:${port}${EXTENSION_PATH}`)
  t.after(async () => {
    socket.terminate()
    hub.close()
    await local.close()
  })
  const messages = on(socket, "message", { signal: AbortSignal.timeout(5000) })
  const send = (message: object) => socket.send(JSON.stringify(message))
  const next = async (type = "remote-tabs") => {
    for (;;) {
      const message = JSON.parse(String((await messages.next()).value![0])) as {
        type: string
        id: string
        extensionId: string
        target: Target
        token: string
        code: string
      }
      if (message.type === "requests" && type !== "requests") continue
      assert.equal(message.type, type)
      return message
    }
  }
  await once(socket, "open")
  send({ type: "pair", name: "Mock", code: hub.pairings.createCode().code })
  const { extensionId } = await next("paired")
  await next("welcome")
  await next("requests")
  const post = (body: object, headers: Record<string, string> = {}) =>
    fetch(`http://127.0.0.1:${port}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify({ extensionId, token, ...body }),
    })
  const enable = async () => {
    send({ type: "remote-tabs-status", enabled: true })
    send({ type: "ping" })
    await next("pong")
  }
  const reply = (
    { id, target }: { id: string; target: Target },
    shareId = "one"
  ) => send({ type: "share", remoteId: id, shareId, target, tab })
  return { hub, local, send, next, post, enable, reply, socket }
}

void test("only local proxies can assert Tailscale HTTPS", () => {
  const secure = (remoteAddress: string, proto: string) =>
    secureTransport({
      headers: { host: "smith.example.ts.net", "x-forwarded-proto": proto },
      socket: { remoteAddress },
    } as never)
  assert.equal(secure("127.0.0.1", "https"), true)
  assert.equal(secure("127.0.0.1", "http"), false)
  assert.equal(secure("192.0.2.1", "https"), false)
})

void test("remote API requires opt-in, same origin, valid JSON and device credentials", async (t) => {
  const { hub, post, enable, next, send } = await setup(t)
  assert.equal((await post(pair)).status, 409)
  await enable()
  assert.equal(hub.status().extensions[0]?.remoteTabs, true)
  assert.equal(
    (await post(pair, { origin: "https://evil.example" })).status,
    403
  )
  assert.equal((await post(pair, { "content-type": "text/plain" })).status, 400)
  for (const invalid of [
    { ...pair, token: "x" },
    { ...pair, code: 12345678 },
    { ...list, agentId: "smith:s7" },
    { ...list, machineId: "other" },
    { ...share(1), at: "1" },
  ])
    assert.equal((await post(invalid)).status, 400)
  assert.equal((await post(list)).status, 409)
  const first = post(pair)
  const a = await next()
  assert.equal(a.code, pair.code)
  assert.equal(a.token, token)
  const second = post({ ...pair, code: "11111111" })
  const b = await next()
  send({ type: "remote-tabs-result", id: b.id })
  assert.deepEqual(await (await second).json(), { ok: true })
  send({ type: "remote-tabs-result", id: a.id, error: `${token} ${pair.code}` })
  const denied = await first
  assert.equal(denied.status, 403)
  assert.doesNotMatch(
    (await denied.text()) + JSON.stringify(hub.status()),
    new RegExp(`${token}|${pair.code}`)
  )
})

void test("local share requires the listed request and exact reply, no fallback", async (t) => {
  const { hub, local, enable, next, post, send, reply } = await setup(t)
  await enable()
  let count = 0
  const ask = () =>
    local.ask(agent, () => {
      count++
    })
  ask()
  const at = local.requests()[0]!.at
  const listing = post(list)
  const command = await next()
  assert.deepEqual(command.target, {
    machineId: "local",
    conversationId: 7,
    at,
  })
  send({
    type: "remote-tabs-result",
    id: command.id,
    tabs: [{ ...listed, url: "https://example.org/?private" }],
  })
  assert.deepEqual(await (await listing).json(), {
    ok: true,
    request: {
      machineId: "local",
      agentId: "s7",
      title: agent.title,
      reason: agent.reason,
      at,
    },
    tabs: [listed],
  })
  const invalid = post(list)
  send({
    type: "remote-tabs-result",
    id: (await next()).id,
    tabs: [{ ...listed, origin: "https://example.org/?private" }],
  })
  assert.equal((await invalid).status, 409)
  const wrong = post(share(at))
  const mismatch = await next()
  reply({ ...mismatch, target: { ...mismatch.target, at: at + 1 } })
  await next("ended")
  assert.equal((await wrong).status, 409)
  const stale = post(share(at))
  const old = await next()
  ask()
  reply(old)
  await next("ended")
  assert.equal((await stale).status, 409)
  assert.equal((await post(share(at))).status, 409)
  assert.equal(count, 0)
  const current = local.requests()[0]!.at
  const first = post(share(current))
  const a = await next()
  const second = post(share(current))
  const b = await next()
  reply(a)
  await next("bound")
  reply(b, "two")
  await next("ended")
  assert.deepEqual(await (await first).json(), { ok: true })
  assert.equal((await second).status, 409)
  assert.equal(count, 1)
  assert.deepEqual(local.attachment(7)?.tab, tab)
  assert.equal(hub.status().shares[0]?.tab.url, listed.origin)
  send({ type: "remote-tabs-status", enabled: false })
  await next("ended")
  assert.equal(local.attachment(7), undefined)
})

void test("disable, late replies and disconnect cannot share", async (t) => {
  const { local, enable, next, post, send, socket, reply } = await setup(t)
  local.ask(agent, () => assert.fail())
  await enable()
  const pending = post(share(local.requests()[0]!.at))
  const command = await next()
  send({ type: "remote-tabs-status", enabled: false })
  assert.equal((await pending).status, 409)
  await enable()
  reply(command)
  await next("ended")
  assert.ok(local.waiting(7))
  const listing = post(list)
  await next()
  socket.close()
  assert.equal((await listing).status, 409)
})

void test("toolbar share still works with remote sharing off", async (t) => {
  const { local, send, next } = await setup(t)
  send({ type: "share", shareId: "toolbar", target: null, tab })
  local.ask(agent, () => undefined)
  await next("bound")
  assert.deepEqual(local.attachment(7)?.tab, tab)
})

void test("broker expires an unanswered call", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] })
  const broker = new RemoteTabs()
  const answer = broker.send(
    { action: "pair", code: pair.code, extensionId: "test", token },
    undefined,
    { send: () => undefined } as never,
    new AbortController().signal
  )
  t.mock.timers.tick(20_000)
  await assert.rejects(answer, /in time/)
})

void test("remote machine checks at again at upgrade, even if the hub missed a replacement", async (t) => {
  const remote = new UserTabs()
  t.after(() => remote.close())
  let count = 0
  const ask = () =>
    remote.ask(agent, () => {
      count++
    })
  ask()
  const machineId = "m_ab12"
  const info = {
    id: machineId,
    label: "Remote",
    state: "online",
    features: ["user-tab"],
  }
  const server = createServer()
  server.once("upgrade", () => ask())
  server.on("upgrade", (req, socket, head) => {
    assert.ok(!req.url?.includes(token))
    assert.ok(remote.upgrade(req, socket, head))
  })
  const port = await listen(t, server)
  const { local, enable, next, post, reply, hub } = await setup(t, {
    list: () => [info] as never,
    subscribe: () => () => undefined,
    onRemoteEvent: () => () => undefined,
    get: () =>
      ({
        online: true,
        profile: info,
        info: () => info,
        request: async () => ({ requests: remote.requests() }),
        socket: () => connect(port, "127.0.0.1"),
      }) as never,
  })
  local.ask(agent, () => assert.fail())
  await enable()
  await hub.refresh()
  const attempt = async () => {
    const answer = post({ ...share(remote.requests()[0]!.at), machineId })
    const command = await next()
    assert.equal(command.target.machineId, machineId)
    reply(command)
    return answer
  }
  assert.equal((await attempt()).status, 409)
  await next("ended")
  assert.equal(count, 0)
  await hub.refresh()
  assert.equal((await attempt()).status, 200)
  await next("bound")
  assert.equal(count, 1)
  assert.deepEqual(remote.attachment(7)?.tab, tab)
  assert.ok(local.waiting(7))
})
