import assert from "node:assert/strict"
import { test } from "node:test"

import {
  HubClient,
  type SocketLike,
  type StoredConfig,
} from "../src/hub-client.ts"
import { hubSocketUrl, normalizeHubUrl } from "../src/protocol.ts"
import {
  TabSession,
  type CdpMessage,
  type DebuggerApi,
} from "../src/tab-session.ts"

/** A stand-in for `chrome.debugger` and `chrome.tabs`. */
class FakeChrome implements DebuggerApi {
  readonly calls: string[] = []
  readonly badges = new Map<number, boolean>()
  readonly waiting = new Map<number, boolean>()
  readonly attached = new Set<number>()
  nextTab = 50
  doc = "document-1"
  tab = {
    id: 7,
    title: "Invoice",
    url: "https://example.com/bill?q=private#token",
    incognito: false,
    status: "complete",
  }
  async queryTabs() {
    return [
      this.tab,
      { ...this.tab, id: 8, incognito: true },
      { ...this.tab, id: 9, discarded: true },
      { ...this.tab, id: 10, pendingUrl: "https://other.test" },
      ...[
        "file:///private",
        "chrome://settings",
        "about:blank",
        "https://hub.example/app",
        "https://chromewebstore.google.com/",
        "chrome-extension://smith/options.html",
        "https://user:pass@example.com/",
      ].map((url, i) => ({ ...this.tab, id: 20 + i, url })),
    ]
  }
  async getTab() {
    return this.tab
  }
  async documentId() {
    return this.doc
  }

  async attach(tabId: number) {
    this.calls.push(`attach ${tabId}`)
    this.attached.add(tabId)
  }
  async detach(tabId: number) {
    this.calls.push(`detach ${tabId}`)
    this.attached.delete(tabId)
  }
  async sendCommand(
    target: { tabId: number; sessionId?: string },
    method: string,
    params?: Record<string, unknown>
  ) {
    this.calls.push(
      `${method} ${target.tabId}${target.sessionId ? ` ${target.sessionId}` : ""}${params ? ` ${JSON.stringify(params)}` : ""}`
    )
    if (method === "Target.getTargetInfo")
      return {
        targetInfo: {
          targetId: `T${target.tabId}`,
          type: "page",
          url: "https://example.com/",
        },
      }
    return { echo: method }
  }
  async createTab(options: { url?: string; openerTabId: number }) {
    this.calls.push(`create ${options.url} opener=${options.openerTabId}`)
    return { id: this.nextTab++ }
  }
  async removeTab(tabId: number) {
    this.calls.push(`remove ${tabId}`)
  }
  badge(tabId: number, shared: boolean) {
    this.badges.set(tabId, shared)
  }
  waitingBadge(tabId: number, on: boolean) {
    this.waiting.set(tabId, on)
  }
}

function session(chrome = new FakeChrome()) {
  const sent: CdpMessage[] = []
  const ended: string[] = []
  const tab = new TabSession({
    tabId: 7,
    api: chrome,
    send: (message) => sent.push(message),
    onEnd: (reason) => ended.push(reason),
    userAgent: "Mozilla/5.0 (Macintosh) Chrome/141.0.1.2 Safari/537.36",
  })
  const reply = (id: number) => sent.find((message) => message.id === id)
  return { chrome, sent, ended, tab, reply }
}

