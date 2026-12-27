import assert from "node:assert/strict"
import { createServer, type Server } from "node:http"
import type { AddressInfo } from "node:net"
import { join } from "node:path"
import { test } from "node:test"

import type { Message } from "@earendil-works/pi-ai"
import { WebSocket as WsSocket } from "ws"

import { HubClient } from "../../../chrome-extension/src/hub-client.ts"
import { createAskExtension, QuestionsDoc } from "../src/extensions/ask.ts"
import { HostBridge, type HostServices } from "../src/extensions/host.ts"
import {
  BrowserDoc,
  createBrowserExtension,
} from "../src/plugins/builtin/browser.ts"
import { Security } from "../src/security.ts"
import { findChrome } from "../src/services/browser.ts"
import {
  BrowserExtensionHub,
  EXTENSION_PATH,
} from "../src/services/browser-extension.ts"
import { linkPair, UserTabs } from "../src/services/user-tab.ts"
import {
  ctx,
  lastToolResult,
  openHarness,
  tempDir,
  TEST_MODEL,
  type Script,
} from "./support.ts"
import { pluginServicesForTest } from "./plugin-services.ts"
import { CdpDebugger, launchChrome, memoryStore } from "./user-tab-support.ts"
import { connect as netConnect } from "node:net"
import type { RemoteEvent } from "../src/machines/manager.ts"

const PAGE = `<!doctype html>
<title>Account</title>
<h1>My account</h1>
<input id="name" placeholder="Name">
<button onclick="document.querySelector('#out').textContent = 'clicked ' + document.querySelector('#name').value">Save</button>
<p id="out">idle</p>`

function listen(server: Server) {
  return new Promise<number>((resolve) =>
    server.listen(0, "127.0.0.1", () =>
      resolve((server.address() as AddressInfo).port)
    )
  )
}

