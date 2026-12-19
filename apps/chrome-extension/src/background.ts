/**
 * The service worker: the connection to the Smith hub (`HubClient`), the
 * Chrome APIs for the shared tabs, and the answers to the popup and the
 * options page.
 *
 * Chrome stops an idle service worker. The connection sends a ping every
 * 20 seconds, which keeps it alive while it is connected. An alarm each
 * minute starts a stopped worker again, and the worker connects again.
 */
import { HubClient, type SocketLike, type StoredConfig } from "./hub-client.ts"
import type { PageReply, PageRequest, StatusChanged } from "./messages.ts"
import type { DebuggerApi } from "./tab-session.ts"

import type { RemoteApi } from "./remote-tabs.ts"

const api: DebuggerApi &
  RemoteApi & { waitingBadge(tabId: number, on: boolean): void } = {
  queryTabs: () =>
    chrome.tabs.query({ windowType: "normal", status: "complete" }),
  getTab: (id) => chrome.tabs.get(id),
  async documentId(id, url) {
    const frame = await chrome.webNavigation.getFrame({ tabId: id, frameId: 0 })
    if (
      !frame ||
      frame.errorOccurred ||
      frame.documentLifecycle !== "active" ||
      frame.url !== url
    )
      return
    return frame.documentId
  },
  async attach(tabId) {
    await chrome.debugger.attach({ tabId }, "1.3")
  },
  async detach(tabId) {
    await chrome.debugger.detach({ tabId })
  },
  sendCommand(target, method, params) {
    return chrome.debugger.sendCommand(
      target as chrome.debugger.DebuggerSession,
      method,
      params
    )
  },
  async createTab({ url, openerTabId }) {
    const tab = await chrome.tabs.create({
      ...(url ? { url } : {}),
      openerTabId,
      active: true,
    })
    if (tab.id === undefined) throw new Error("Chrome did not open a tab")
    return { id: tab.id }
  },
  async removeTab(tabId) {
    await chrome.tabs.remove(tabId)
  },
  badge(tabId, shared) {
    setBadge(tabId, shared ? "on" : "off")
  },
  waitingBadge(tabId, on) {
    setBadge(tabId, on ? "waiting" : "off")
  },
}

function setBadge(tabId: number, state: "on" | "waiting" | "off") {
  const updates =
    state === "off"
      ? [
          chrome.action.setBadgeText({ tabId, text: "" }),
          chrome.action.setTitle({ tabId, title: "Smith" }),
        ]
      : [
          chrome.action.setBadgeText({
            tabId,
            text: state === "on" ? "ON" : "…",
          }),
          chrome.action.setBadgeBackgroundColor({
            tabId,
            color: state === "on" ? "#16a34a" : "#6b7280",
          }),
          chrome.action.setTitle({
            tabId,
            title:
              state === "on"
                ? "Smith: an agent controls this tab"
                : "Smith: this tab waits for an agent",
          }),
        ]
  // The tab can be closed already.
  void Promise.all(updates).catch(() => undefined)
}

const store = {
  async get(): Promise<StoredConfig> {
    const config = await chrome.storage.local.get([
      "hubUrl",
      "token",
      "extensionId",
      "name",
      "remoteDevices",
    ])
    return Object.fromEntries(
      Object.entries(config).filter(([, value]) => value != null)
    ) as StoredConfig
  },
  async set(config: StoredConfig) {
    // Replace the entire pairing in a single write, including revocations.
    await chrome.storage.local.set({
      hubUrl: null,
      token: null,
      extensionId: null,
      name: null,
      remoteDevices: null,
      ...config,
    })
  },
}

const client = new HubClient({
  api,
  store,
  // The browser WebSocket has the shape of `SocketLike`.
  openSocket: (url) => new WebSocket(url) as unknown as SocketLike,
  userAgent: navigator.userAgent,
  version: chrome.runtime.getManifest().version,
})

client.subscribe((status) => {
  const message: StatusChanged = { type: "status-changed", status }
  // No page is open: nobody listens.
  chrome.runtime.sendMessage(message).catch(() => undefined)
})

chrome.debugger.onEvent.addListener((source, method, params) =>
  client.debuggerEvent(source, method, params)
)
chrome.debugger.onDetach.addListener((source, reason) => {
  if (source.tabId !== undefined)
    client.debuggerDetached(source.tabId, String(reason))
})
chrome.tabs.onCreated.addListener((tab) => client.tabCreated(tab))
chrome.tabs.onRemoved.addListener((tabId) => client.tabRemoved(tabId))
chrome.tabs.onReplaced.addListener((_, removed) => client.tabRemoved(removed))
chrome.webNavigation.onBeforeNavigate.addListener(({ tabId, frameId }) => {
  if (frameId === 0) client.tabNavigating(tabId)
})
chrome.webNavigation.onCommitted.addListener(({ tabId, frameId }) => {
  if (frameId === 0) client.tabNavigating(tabId)
})
chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
  if (
    change.status === "loading" ||
    change.url !== undefined ||
    change.discarded
  )
    client.tabNavigating(tabId)
  if (change.title !== undefined || change.url !== undefined)
    client.tabUpdated(tabId, {
      ...(tab.title !== undefined ? { title: tab.title } : {}),
      ...(tab.url !== undefined ? { url: tab.url } : {}),
    })
})

async function handle(request: PageRequest): Promise<PageReply> {
  await ready
  switch (request.type) {
    case "remote-enabled":
      await client.setRemoteEnabled(request.enabled)
      break
    case "remote-code": {
      const code = client.generateCode()
      return { ok: true, status: client.status(), code }
    }
    case "status":
      break
    case "share":
      client.share(request.tab, request.target)
      break
    case "unshare":
      client.unshare(request.tabId)
      break
    case "pair":
      await client.pair(request.hubUrl, request.code, request.name)
      break
    case "forget":
      await client.forget()
      break
    case "reconnect":
      client.reconnect()
      break
  }
  return { ok: true, status: client.status() }
}

chrome.runtime.onMessage.addListener((message: PageRequest, sender, reply) => {
  const page = sender.url?.split(/[?#]/)[0]
  if (
    page !== chrome.runtime.getURL("options.html") &&
    page !== chrome.runtime.getURL("popup.html")
  )
    return false
  if (
    (message?.type === "remote-enabled" || message?.type === "remote-code") &&
    sender.url !== chrome.runtime.getURL("options.html")
  )
    return false
  if (!message || typeof message.type !== "string") return false
  if ((message as { type: string }).type === "status-changed") return false
  handle(message).then(reply, (error: unknown) =>
    reply({
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    })
  )
  return true
})

chrome.alarms.create("smith-keepalive", { periodInMinutes: 1 })
chrome.alarms.onAlarm.addListener(() => {
  // The worker runs again: `start` below connected already.
})

/**
 * A new worker has no shares: detach the debuggers that a stopped worker
 * left. The debugger of another tool stays attached (its detach fails).
 */
async function detachLeftovers() {
  const targets = await chrome.debugger.getTargets()
  await Promise.all(
    targets.map(async ({ tabId, attached }) => {
      if (tabId === undefined || !attached) return
      await chrome.debugger.detach({ tabId }).then(
        () => setBadge(tabId, "off"),
        () => undefined
      )
    })
  )
}

const ready = detachLeftovers()
  .catch(() => undefined)
  .then(() => client.start())
