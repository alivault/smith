/**
 * The user's own tab, for the agents of this machine: a tab in the user's
 * Chrome that the Smith extension shares (`apps/chrome-extension`).
 *
 * The extension connects to the hub (`browser-extension.ts`). When the
 * user shares a tab with an agent, the hub gives this machine a link: a
 * channel of CDP messages to the tab. On the hub's own machine the link is
 * in the process; for a remote machine the hub dials its Smith over SSH
 * (`/api/browser/user-tab/attach`, the same way as `preview-reverse.ts`),
 * and the link is lines of JSON on that socket.
 *
 *   Playwright ⇄ ws://127.0.0.1:<random>/<secret>/<conversation>  (here)
 *              ⇄ link (in process, or SSH socket to the hub)
 *              ⇄ hub ⇄ WebSocket ⇄ extension ⇄ chrome.debugger ⇄ tab
 *
 * Playwright runs on the agent's machine, so the browser tool drives the
 * tab with the same code as its own browser (`connectOverCDP`). Only the
 * CDP messages cross the network.
 *
 * An agent asks for a tab with `ask()`. The request stays until a share
 * comes (`attach()`), or the agent stops waiting. The hub lists the
 * requests of all machines for the extension's popup.
 */
import { randomBytes } from "node:crypto"
import type { IncomingMessage } from "node:http"
import type { AddressInfo } from "node:net"
import type { Duplex } from "node:stream"
import { StringDecoder } from "node:string_decoder"

import type { Browser, BrowserContext, Page } from "playwright-core"
import { WebSocketServer, type WebSocket } from "ws"

import {
  snapshotPage,
  uploadFiles,
  type AgentBrowser,
  type BrowserTab,
} from "./browser.ts"
import { HUB_HEADER, refuse } from "./preview-tunnel.ts"

/** The capability of a server whose agents can use a tab of the user. */
export const USER_TAB_FEATURE = "user-tab"
/** The `Upgrade` protocol of a link from the hub: lines of JSON. */
export const USER_TAB_PROTOCOL = "smith-user-tab"

export type TabInfo = { title: string; url: string }

/** What travels on a link between the hub and the agent's machine. */
export type LinkMessage =
  | { type: "cdp"; message: Record<string, unknown> }
  | { type: "tab"; tab: TabInfo }

/** A channel of CDP messages to a shared tab. */
export interface UserTabLink {
  send(message: LinkMessage): void
  onMessage(listener: (message: LinkMessage) => void): void
  /** The link closed; `reason` is for the agent. Called one time. */
  onClose(listener: (reason: string) => void): void
  close(reason: string): void
  readonly closed: boolean
}

/** Two ends of a link in one process. */
export function linkPair(): [UserTabLink, UserTabLink] {
  const make = () => {
    const messages = new Set<(message: LinkMessage) => void>()
    const closes = new Set<(reason: string) => void>()
    const state = { closed: false }
    return { messages, closes, state }
  }
  const a = make()
  const b = make()
  const end = (from: typeof a, to: typeof a): UserTabLink => ({
    send(message) {
      if (from.state.closed) return
      // Async, as on a socket: a reply never runs inside the send.
      queueMicrotask(() => {
        if (to.state.closed) return
        for (const listener of to.messages) listener(message)
      })
    },
    onMessage(listener) {
      from.messages.add(listener)
    },
    onClose(listener) {
      from.closes.add(listener)
    },
    close(reason) {
      for (const side of [from, to]) {
        if (side.state.closed) continue
        side.state.closed = true
        for (const listener of side.closes) listener(reason)
      }
    },
    get closed() {
      return from.state.closed
    },
  })
  return [end(a, b), end(b, a)]
}

/**
 * A link over a socket: one JSON message on each line. The last line
 * before the close can be `{"type":"close","reason":...}`.
 */