void test("the session answers the browser commands and attaches the shared tab", async () => {
  const { chrome, sent, tab, reply } = session()
  assert.equal(chrome.badges.get(7), true)
  await tab.handle({ id: 1, method: "Browser.getVersion" })
  assert.deepEqual(
    (reply(1)?.result as { product: string }).product,
    "Chrome/141.0.1.2"
  )
  await tab.handle({
    id: 2,
    method: "Target.setAutoAttach",
    params: { autoAttach: true, flatten: true },
  })
  // The attach event comes before the response.
  const attachIndex = sent.findIndex(
    (message) => message.method === "Target.attachedToTarget"
  )
  assert.ok(attachIndex >= 0 && attachIndex < sent.indexOf(reply(2)!))
  const attached = sent[attachIndex]!.params as {
    sessionId: string
    targetInfo: { targetId: string; attached: boolean }
  }
  assert.equal(attached.sessionId, "smith-tab-1")
  assert.equal(attached.targetInfo.targetId, "T7")
  assert.deepEqual(chrome.calls.slice(0, 2), [
    "attach 7",
    "Target.getTargetInfo 7",
  ])
  // A tab command goes to the tab; a command with no session too.
  await tab.handle({ id: 3, method: "Page.enable", sessionId: "smith-tab-1" })
  assert.deepEqual(reply(3), {
    id: 3,
    sessionId: "smith-tab-1",
    result: { echo: "Page.enable" },
  })
  await tab.handle({ id: 4, method: "Target.setDiscoverTargets" })
  assert.deepEqual(reply(4)?.result, {})
  // A frame of the tab: Chrome's own session ID goes with the command.
  tab.debuggerEvent({ tabId: 7 }, "Target.attachedToTarget", {
    sessionId: "FRAME",
  })
  await tab.handle({ id: 5, method: "Runtime.enable", sessionId: "FRAME" })
  assert.ok(chrome.calls.includes("Runtime.enable 7 FRAME"))
  // An unknown session is an error.
  await tab.handle({ id: 6, method: "Runtime.enable", sessionId: "OTHER" })
  assert.match((reply(6)?.error as { message: string }).message, /No tab found/)
  // Events of the tab and its frames go to Playwright with their sessions.
  tab.debuggerEvent({ tabId: 7 }, "Page.loadEventFired", { timestamp: 1 })
  tab.debuggerEvent(
    { tabId: 7, sessionId: "FRAME" },
    "Runtime.consoleAPICalled"
  )
  assert.deepEqual(sent.slice(-2), [
    {
      sessionId: "smith-tab-1",
      method: "Page.loadEventFired",
      params: { timestamp: 1 },
    },
    { sessionId: "FRAME", method: "Runtime.consoleAPICalled" },
  ])
})

void test("the session refuses other tabs, the profile's cookies, and closing the shared tab", async () => {
  const { chrome, tab, reply } = session()
  await tab.handle({ id: 1, method: "Target.setAutoAttach", params: {} })
  for (const [id, method] of [
    [2, "Target.getTargets"],
    [3, "Storage.getCookies"],
    [4, "Target.attachToTarget"],
    [5, "Browser.close"],
    [6, "Network.getAllCookies"],
  ] as const) {
    await tab.handle({ id, method })
    assert.match(
      (reply(id)?.error as { message: string }).message,
      /not allowed/,
      method
    )
  }
  await tab.handle({
    id: 7,
    method: "Target.closeTarget",
    params: { targetId: "T7" },
  })
  assert.deepEqual(reply(7)?.result, { success: false })
  await tab.handle({ id: 8, method: "Page.close", sessionId: "smith-tab-1" })
  assert.match(
    (reply(8)?.error as { message: string }).message,
    /cannot close the tab/
  )
  assert.ok(!chrome.calls.some((call) => call.startsWith("remove")))
})

void test("tabs that the shared tab opens belong to the session; other tabs do not", async () => {
  const { chrome, sent, tab, reply } = session()
  await tab.handle({ id: 1, method: "Target.setAutoAttach", params: {} })
  // The agent opens a tab: a child of the shared tab.
  await tab.handle({
    id: 2,
    method: "Target.createTarget",
    params: { url: "https://example.com/two" },
  })
  assert.ok(chrome.calls.includes("create https://example.com/two opener=7"))
  assert.deepEqual(reply(2)?.result, { targetId: "T50" })
  assert.deepEqual(tab.tabIds, [7, 50])
  // A popup of the shared tab.
  tab.tabCreated({ id: 60, openerTabId: 7 })
  // A tab of the user, not from the shared tab.
  tab.tabCreated({ id: 61, openerTabId: 3 })
  tab.tabCreated({ id: 62 })
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.deepEqual(tab.tabIds, [7, 50, 60])
  assert.ok(chrome.attached.has(60))
  assert.ok(!chrome.attached.has(61))
  // Events of a tab outside the session do not go to Playwright.
  const before = sent.length
  tab.debuggerEvent({ tabId: 61 }, "Page.loadEventFired")
  assert.equal(sent.length, before)
  // The agent may close a child tab.
  await tab.handle({
    id: 3,
    method: "Target.closeTarget",
    params: { targetId: "T50" },
  })
  assert.deepEqual(reply(3)?.result, { success: true })
  tab.tabRemoved(50)
  assert.deepEqual(sent.at(-1), {
    method: "Target.detachedFromTarget",
    params: { sessionId: "smith-tab-2", targetId: "T50" },
  })
  assert.equal(chrome.badges.get(50), false)
})