async function until<T>(
  read: () => T | undefined | Promise<T | undefined>,
  ms = 15_000
) {
  const deadline = Date.now() + ms
  for (;;) {
    const value = await read()
    if (value !== undefined && value !== false) return value
    if (Date.now() > deadline) throw new Error("Timed out")
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
}

/** A hub on a random port with the extension socket, as server.ts has it. */
async function startHub(
  dataDir: string,
  userTabs: UserTabs,
  machines?: ConstructorParameters<typeof BrowserExtensionHub>[0]["machines"]
) {
  const extensionHub = new BrowserExtensionHub({
    dataDir,
    local: userTabs,
    localLabel: () => "this computer",
    ...(machines ? { machines } : {}),
  })
  const security = new Security("127.0.0.1")
  const server = createServer((_request, response) => {
    response.writeHead(404)
    response.end()
  })
  server.on("upgrade", (request, socket, head) => {
    socket.on("error", () => socket.destroy())
    if (new URL(request.url ?? "/", "http://x").pathname !== EXTENSION_PATH) {
      socket.destroy()
      return
    }
    try {
      security.checkExtension(request)
    } catch {
      socket.destroy()
      return
    }
    extensionHub.upgrade(request, socket, head)
  })
  const port = await listen(server)
  return {
    extensionHub,
    url: `http://127.0.0.1:${port}`,
    async close() {
      extensionHub.close()
      server.closeAllConnections()
      await new Promise((resolve) => server.close(resolve))
    },
  }
}

for (const stop of ["abort", "unshare", "timeout"]) {
  void test(
    `a stuck first Chrome snapshot ends on ${stop}`,
    { timeout: 10_000 },
    async () => {
      const userTabs = new UserTabs()
      let started = false
      let release!: () => void
      const snapshot = new Promise<void>((resolve) => {
        release = resolve
      })
      userTabs.driver = async () =>
        ({
          page: async () => ({ page: {} }),
          snapshot: () => {
            started = true
            return snapshot
          },
        }) as never
      const host = new HostBridge()
      let answer: string | undefined
      const dir = await tempDir()
      const harness = await openHarness(
        join(dir, "db.sqlite"),
        [
          createAskExtension(),
          createBrowserExtension(pluginServicesForTest(host, dir)),
        ],
        (messages) =>
          (answer = lastToolResult(messages)) !== undefined
            ? { text: "done" }
            : {
                tools: [
                  {
                    name: "browser",
                    arguments: { action: "use_user_tab", text: "Check page" },
                  },
                ],
              }
      )
      host.bind({
        agents: { list: () => [], has: () => false },
        settings: () => ({}),
        harness,
        userTabs,
      } as unknown as HostServices)
      try {
        const conversation = await harness.createConversation(
          { ownership: { kind: "ownerless" }, agent: { model: TEST_MODEL } },
          ctx
        )
        const turn = await conversation.submit(
          { type: "input", content: "check" },
          ctx
        )
        const request = await until(() => userTabs.requests()[0], 2000)
        const [link, other] = linkPair()
        userTabs.attach(request.conversationId, link, {
          title: "Page",
          url: "https://example.org",
        })
        await until(() => started, 2000)
        if (stop === "abort") void conversation.abort(ctx)
        else if (stop === "unshare") other.close("User stopped sharing")
        await turn.wait(ctx)
        if (stop === "timeout") {
          assert.match(answer ?? "", /tab is still shared/)
          assert.ok(userTabs.attachment(request.conversationId))
          other.close("Done")
        }
        assert.equal(userTabs.attachment(request.conversationId), undefined)
      } finally {
        release()
        await harness.close(ctx)
        await userTabs.close()
      }
    }
  )
}

void test("pairing gives a token; a socket without one is refused", async () => {
  const dir = await tempDir()
  const userTabs = new UserTabs()
  const hub = await startHub(dir, userTabs)
  const api = {
    attach: async () => undefined,
    detach: async () => undefined,
    sendCommand: async () => ({}),
    createTab: async () => ({ id: 1 }),
    removeTab: async () => undefined,
    badge: () => undefined,
    waitingBadge: () => undefined,
  }
  try {
    // No token: refused with 4401.
    const socketUrl = `${hub.url.replace("http", "ws")}${EXTENSION_PATH}`
    const closed = await new Promise<number>((resolve) => {
      const socket = new WsSocket(socketUrl, {
        origin: "chrome-extension://abcdefghijklmnopabcdefghijklmnop",
      })
      socket.on("error", () => undefined)
      socket.on("open", () =>
        socket.send(
          JSON.stringify({
            type: "hello",
            token: "nope",
            name: "x",
            version: "1",
          })
        )
      )
      socket.on("close", (code) => resolve(code))
    })
    assert.equal(closed, 4401)
    // A web page's origin is refused before the upgrade.
    const pageOrigin = await new Promise<string>((resolve) => {
      const socket = new WsSocket(socketUrl, { origin: "https://evil.example" })
      socket.on("open", () => resolve("open"))
      socket.on("error", () => resolve("refused"))
    })
    assert.equal(pageOrigin, "refused")

    // A wrong code fails; five wrong codes end the code.
    const { code } = hub.extensionHub.pairings.createCode()
    const client = new HubClient({
      api,
      store: memoryStore(),
      openSocket: (url) => new WebSocket(url) as never,
    })
    await assert.rejects(
      client.pair(hub.url, "WRONGCOD", "Test Chrome"),
      /not correct/
    )
    await client.pair(hub.url, code, "Test Chrome")
    await until(() => client.status().state === "connected")
    assert.equal(hub.extensionHub.status().extensions[0]?.name, "Test Chrome")
    assert.equal(hub.extensionHub.status().extensions[0]?.connected, true)
    // The code works one time only.
    const second = new HubClient({
      api,
      store: memoryStore(),
      openSocket: (url) => new WebSocket(url) as never,
    })
    await assert.rejects(second.pair(hub.url, code, "Other"), /expired/)
    // Five wrong tries end a code.
    const last = hub.extensionHub.pairings.createCode()
    for (let i = 0; i < 5; i++)
      await assert.rejects(
        second.pair(hub.url, "AAAAAAAA", "Other"),
        /not correct/
      )
    await assert.rejects(second.pair(hub.url, last.code, "Other"), /expired/)

    // The stored token connects again after a restart of the extension.
    const store = memoryStore()
    const { code: again } = hub.extensionHub.pairings.createCode()
    const third = new HubClient({
      api,
      store,
      openSocket: (url) => new WebSocket(url) as never,
    })
    await third.pair(hub.url, again, "Third")
    const saved = (await store.get()) as { token?: string; hubUrl?: string }
    assert.ok(saved.token)
    assert.equal(saved.hubUrl, hub.url)
    await third.forget()
    assert.deepEqual(await store.get(), {})

    // Removing the extension closes its socket: it must pair again.
    const id = hub.extensionHub.status().extensions[0]!.id
    hub.extensionHub.remove(id)
    await until(() => client.status().state === "unpaired")
    for (const each of [client, second, third]) each.stop()
  } finally {
    await hub.close()
    await userTabs.close()
  }
})

void test(
  "the browser tool drives the user's tab through the extension relay",
  { skip: findChrome() ? false : "No Chrome on this machine" },
  async () => {
    const dir = await tempDir()
    const site = createServer((_request, response) => {
      response.writeHead(200, { "content-type": "text/html" })
      response.end(PAGE)
    })
    const sitePort = await listen(site)
    const chrome = await launchChrome()
    const api = await CdpDebugger.connect(chrome.url)
    const userTabs = new UserTabs()
    const hub = await startHub(dir, userTabs)
    const client = new HubClient({
      api,
      store: memoryStore(),
      openSocket: (url) => new WebSocket(url) as never,
      userAgent: "Mozilla/5.0 Chrome/140.0.0.0 Safari/537.36",
    })
    api.events = client
    const host = new HostBridge()
    const results: string[] = []
    let phase = 1
    const script: Script = (messages: readonly Message[]) => {
      const result = lastToolResult(messages)
      if (result !== undefined) results.push(result)
      const step = results.length
      if (phase === 2)
        return step === 0
          ? { tools: [{ name: "browser", arguments: { action: "snapshot" } }] }
          : { text: "done" }
      const ref = (name: string) =>
        Number(
          new RegExp(`\\[(\\d+)\\] [^\\n]*"${name}"`).exec(
            results[0] ?? ""
          )?.[1]
        )
      const call = (args: Record<string, unknown>) => ({
        tools: [{ name: "browser", arguments: args }],
      })
      if (step === 0)
        return call({ action: "use_user_tab", text: "Read your account page" })
      if (step === 1)
        return call({ action: "fill", ref: ref("Name"), value: "Ada" })
      if (step === 2) return call({ action: "click", ref: ref("Save") })
      if (step === 3)
        return call({
          action: "eval",
          expression: "document.querySelector('#out').textContent",
        })
      if (step === 4) return call({ action: "screenshot" })
      if (step === 5)
        return call({
          action: "open",
          url: `http://127.0.0.1:${sitePort}/two`,
          new_tab: true,
        })
      if (step === 6) return call({ action: "tabs" })
      if (step === 7) return call({ action: "close_tab", id: "u1" })
      return { text: "done" }
    }
    const harness = await openHarness(
      join(dir, "db.sqlite"),
      [
        createAskExtension(),
        createBrowserExtension(pluginServicesForTest(host, dir)),
      ],
      script
    )
    host.bind({
      agents: {
        list: () =>
          [1, 2, 3].map((n) => ({ id: `s${n}`, title: "Billing agent" })),
        has: () => false,
      } as never,
      events: { push: () => undefined },
      terminals: {} as never,
      harness,
      settings: () => ({}) as never,
      dataDir: dir,
      userTabs,
    } as HostServices)
    try {
      const { code } = hub.extensionHub.pairings.createCode()
      await client.pair(hub.url, code, "Test Chrome")
      await until(() => client.status().state === "connected")
      const [tab] = await api.pages()
      assert.ok(tab)
      // The user's own page, with the user's state.
      await api.evaluate(
        tab.id,
        `location.href = "http://127.0.0.1:${sitePort}/"`
      )
      await until(async () =>
        (await api.pages()).find((page) => page.title === "Account")
      )
      const conversation = await harness.createConversation(
        { ownership: { kind: "ownerless" }, agent: { model: TEST_MODEL } },
        ctx
      )
      const turn = await conversation.submit(
        { type: "input", content: "check my account" },
        ctx
      )
      // The request comes to the extension's popup.
      const request = await until(() => client.status().requests[0])
      assert.equal(request.title, "Billing agent")
      assert.equal(request.reason, "Read your account page")
      assert.equal(request.machineId, "local")
      // The web shows a question card meanwhile.
      const questions = await harness.snapshot(
        QuestionsDoc,
        conversation.id,
        ctx
      )
      assert.equal(Object.values(questions?.items ?? {})[0]?.userTab, true)
      client.share(
        { id: tab.id, title: "Account", url: `http://127.0.0.1:${sitePort}/` },
        { machineId: request.machineId, conversationId: request.conversationId }
      )
      await turn.wait(ctx)

      assert.match(results[0]!, /The user shared a tab/)
      assert.match(results[0]!, /My account/)
      assert.match(results[0]!, /button "Save"/)
      assert.match(results[1]!, /Done: fill/)
      assert.match(results[2]!, /Done: click/)
      assert.equal(results[3], '"clicked Ada"')
      assert.match(results[4]!, /Screenshot of http:\/\/127\.0\.0\.1/)
      assert.match(results[5]!, /^Tab u2/)
      assert.match(results[6]!, /u1 Account/)
      assert.match(results[6]!, /\* u2/)
      assert.match(results[7]!, /cannot close the tab that the user shared/)
      // The user's real page changed.
      assert.equal(
        await api.evaluate(
          tab.id,
          "document.querySelector('#out').textContent"
        ),
        "clicked Ada"
      )
      assert.equal(api.badges.get(tab.id), true)
      const state = await harness.snapshot(BrowserDoc, conversation.id, ctx)
      assert.equal(state?.userTab?.title, "Account")
      assert.equal(client.status().shares[0]?.agent?.title, "Billing agent")
      assert.equal(
        hub.extensionHub.status().shares[0]?.agent?.title,
        "Billing agent"
      )

      // The user stops sharing: the agent gets a clear error.
      results.length = 0
      phase = 2
      client.unshare(tab.id)
      await until(() => !userTabs.attachment(Number(conversation.id)))
      assert.equal(api.badges.get(tab.id), false)
      const second = await conversation.submit(
        { type: "input", content: "again" },
        ctx
      )
      await second.wait(ctx)
      assert.match(
        results[0] ?? "",
        /not shared with you any more: The user stopped sharing the tab/
      )
    } finally {
      client.stop()
      await harness.close(ctx)
      await hub.close()
      await userTabs.close()
      api.close()
      await chrome.close()
      site.close()
    }
  }
)

void test(
  "a remote machine's agent drives the tab over the hub's link, and Stop ends the share",
  { skip: findChrome() ? false : "No Chrome on this machine" },
  async () => {
    const dir = await tempDir()
    const site = createServer((_request, response) => {
      response.writeHead(200, { "content-type": "text/html" })
      response.end(PAGE)
    })
    const sitePort = await listen(site)
    const chrome = await launchChrome()
    const api = await CdpDebugger.connect(chrome.url)
    // The remote machine's Smith: the attach upgrade and the request list.
    const remoteTabs = new UserTabs()
    const remote = createServer((_request, response) => {
      response.writeHead(200, { "content-type": "application/json" })
      response.end(
        JSON.stringify({ ok: true, requests: remoteTabs.requests() })
      )
    })
    remote.on("upgrade", (request, socket, head) => {
      socket.on("error", () => socket.destroy())
      if (!remoteTabs.upgrade(request, socket, head)) socket.destroy()
    })
    const remotePort = await listen(remote)
    // The hub's view of the machine: its SSH socket is a TCP socket here.
    let onEvent: ((event: RemoteEvent) => void) | undefined
    const info = {
      id: "m1",
      label: "Remote box",
      state: "online" as const,
      features: ["user-tab"],
    }
    const machines = {
      get: (id: string) =>
        id === "m1"
          ? ({
              online: true,
              state: "online",
              profile: { label: "Remote box" },
              info: () => info,
              socket: () => netConnect(remotePort, "127.0.0.1"),
              request: async () => ({ requests: remoteTabs.requests() }),
            } as never)
          : undefined,
      list: () => [info] as never,
      onRemoteEvent: (listener: (event: RemoteEvent) => void) => {
        onEvent = listener
        return () => undefined
      },
      subscribe: () => () => undefined,
    }
    // The machine's event stream to the hub.
    remoteTabs.onRequests(() =>
      onEvent?.({
        machine: info as never,
        payload: { type: "user_tab_requests", requests: remoteTabs.requests() },
      })
    )
    const localTabs = new UserTabs()
    const hub = await startHub(dir, localTabs, machines)
    const client = new HubClient({
      api,
      store: memoryStore(),
      openSocket: (url) => new WebSocket(url) as never,
    })
    api.events = client
    try {
      const { code } = hub.extensionHub.pairings.createCode()
      await client.pair(hub.url, code, "Test Chrome")
      await until(() => client.status().state === "connected")
      const [tab] = await api.pages()
      assert.ok(tab)
      await api.evaluate(
        tab.id,
        `location.href = "http://127.0.0.1:${sitePort}/"`
      )
      await until(async () =>
        (await api.pages()).find((page) => page.title === "Account")
      )
      // The user shares the tab with "any agent that asks" first.
      client.share(
        { id: tab.id, title: "Account", url: `http://127.0.0.1:${sitePort}/` },
        null
      )
      assert.equal(api.waiting.get(tab.id), true)
      let attached = false
      remoteTabs.ask(
        {
          conversationId: 5,
          agentId: "s5",
          title: "Remote agent",
          reason: "Look at my account",
        },
        () => {
          attached = true
        }
      )
      await until(() => attached)
      assert.equal(remoteTabs.attachment(5)?.tab.title, "Account")
      await until(() => client.status().shares[0]?.agent)
      assert.equal(client.status().shares[0]?.agent?.machineLabel, "Remote box")
      assert.equal(api.waiting.get(tab.id), false)

      // Playwright on the remote machine drives the tab.
      const driver = await remoteTabs.driver(5)
      const { page } = await driver.page()
      const snapshot = await driver.snapshot(page)
      assert.match(snapshot.elements.join("\n"), /button "Save"/)
      await page.locator("#name").fill("Grace")
      await page.locator("button").click()
      assert.equal(await page.locator("#out").textContent(), "clicked Grace")
      assert.equal(
        await api.evaluate(
          tab.id,
          "document.querySelector('#out').textContent"
        ),
        "clicked Grace"
      )
      // Title changes reach the agent's machine.
      await api.evaluate(tab.id, "document.title = 'Renamed'")
      client.tabUpdated(tab.id, { title: "Renamed" })
      await until(() => remoteTabs.attachment(5)?.tab.title === "Renamed")

      // Stop in the web of the remote machine ends the share in Chrome.
      remoteTabs.stop(5, "The user clicked Stop in Smith")
      await until(() => client.status().shares.length === 0)
      assert.equal(client.status().notice, "The user clicked Stop in Smith")
      assert.equal(api.badges.get(tab.id), false)
      await assert.rejects(remoteTabs.driver(5), /clicked Stop/)

      // A share for an agent that does not wait ends at once.
      client.share(
        { id: tab.id, title: "Account", url: `http://127.0.0.1:${sitePort}/` },
        {
          machineId: "m1",
          conversationId: 99,
        }
      )
      await until(() => client.status().shares.length === 0)
      assert.match(client.status().notice ?? "", /does not wait/)

      // The user closes Chrome's debugging bar: the agent learns why.
      remoteTabs.ask(
        { conversationId: 6, agentId: "s6", title: "Second", reason: "Again" },
        () => undefined
      )
      await until(() =>
        client.status().requests.find((request) => request.conversationId === 6)
      )
      client.share(
        { id: tab.id, title: "Account", url: `http://127.0.0.1:${sitePort}/` },
        {
          machineId: "m1",
          conversationId: 6,
        }
      )
      await until(() => remoteTabs.attachment(6))
      const second = await remoteTabs.driver(6)
      await second.snapshot((await second.page()).page)
      await api.userDetach(tab.id)
      await until(() => !remoteTabs.attachment(6))
      assert.equal(
        remoteTabs.endReason(6),
        "The user closed Chrome's debugging bar"
      )
    } finally {
      client.stop()
      await hub.close()
      await localTabs.close()
      await remoteTabs.close()
      remote.closeAllConnections()
      remote.close()
      api.close()
      await chrome.close()
      site.close()
    }
  }
)