export function socketLink(socket: Duplex): UserTabLink {
  const messages = new Set<(message: LinkMessage) => void>()
  const closes = new Set<(reason: string) => void>()
  let closed = false
  let reason = "The connection to the hub closed"
  let buffer = ""
  const finish = () => {
    if (closed) return
    closed = true
    for (const listener of closes) listener(reason)
  }
  // Not `setEncoding`: an HTTP server's upgraded socket refuses it.
  const decoder = new StringDecoder("utf8")
  socket.on("data", (chunk: Buffer) => {
    buffer += decoder.write(chunk)
    let end: number
    while ((end = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, end)
      buffer = buffer.slice(end + 1)
      let message: { type?: unknown; reason?: unknown }
      try {
        message = JSON.parse(line) as typeof message
      } catch {
        continue
      }
      if (message.type === "close") {
        if (typeof message.reason === "string") reason = message.reason
        continue
      }
      for (const listener of messages) listener(message as LinkMessage)
    }
  })
  socket.on("error", () => socket.destroy())
  // An HTTP server's socket stays half open: close it at the other's end.
  socket.once("end", () => socket.destroy())
  socket.once("close", finish)
  return {
    send(message) {
      if (!closed && socket.writable)
        socket.write(`${JSON.stringify(message)}\n`)
    },
    onMessage(listener) {
      messages.add(listener)
    },
    onClose(listener) {
      closes.add(listener)
    },
    close(text) {
      if (closed) return
      reason = text
      if (socket.writable)
        socket.end(`${JSON.stringify({ type: "close", reason: text })}\n`)
      // The other side closes too; do not wait long for it.
      setTimeout(() => socket.destroy(), 1000).unref()
      finish()
    },
    get closed() {
      return closed
    },
  }
}

/** An agent that waits for a tab of the user. */
export type UserTabRequest = {
  conversationId: number
  agentId: string
  title: string
  reason: string
  at: number
}

type Waiting = UserTabRequest & { onAttach: () => void }

type Attachment = {
  link: UserTabLink
  tab: TabInfo
  since: number
  driver?: Promise<UserTabDriver>
  socket?: WebSocket
  // Counts only: never record page contents, expressions or CDP payloads.
  mainContexts: number
  evaluations: number
  lastEvaluation?: number
}

export class UserTabs {
  readonly #requests = new Map<number, Waiting>()
  #lastRequestAt = 0
  readonly #attachments = new Map<number, Attachment>()
  /** Why the last share of a conversation ended. */
  readonly #ended = new Map<number, string>()
  readonly #requestListeners = new Set<() => void>()
  readonly #listeners = new Map<number, Set<() => void>>()
  readonly #secret = randomBytes(18).toString("hex")
  #server: Promise<{ wss: WebSocketServer; port: number }> | undefined

  /** The agents that wait for a tab now, oldest first. */
  requests(): UserTabRequest[] {
    return [...this.#requests.values()]
      .map(({ onAttach: _onAttach, ...request }) => request)
      .sort((left, right) => left.at - right.at)
  }

  /** Call `listener` when the list of requests changes. */
  onRequests(listener: () => void) {
    this.#requestListeners.add(listener)
    return () => {
      this.#requestListeners.delete(listener)
    }
  }

  #requestsChanged() {
    for (const listener of this.#requestListeners) {
      try {
        listener()
      } catch (error) {
        console.error("[smith] user tab listener failed:", error)
      }
    }
  }