void test("the session ends when the user closes the tab or the debugging bar", async () => {
  const closed = session()
  await closed.tab.handle({ id: 1, method: "Target.setAutoAttach", params: {} })
  closed.tab.tabCreated({ id: 60, openerTabId: 7 })
  await new Promise((resolve) => setTimeout(resolve, 0))
  closed.tab.tabRemoved(7)
  assert.deepEqual(closed.ended, ["The user closed the shared tab"])
  assert.equal(closed.tab.ended, true)
  // The child tab stays open, without the debugger.
  assert.ok(closed.chrome.calls.includes("detach 60"))
  assert.equal(closed.chrome.badges.get(60), false)
  // No more replies after the end.
  const count = closed.sent.length
  await closed.tab.handle({ id: 9, method: "Page.enable" })
  assert.equal(closed.sent.length, count)

  const bar = session()
  await bar.tab.handle({ id: 1, method: "Target.setAutoAttach", params: {} })
  bar.tab.debuggerDetached(7, "canceled_by_user")
  assert.deepEqual(bar.ended, ["The user closed Chrome's debugging bar"])
  bar.tab.end("again")
  assert.equal(bar.ended.length, 1)
})

/** A socket that the test drives as the hub. */
class FakeSocket implements SocketLike {
  readyState = 0
  readonly sent: Array<Record<string, unknown>> = []
  onopen: ((event: unknown) => void) | null = null
  onmessage: ((event: { data: unknown }) => void) | null = null
  onclose: ((event: { code: number; reason: string }) => void) | null = null
  onerror: ((event: unknown) => void) | null = null
  readonly url: string
  constructor(url: string) {
    this.url = url
  }
  nextMessage?: (message: Record<string, unknown>) => void
  async remote(payload: Record<string, unknown>) {
    const response = new Promise<Record<string, unknown>>((resolve) => {
      this.nextMessage = resolve
    })
    this.hub({ type: "remote-tabs", id: "op", ...payload })
    return response
  }
  send(data: string) {
    const message = JSON.parse(data) as Record<string, unknown>
    this.sent.push(message)
    if (message.type === "remote-tabs-result" || message.type === "share") {
      this.nextMessage?.(message)
      this.nextMessage = undefined
    }
  }
  close(code = 1000, reason = "") {
    if (this.readyState === 3) return
    this.readyState = 3
    this.onclose?.({ code, reason })
  }
  open() {
    this.readyState = 1
    this.onopen?.({})
  }
  hub(message: Record<string, unknown>) {
    this.onmessage?.({ data: JSON.stringify(message) })
  }
}