  /**
   * Call `listener` when the user's tab of a conversation comes, changes,
   * or goes.
   */
  watch(conversationId: number, listener: () => void) {
    let listeners = this.#listeners.get(conversationId)
    if (!listeners) {
      listeners = new Set()
      this.#listeners.set(conversationId, listeners)
    }
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
      if (listeners.size === 0) this.#listeners.delete(conversationId)
    }
  }

  #emit(conversationId: number) {
    for (const listener of this.#listeners.get(conversationId) ?? []) {
      try {
        listener()
      } catch {
        // A listener must not stop the others.
      }
    }
  }

  /**
   * An agent asks for a tab. `onAttach` runs when a tab comes. Returns a
   * function that takes the request back.
   */
  ask(request: Omit<UserTabRequest, "at">, onAttach: () => void) {
    // Replacements in the same millisecond must have different identities.
    this.#lastRequestAt = Math.max(this.#lastRequestAt + 1, Date.now())
    const waiting: Waiting = { ...request, at: this.#lastRequestAt, onAttach }
    this.#requests.set(request.conversationId, waiting)
    this.#requestsChanged()
    return () => {
      if (this.#requests.get(request.conversationId) !== waiting) return
      this.#requests.delete(request.conversationId)
      this.#requestsChanged()
    }
  }

  /** Whether an agent of this conversation waits for a tab. */
  waiting(conversationId: number) {
    return this.#requests.has(conversationId)
  }

  /**
   * A shared tab for an agent that asked. Throws when the agent does not
   * wait for one.
   */
  attach(conversationId: number, link: UserTabLink, tab: TabInfo, at?: number) {
    const waiting = this.#requests.get(conversationId)
    if (!waiting || (at !== undefined && waiting.at !== at))
      throw new Error("This agent does not wait for a tab")
    this.#requests.delete(conversationId)
    this.#end(conversationId, "Another tab replaced this one")
    const attachment: Attachment = {
      link,
      tab,
      since: Date.now(),
      mainContexts: 0,
      evaluations: 0,
    }
    this.#attachments.set(conversationId, attachment)
    this.#ended.delete(conversationId)
    link.onMessage((message) => {
      if (message.type === "tab") {
        attachment.tab = message.tab
        this.#emit(conversationId)
      } else if (message.type === "cdp") {
        const event = message.message
        if (event.method === "Runtime.executionContextCreated") {
          const params = event.params as
            | { context?: { auxData?: { isDefault?: boolean } } }
            | undefined
          if (params?.context?.auxData?.isDefault) attachment.mainContexts++
        }
        if (event.id !== undefined && event.id === attachment.lastEvaluation)
          delete attachment.lastEvaluation
        const socket = attachment.socket
        if (socket && socket.readyState === socket.OPEN)
          socket.send(JSON.stringify(message.message))
      }
    })
    link.onClose((reason) => {
      if (this.#attachments.get(conversationId) !== attachment) return
      this.#attachments.delete(conversationId)
      this.#ended.set(conversationId, reason)
      attachment.socket?.close()
      void attachment.driver
        ?.then((driver) => driver.close())
        .catch(() => undefined)
      this.#emit(conversationId)
    })
    this.#requestsChanged()
    this.#emit(conversationId)
    waiting.onAttach()
  }

  /** The shared tab of a conversation now. */
  attachment(conversationId: number) {
    const attachment = this.#attachments.get(conversationId)
    return attachment
      ? { tab: attachment.tab, since: attachment.since }
      : undefined
  }

  logSlowRead(conversationId: number) {
    const state = this.#attachments.get(conversationId)
    if (!state) return
    console.warn(
      `[smith] s${conversationId} shared tab: slow snapshot; default contexts=${state.mainContexts}, evaluations=${state.evaluations}, last evaluation pending=${state.lastEvaluation !== undefined}`
    )
  }

  /** Why the last share of a conversation ended. */
  endReason(conversationId: number) {
    return this.#ended.get(conversationId)
  }

  /** Stop the share of a conversation: Stop in the web, or the agent. */
  stop(conversationId: number, reason: string) {
    this.#end(conversationId, reason)
  }

  #end(conversationId: number, reason: string) {
    this.#attachments.get(conversationId)?.link.close(reason)
  }

  /** The Playwright driver of a conversation's shared tab. */
  driver(conversationId: number): Promise<UserTabDriver> {
    const attachment = this.#attachments.get(conversationId)
    if (!attachment)
      return Promise.reject(
        new Error(
          this.#ended.get(conversationId) ??
            "The user did not share a tab with you"
        )
      )
    attachment.driver ??= this.#connect(conversationId, attachment).catch(
      (error: unknown) => {
        delete attachment.driver
        throw error
      }
    )
    return attachment.driver
  }

  async #connect(conversationId: number, attachment: Attachment) {
    const { port } = await this.#listen()
    const { chromium } = await import("playwright-core")
    const browser = await chromium.connectOverCDP(
      `ws://127.0.0.1:${port}/${this.#secret}/${conversationId}`,
      { timeout: 30_000 }
    )
    if (this.#attachments.get(conversationId) !== attachment) {
      await browser.close().catch(() => undefined)
      throw new Error(
        this.#ended.get(conversationId) ?? "The user stopped sharing the tab"
      )
    }
    browser.on("disconnected", () => {
      // Playwright left: the share ends too.
      if (this.#attachments.get(conversationId) === attachment)
        attachment.link.close("The connection to the tab closed")
    })
    return new UserTabDriver(browser, () => this.#emit(conversationId))
  }

  /** The loopback WebSocket server that Playwright connects to. */
  #listen() {
    this.#server ??= new Promise((resolve, reject) => {
      const wss = new WebSocketServer({
        host: "127.0.0.1",
        port: 0,
        perMessageDeflate: false,
        maxPayload: 256 * 1024 * 1024,
      })
      wss.once("error", reject)
      wss.once("listening", () => {
        wss.off("error", reject)
        wss.on("error", (error) =>
          console.warn("[smith] user tab socket:", error)
        )
        resolve({ wss, port: (wss.address() as AddressInfo).port })
      })
      wss.on("connection", (socket, request) =>
        this.#playwright(socket, request)
      )
    })
    return this.#server
  }

  /** A connection of Playwright: pipe it to the conversation's link. */
  #playwright(socket: WebSocket, request: IncomingMessage) {
    socket.on("error", () => socket.terminate())
    const match = /^\/([a-f0-9]+)\/(\d+)$/.exec(request.url ?? "")
    const attachment = match
      ? this.#attachments.get(Number(match[2]))
      : undefined
    if (
      !match ||
      match[1] !== this.#secret ||
      !attachment ||
      attachment.socket
    ) {
      socket.close(1008, "Unknown tab")
      return
    }
    attachment.socket = socket
    socket.on("message", (data) => {
      let message: Record<string, unknown>
      try {
        message = JSON.parse(
          (Array.isArray(data)
            ? Buffer.concat(data)
            : Buffer.from(data as ArrayBuffer)
          ).toString("utf8")
        ) as Record<string, unknown>
      } catch {
        return
      }
      if (
        (message.method === "Runtime.evaluate" ||
          message.method === "Runtime.callFunctionOn") &&
        typeof message.id === "number"
      ) {
        attachment.evaluations++
        attachment.lastEvaluation = message.id
      }
      attachment.link.send({ type: "cdp", message })
    })
    socket.once("close", () => {
      if (attachment.socket === socket) delete attachment.socket
    })
  }

  /**
   * The hub's upgrade to `/api/browser/user-tab/attach`: a link for an
   * agent that waits. False when the request is not one.
   */
  upgrade(request: IncomingMessage, socket: Duplex, head: Buffer) {
    const url = new URL(request.url ?? "/", "http://localhost")
    // A separate path fails closed on older machines that ignore `at`.
    const exact = url.pathname === "/api/browser/user-tab/attach-exact"
    if (!exact && url.pathname !== "/api/browser/user-tab/attach") return false
    if (
      request.headers[HUB_HEADER] !== "1" ||
      request.headers.upgrade?.toLowerCase() !== USER_TAB_PROTOCOL
    ) {
      refuse(socket, 403, "Only the Smith hub can share a tab.")
      return true
    }
    const conversationId = Number(url.searchParams.get("conversation"))
    const at = exact ? Number(url.searchParams.get("at")) : undefined
    const waiting = this.#requests.get(conversationId)
    if (!waiting || (exact && waiting.at !== at)) {
      refuse(socket, 409, "This agent does not wait for a tab.")
      return true
    }
    const tab = {
      title: url.searchParams.get("title") ?? "",
      url: url.searchParams.get("url") ?? "",
    }
    socket.write(
      "HTTP/1.1 101 Switching Protocols\r\n" +
        `Upgrade: ${USER_TAB_PROTOCOL}\r\n` +
        "Connection: Upgrade\r\n\r\n"
    )
    if (head.length > 0) socket.unshift(head)
    try {
      this.attach(conversationId, socketLink(socket), tab, at)
    } catch {
      socket.destroy()
    }
    return true
  }

  async close() {
    for (const attachment of [...this.#attachments.values()])
      attachment.link.close("Smith stopped")
    const server = await this.#server?.catch(() => undefined)
    this.#server = undefined
    if (!server) return
    for (const client of server.wss.clients) client.terminate()
    await new Promise<void>((resolve) => server.wss.close(() => resolve()))
  }
}

/**
 * Playwright on a shared tab, for the browser tool. The tab that the user
 * shared is `u1`; tabs that it opens get the next numbers.
 */
export class UserTabDriver implements AgentBrowser {
  readonly #browser: Browser
  readonly #context: BrowserContext
  readonly #pages = new Map<string, Page>()
  readonly #changed: () => void
  #active: string | undefined
  #next = 1

  constructor(browser: Browser, changed: () => void) {
    this.#browser = browser
    this.#changed = changed
    const context = browser.contexts()[0]
    if (!context) throw new Error("The shared tab has no browser context")
    this.#context = context
    for (const page of context.pages()) this.#add(page)
    this.#active = [...this.#pages.keys()][0]
    // A popup of the tab, or a tab that the agent opened.
    context.on("page", (page) => {
      if ([...this.#pages.values()].includes(page)) return
      this.#active = this.#add(page)
      this.#changed()
    })
  }

  #add(page: Page) {
    const id = `u${this.#next++}`
    this.#pages.set(id, page)
    page.on("close", () => {
      if (this.#pages.get(id) !== page) return
      this.#pages.delete(id)
      if (this.#active === id) this.#active = [...this.#pages.keys()][0]
      this.#changed()
    })
    return id
  }

  get connected() {
    return this.#browser.isConnected()
  }

  async session() {
    return this
  }

  async page() {
    const page = this.#active ? this.#pages.get(this.#active) : undefined
    if (!page || page.isClosed()) throw new Error("The shared tab is closed")
    return { page }
  }

  async open(
    _conversationId: number,
    _tabs: BrowserTab[],
    url: string,
    newTab: boolean
  ) {
    let id = newTab ? undefined : this.#active
    let page = id ? this.#pages.get(id) : undefined
    if (!page || page.isClosed()) {
      page = await this.#context.newPage()
      id = [...this.#pages.entries()].find(([, value]) => value === page)?.[0]
      id ??= this.#add(page)
    }
    this.#active = id
    this.#changed()
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 45_000 })
    await page
      .waitForLoadState("networkidle", { timeout: 5000 })
      .catch(() => undefined)
    return { id: id!, page }
  }

  snapshot(page: Page) {
    return snapshotPage(page)
  }

  /** Downloads go to the user's own Downloads folder. */
  async takeDownloads() {
    return []
  }

  async upload(
    _conversationId: number,
    page: Page,
    target: ReturnType<Page["locator"]>,
    paths: string[],
    timeout: number
  ) {
    await uploadFiles(page, target, paths, timeout)
  }

  async tabs() {
    const tabs: BrowserTab[] = []
    for (const [id, page] of this.#pages) {
      if (page.isClosed()) continue
      tabs.push({
        id,
        url: page.url(),
        title: await page.title().catch(() => ""),
      })
    }
    return { tabs, ...(this.#active ? { active: this.#active } : {}) }
  }

  async switchTab(_conversationId: number, id: string) {
    const page = this.#pages.get(id)
    if (!page || page.isClosed()) throw new Error(`No tab ${id}`)
    this.#active = id
    this.#changed()
    return page
  }

  async closeTab(_conversationId: number, id: string) {
    const page = this.#pages.get(id)
    if (!page) throw new Error(`No tab ${id}`)
    if (id === "u1")
      throw new Error(
        "You cannot close the tab that the user shared. Use release_user_tab to stop."
      )
    await page.close()
  }

  async close() {
    await this.#browser.close().catch(() => undefined)
  }
}