function hubClient(config: StoredConfig) {
  const sockets: FakeSocket[] = []
  let stored = config
  const chrome = new FakeChrome()
  const client = new HubClient({
    api: chrome,
    store: {
      get: async () => ({ ...stored }),
      set: async (next) => {
        stored = { ...next }
      },
    },
    openSocket: (url) => {
      const socket = new FakeSocket(url)
      sockets.push(socket)
      return socket
    },
    userAgent: "Chrome/141.0.0.0",
    version: "0.1.0",
  })
  return { client, sockets, chrome, stored: () => stored }
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

void test("the client says hello with its token and relays CDP for a bound share", async () => {
  const { client, sockets, chrome } = hubClient({
    hubUrl: "https://hub.example.ts.net",
    token: "T0K",
    name: "Work Chrome",
  })
  await client.start()
  const socket = sockets[0]!
  assert.equal(socket.url, "wss://hub.example.ts.net/api/browser/extension")
  socket.open()
  assert.deepEqual(socket.sent[0], {
    type: "hello",
    token: "T0K",
    name: "Work Chrome",
    version: "0.1.0",
  })
  assert.throws(
    () => client.share({ id: 7, title: "A", url: "https://a.example/" }, null),
    /not connected/
  )
  socket.hub({ type: "welcome", extensionId: "e1", name: "Work Chrome" })
  assert.equal(client.status().state, "connected")
  const request = {
    machineId: "local",
    machineLabel: "Mac",
    conversationId: 3,
    agentId: "s3",
    title: "Billing",
    reason: "Read the invoice",
    at: 1,
  }
  socket.hub({ type: "requests", requests: [request] })
  assert.deepEqual(client.status().requests, [request])
  assert.throws(
    () =>
      client.share(
        { id: 8, title: "Settings", url: "chrome://settings" },
        null
      ),
    /does not let extensions/
  )
  const shareId = client.share(
    { id: 7, title: "Invoice", url: "https://a.example/" },
    { machineId: "local", conversationId: 3 }
  )
  assert.deepEqual(socket.sent.at(-1), {
    type: "share",
    shareId,
    tab: { title: "Invoice", url: "https://a.example/" },
    target: { machineId: "local", conversationId: 3 },
  })
  assert.equal(chrome.waiting.get(7), true)
  assert.throws(
    () =>
      client.share(
        { id: 7, title: "Invoice", url: "https://a.example/" },
        null
      ),
    /shared already/
  )
  // A CDP command before the bind gets an error.
  socket.hub({
    type: "cdp",
    shareId,
    message: { id: 1, method: "Browser.getVersion" },
  })
  assert.deepEqual(socket.sent.at(-1), {
    type: "cdp",
    shareId,
    message: { id: 1, error: { message: "The tab is not shared" } },
  })
  socket.hub({
    type: "bound",
    shareId,
    agent: { ...request },
  })
  assert.equal(chrome.waiting.get(7), false)
  assert.equal(chrome.badges.get(7), true)
  assert.equal(client.status().shares[0]?.agent?.title, "Billing")
  socket.hub({
    type: "cdp",
    shareId,
    message: { id: 2, method: "Target.setAutoAttach", params: {} },
  })
  await tick()
  assert.ok(
    socket.sent.some(
      (message) =>
        message.type === "cdp" &&
        (message.message as CdpMessage).method === "Target.attachedToTarget"
    )
  )
  // Events of the shared tab go out; events of other tabs do not.
  const before = socket.sent.length
  client.debuggerEvent({ tabId: 9 }, "Page.loadEventFired")
  assert.equal(socket.sent.length, before)
  client.debuggerEvent({ tabId: 7 }, "Page.loadEventFired")
  assert.equal(socket.sent.length, before + 1)
  // A new title goes to the hub.
  client.tabUpdated(7, { title: "Invoice 2" })
  assert.deepEqual(socket.sent.at(-1), {
    type: "tab",
    shareId,
    tab: { title: "Invoice 2", url: "https://a.example/" },
  })
  // Stop sharing: the debugger detaches and the hub hears it.
  client.unshare(7)
  assert.deepEqual(socket.sent.at(-1), {
    type: "unshare",
    shareId,
    reason: "The user stopped sharing the tab",
  })
  assert.ok(chrome.calls.includes("detach 7"))
  assert.equal(chrome.badges.get(7), false)
  assert.equal(client.status().shares.length, 0)
  client.stop()
})

void test("Smith can end a share; the hub's refusal unpairs; a lost connection retries", async () => {
  const { client, sockets, stored } = hubClient({
    hubUrl: "http://localhost:4000",
    token: "OLD",
  })
  await client.start()
  const socket = sockets[0]!
  assert.equal(socket.url, "ws://localhost:4000/api/browser/extension")
  socket.open()
  socket.hub({ type: "welcome", extensionId: "e1", name: "Chrome" })
  const shareId = client.share(
    { id: 7, title: "A", url: "https://a.example/" },
    null
  )
  socket.hub({
    type: "bound",
    shareId,
    agent: {
      machineId: "m1",
      machineLabel: "Box",
      conversationId: 4,
      agentId: "s4",
      title: "Agent",
    },
  })
  const count = socket.sent.length
  socket.hub({
    type: "ended",
    shareId,
    reason: "The user clicked Stop in Smith",
  })
  // The hub ended it: no unshare goes back.
  assert.equal(socket.sent.length, count)
  assert.equal(client.status().notice, "The user clicked Stop in Smith")

  // A share that waits ends when the connection goes.
  client.share({ id: 8, title: "B", url: "https://b.example/" }, null)
  socket.close(1006, "")
  assert.equal(client.status().state, "offline")
  assert.equal(client.status().shares.length, 0)
  client.stop()

  // 4401: the hub does not know the token any more.
  const second = hubClient({ hubUrl: "http://localhost:4000", token: "OLD" })
  await second.client.start()
  second.sockets[0]!.open()
  second.sockets[0]!.hub({ type: "refused", reason: "Pair it again." })
  second.sockets[0]!.close(4401, "Pair it again.")
  await tick()
  assert.equal(second.client.status().state, "unpaired")
  assert.equal(second.stored().token, undefined)
  second.client.stop()
  void stored
})

void test("pairing sends the code and keeps the token", async () => {
  const { client, sockets, stored } = hubClient({})
  await client.start()
  assert.equal(client.status().state, "unconfigured")
  const pairing = client.pair(
    "https://hub.example.ts.net",
    " abcd2345 ",
    "Laptop"
  )
  const socket = sockets[0]!
  socket.open()
  assert.deepEqual(socket.sent[0], {
    type: "pair",
    code: "ABCD2345",
    name: "Laptop",
    version: "0.1.0",
  })
  socket.hub({ type: "paired", extensionId: "e9", token: "NEW" })
  await pairing
  socket.hub({ type: "welcome", extensionId: "e9", name: "Laptop" })
  assert.equal(client.status().state, "connected")
  assert.deepEqual(stored(), {
    hubUrl: "https://hub.example.ts.net",
    name: "Laptop",
    token: "NEW",
    extensionId: "e9",
  })
  // A wrong code keeps the old pairing.
  const wrong = client.pair("https://hub.example.ts.net", "XXXX", "Laptop")
  sockets[1]!.open()
  sockets[1]!.hub({
    type: "refused",
    reason: "The pairing code is not correct.",
  })
  await assert.rejects(wrong, /not correct/)
  sockets[1]!.close(4401, "")
  await tick()
  assert.equal(stored().token, "NEW")
  client.stop()
})

const target = { machineId: "local", conversationId: 1, at: 10 }
const token = "a".repeat(64)
const list = { action: "list", target, token }
async function remoteHub(hubUrl = "https://hub.example") {
  const fixture = hubClient({ hubUrl, token: "HUB" })
  await fixture.client.start()
  const socket = fixture.sockets[0]!
  socket.open()
  socket.hub({ type: "welcome", extensionId: "e1", name: "Work" })
  socket.hub({ type: "requests", requests: [target] })
  return { ...fixture, socket }
}

void test("remote is opt-in, secure, and pairing is limited, one use and revocable", async (t) => {
  const insecure = await remoteHub("http://127.example")
  t.after(() => insecure.client.stop())
  await assert.rejects(insecure.client.setRemoteEnabled(true), /HTTPS/)
  const { client, socket, stored, sockets } = await remoteHub()
  t.after(() => client.stop())
  assert.deepEqual(socket.sent.at(-1), {
    type: "remote-tabs-status",
    enabled: false,
  })
  assert.throws(() => client.generateCode())
  assert.ok((await socket.remote(list)).error)
  await client.setRemoteEnabled(true)
  assert.deepEqual(socket.sent.at(-1), {
    type: "remote-tabs-status",
    enabled: true,
  })
  assert.ok((await socket.remote(list)).error)
  const pair = (code: string) => socket.remote({ action: "pair", token, code })
  const expired = client.generateCode()
  const later = Date.now() + 121_000
  const clock = t.mock.method(Date, "now", () => later)
  assert.ok((await pair(expired)).error)
  clock.mock.restore()
  const locked = client.generateCode()
  for (let i = 0; i < 5; i++) assert.ok((await pair("bad")).error)
  assert.ok((await pair(locked)).error)
  const code = client.generateCode()
  assert.match(code, /^\d{8}$/)
  assert.deepEqual(await pair(code), { type: "remote-tabs-result", id: "op" })
  assert.ok((await pair(code)).error)
  assert.equal(stored().remoteDevices?.length, 1)
  assert.ok(
    !JSON.stringify([client.status(), stored(), socket.sent]).includes(token)
  )
  assert.ok(
    !JSON.stringify([client.status(), stored(), socket.sent]).includes(
      JSON.stringify(code)
    )
  )
  await client.setRemoteEnabled(false)
  await client.setRemoteEnabled(true)
  assert.ok((await socket.remote(list)).error)
  await pair(client.generateCode())
  const pairing = client.pair("https://hub.example", "abcd", "Work")
  sockets[1]!.open()
  sockets[1]!.hub({ type: "paired", extensionId: "e2", token: "OTHER" })
  await pairing
  assert.equal(stored().remoteDevices, undefined)
  assert.equal(client.status().remoteEnabled, false)
})

async function listed() {
  const fixture = await remoteHub()
  const { client, socket, chrome } = fixture
  await client.setRemoteEnabled(true)
  await socket.remote({ action: "pair", token, code: client.generateCode() })
  chrome.tab.title = "Invoice?private#secret"
  const response = await socket.remote(list)
  const tabId = (response.tabs as { id: string }[])[0]!.id
  assert.deepEqual(response, {
    type: "remote-tabs-result",
    id: "op",
    tabs: [{ id: tabId, title: "Invoice", origin: "https://example.com" }],
  })
  assert.notEqual(tabId, "7")
  return { ...fixture, share: { action: "share", tabId, token, target } }
}

void test("handles bind to the device, exact request and document before and after attach", async (t) => {
  const { client, socket, chrome, share } = await listed()
  t.after(() => client.stop())
  const other = "c".repeat(64)
  await socket.remote({
    action: "pair",
    token: other,
    code: client.generateCode(),
  })
  assert.ok((await socket.remote({ ...share, token: other })).error)
  socket.hub({ type: "requests", requests: [{ ...target, at: 11 }] })
  assert.ok((await socket.remote(share)).error)
  assert.ok(
    (await socket.remote({ ...share, target: { ...target, at: 11 } })).error
  )
  socket.hub({ type: "requests", requests: [target] })
  const renewed = await socket.remote(list)
  share.tabId = (renewed.tabs as { id: string }[])[0]!.id
  chrome.doc = "same-url-reload"
  assert.ok((await socket.remote(share)).error)
  assert.deepEqual(chrome.calls, [])
  const fresh = await socket.remote(list)
  const tabId = (fresh.tabs as { id: string }[])[0]!.id
  const attach = chrome.attach.bind(chrome)
  chrome.attach = async (id) => {
    await attach(id)
    chrome.tab.url = "https://example.com/new"
  }
  assert.ok((await socket.remote({ ...share, tabId })).error)
  assert.deepEqual(chrome.calls, ["attach 7", "detach 7"])
  assert.equal(client.status().shares.length, 0)
})

void test("remote binds exactly once and disable ends only remote shares", async (t) => {
  const { client, socket, chrome, share } = await listed()
  t.after(() => client.stop())
  const result = await socket.remote(share)
  const shareId = result.shareId
  assert.deepEqual(result, {
    type: "share",
    shareId,
    tab: { title: "Invoice", url: "https://example.com" },
    target,
    remoteId: "op",
  })
  assert.ok((await socket.remote(share)).error)
  socket.hub({ type: "bound", shareId, agent: target })
  socket.hub({
    type: "cdp",
    shareId,
    message: { id: 3, method: "Target.setAutoAttach" },
  })
  await tick()
  assert.deepEqual(chrome.calls, ["attach 7", "Target.getTargetInfo 7"])
  client.share({ id: 99, title: "Other", url: "https://example.org/" }, null)
  await client.setRemoteEnabled(false)
  assert.equal(chrome.attached.size, 0)
  assert.deepEqual(
    client.status().shares.map((s) => s.tabId),
    [99]
  )
})

void test("an expired listing cannot attach and disable cancels a pending attach", async (t) => {
  const { client, socket, chrome, share } = await listed()
  t.after(() => client.stop())
  const later = Date.now() + 61_000
  t.mock.method(Date, "now", () => later)
  assert.ok((await socket.remote(share)).error)
  assert.deepEqual(chrome.calls, [])
  const fresh = await socket.remote(list)
  const tabId = (fresh.tabs as { id: string }[])[0]!.id
  const attach = chrome.attach.bind(chrome)
  chrome.attach = async (id) => {
    await attach(id)
    await client.setRemoteEnabled(false)
  }
  assert.ok((await socket.remote({ ...share, tabId })).error)
  assert.deepEqual(chrome.calls, ["attach 7", "detach 7"])
  assert.equal(client.status().shares.length, 0)
})

void test("navigation invalidates a listing or an unbound remote share", async (t) => {
  const { client, socket, chrome, share } = await listed()
  t.after(() => client.stop())
  client.tabNavigating(7)
  assert.ok((await socket.remote(share)).error)
  const fresh = await socket.remote(list)
  const tabId = (fresh.tabs as { id: string }[])[0]!.id
  const { shareId } = await socket.remote({ ...share, tabId })
  client.tabNavigating(7)
  socket.hub({ type: "bound", shareId, agent: target })
  assert.equal(chrome.attached.size, 0)
  assert.equal(client.status().shares.length, 0)
})

void test("hub URLs get a scheme and a socket path", () => {
  assert.equal(
    normalizeHubUrl("macbook.tail9.ts.net"),
    "https://macbook.tail9.ts.net"
  )
  assert.equal(normalizeHubUrl("localhost:3141/"), "http://localhost:3141")
  assert.equal(
    normalizeHubUrl(" https://x.ts.net/settings "),
    "https://x.ts.net"
  )
  assert.throws(() => normalizeHubUrl(""), /Enter the URL/)
  assert.throws(() => normalizeHubUrl("ftp://x"), /must start/)
  assert.equal(
    hubSocketUrl("https://x.ts.net"),
    "wss://x.ts.net/api/browser/extension"
  )
})
