import { RemoteTabs, stale, type RemoteAction } from "./remote.ts"
import { randomBytes, randomUUID } from "node:crypto"
import { createServer, type IncomingMessage, type Server } from "node:http"
import type { AddressInfo } from "node:net"
import { WebSocketServer } from "./library.ts"
import { clean, Pairings } from "./pairing.ts"

// Where Smith's Chrome extension connects (apps/chrome-extension, whose
// src/protocol.ts has the messages), and where an agent's browser process
// takes over the tab a person shared. On this device only: it listens on the
// loopback address, and answers no web page.

type Socket = import("ws").WebSocket
type Tab = { title: string; url: string }
export type Ask = {
  /** Names the request to the extension, which knows agents by number. */
  number: number
  session: string
  title: string
  reason: string
  at: number
}
type Waiting = Ask & { done: (shared: Shared) => void }
export type Shared = { share: string; address: string; tab: Tab }
type Share = {
  id: string
  /** What the extension calls it. */
  name: string
  chrome: Connection
  tab: Tab
  /** The one agent it is for, or whichever asks next. */
  target: number | null
  agent?: Ask
  remote?: boolean
  ticket?: string
  driver?: Socket
  unused?: ReturnType<typeof setTimeout>
}
type Connection = {
  socket: Socket
  id?: string
  name: string
  remote: RemoteTabs
  shares: Map<string, Share>
}
const unpaired = 4401
const big = 256 * 1024 * 1024
const loopback = /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i

export class ChromeHub {
  readonly pairings: Pairings
  readonly #port: number
  readonly #sockets = new WebSocketServer({
    noServer: true,
    perMessageDeflate: false,
    maxPayload: big,
  })
  readonly #connections = new Set<Connection>()
  readonly #waiting = new Map<number, Waiting>()
  #server: Promise<Server> | undefined
  #number = 0

  constructor(options: { dataDir: string; port: number; now?: () => number }) {
    this.pairings = new Pairings(options.dataDir, options.now)
    this.#port = options.port
  }

  /** Listens from the first time it is needed. Answers the port. */
  async start() {
    this.#server ??= new Promise<Server>((resolve, reject) => {
      const server = createServer((_request, response) => {
        response.writeHead(404).end()
      })
      server.on("upgrade", (request, socket, head) => {
        socket.on("error", () => socket.destroy())
        const accept = this.#accept(request)
        if (accept) this.#sockets.handleUpgrade(request, socket, head, accept)
        else socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n")
      })
      server.once("error", reject)
      server.listen(this.#port, "127.0.0.1", () => {
        server.off("error", reject)
        server.on("error", () => {})
        // Never what keeps Smith running.
        server.unref()
        resolve(server)
      })
    }).catch((error) => {
      this.#server = undefined
      throw error
    })
    return ((await this.#server).address() as AddressInfo).port
  }

  /** Who may connect: Chrome's extensions, and a process with a ticket. */
  #accept(request: IncomingMessage) {
    if (!loopback.test(request.headers.host ?? "")) return
    const { origin } = request.headers
    const path = (request.url ?? "").split("?")[0]!
    if (path === "/api/browser/extension")
      return !origin || /^chrome-extension:\/\/[a-p]{32}$/.test(origin)
        ? (socket: Socket) => this.#chrome(socket)
        : undefined
    const ticket = /^\/tab\/([\w-]{43})$/.exec(path)?.[1]
    if (!ticket || origin) return
    for (const { shares } of this.#connections)
      for (const share of shares.values())
        if (share.ticket === ticket && !share.driver)
          return (socket: Socket) => this.#driver(share, socket)
    return
  }

  status() {
    const all = [...this.#connections]
    return {
      extensions: this.pairings.list().map((each) => ({
        ...each,
        remote: all.some((c) => c.id === each.id && c.remote.enabled),
        connected: all.some(({ id }) => id === each.id),
      })),
      shares: all.flatMap(({ shares }) =>
        [...shares.values()].map(({ id, tab, agent }) => ({
          id,
          title: tab.title,
          ...(agent ? { agent: agent.title } : {}),
        }))
      ),
      asking: [...this.#waiting.values()].map(
        ({ title, reason, number, at }) => ({
          number,
          at,
          title,
          reason,
        })
      ),
    }
  }
  remote(action: RemoteAction, signIn: string, signal?: AbortSignal) {
    const ask = this.#waiting.get(action.number)
    if (!ask || ask.at !== action.at) throw new Error(stale)
    const matches = [...this.#connections].filter(
      (c) => c.id === action.extension && c.remote.enabled
    )
    if (matches.length !== 1)
      throw new Error("Connect one Chrome with remote sharing enabled.")
    const chrome = matches[0]!
    return chrome.remote.send(
      chrome.socket,
      action,
      ask,
      this.pairings.device(action.extension, signIn),
      signal
    )
  }
  get connected() {
    return [...this.#connections].some(({ id }) => id !== undefined)
  }

  /** Waits until a person shares a tab with this agent. */
  async ask(
    request: { session: string; title: string; reason: string },
    signal: AbortSignal
  ): Promise<Shared> {
    await this.start()
    signal.throwIfAborted()
    // A second question of the same agent replaces the first.
    for (const each of this.#waiting.values())
      if (each.session === request.session) this.#waiting.delete(each.number)
    const number = ++this.#number
    return new Promise((resolve, reject) => {
      const stop = () => {
        if (this.#waiting.delete(number)) this.#tell()
        reject(signal.reason)
      }
      this.#waiting.set(number, {
        ...request,
        number,
        at: Date.now() + number,
        done: (shared) => {
          signal.removeEventListener("abort", stop)
          resolve(shared)
        },
      })
      signal.addEventListener("abort", stop, { once: true })
      this.#tell()
    })
  }

  stop(id: string, reason: string) {
    for (const { shares } of this.#connections)
      for (const share of shares.values())
        if (share.id === id) return this.#end(share, reason)
  }
  remove(id: string) {
    const removed = this.pairings.remove(id)
    for (const each of this.#connections)
      if (each.id === id) {
        each.remote.disable()
        each.socket.close(unpaired, "Removed in Smith")
      }
    return removed
  }
  async close() {
    for (const { socket, shares } of this.#connections) {
      for (const share of shares.values()) this.#end(share, "Smith stopped")
      socket.terminate()
    }
    const server = await this.#server?.catch(() => undefined)
    this.#server = undefined
    this.#sockets.close()
    server?.closeAllConnections()
    server?.close()
  }

  #send({ socket }: Connection, message: object) {
    if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(message))
  }
  /** The agents that wait, to every extension. Then to those with a free tab. */
  #tell() {
    const requests = [...this.#waiting.values()].map(
      ({ number, session, title, reason, at }) => ({
        machineId: "local",
        machineLabel: "This device",
        conversationId: number,
        agentId: session,
        title,
        reason,
        at,
      })
    )
    for (const each of this.#connections)
      if (each.id) this.#send(each, { type: "requests", requests })
    for (const { shares } of this.#connections)
      for (const share of shares.values()) {
        const [first] = this.#waiting.values()
        if (first && !share.agent && share.target === null)
          this.#bind(share, first)
      }
  }
  #bind(share: Share, ask: Waiting) {
    this.#waiting.delete(ask.number)
    const ticket = randomBytes(32).toString("base64url")
    share.agent = ask
    share.ticket = ticket
    // Nobody came for it, for example because the agent was stopped.
    share.unused = setTimeout(
      () => this.#end(share, "The agent did not take the tab"),
      30_000
    )
    share.unused.unref()
    this.#send(share.chrome, {
      type: "bound",
      shareId: share.name,
      agent: {
        machineId: "local",
        machineLabel: "This device",
        conversationId: ask.number,
        agentId: ask.session,
        title: ask.title,
      },
    })
    void this.start().then((port) =>
      ask.done({
        share: share.id,
        address: `ws://127.0.0.1:${port}/tab/${ticket}`,
        tab: share.tab,
      })
    )
    this.#tell()
  }
  #end(share: Share, reason: string, tell = true) {
    if (!share.chrome.shares.delete(share.name)) return
    clearTimeout(share.unused)
    share.ticket = undefined
    share.driver?.close(1000, reason.slice(0, 100))
    if (tell)
      this.#send(share.chrome, { type: "ended", shareId: share.name, reason })
  }

  /** The agent's browser process: what it says goes to the tab. */
  #driver(share: Share, socket: Socket) {
    clearTimeout(share.unused)
    share.driver = socket
    // One use. Another process can't join it.
    share.ticket = undefined
    socket.on("error", () => socket.terminate())
    socket.on("message", (data) => {
      const message = parse(data)
      if (message)
        this.#send(share.chrome, { type: "cdp", shareId: share.name, message })
    })
    socket.once("close", () => this.#end(share, "The agent is done"))
  }

  #chrome(socket: Socket) {
    const own: Connection = {
      socket,
      name: "",
      shares: new Map(),
      remote: new RemoteTabs(),
    }
    this.#connections.add(own)
    const silent = setTimeout(() => {
      if (!own.id) socket.close(unpaired, "No token in time")
    }, 10_000)
    silent.unref()
    socket.on("error", () => socket.terminate())
    socket.on("message", (data) => {
      const message = parse(data)
      if (!message) return socket.close(1003, "Not JSON")
      if (own.id) this.#heard(own, message)
      else this.#greet(own, message)
    })
    socket.once("close", () => {
      clearTimeout(silent)
      own.remote.disable()
      this.#connections.delete(own)
      for (const share of own.shares.values())
        this.#end(share, "Chrome disconnected", false)
    })
  }
  #greet(own: Connection, message: Record<string, unknown>) {
    try {
      const name = clean(message.name)
      let paired
      if (message.type === "pair") {
        paired = this.pairings.pair(String(message.code ?? ""), name)
        this.#send(own, {
          type: "paired",
          extensionId: paired.id,
          token: paired.token,
        })
      } else if (message.type === "hello")
        paired = this.pairings.verify(String(message.token ?? ""), name)
      if (!paired) throw new Error("Pair this extension again in Smith.")
      own.id = paired.id
      own.name = paired.name
      this.#send(own, {
        type: "welcome",
        extensionId: paired.id,
        name: paired.name,
      })
      this.#tell()
    } catch (error) {
      const reason = error instanceof Error ? error.message : "Not paired"
      this.#send(own, { type: "refused", reason })
      own.socket.close(unpaired, reason.slice(0, 100))
    }
  }
  #heard(own: Connection, message: Record<string, any>) {
    const share = own.shares.get(message.shareId)
    switch (message.type) {
      case "remote-tabs-status":
        if (message.enabled === true) own.remote.enabled = true
        else {
          own.remote.disable()
          for (const item of own.shares.values())
            if (item.remote) this.#end(item, "Remote tab sharing stopped")
        }
        return
      case "remote-tabs-result":
        return own.remote.result(
          message,
          (ask) => this.#waiting.get(ask.number) === ask
        )
      case "ping":
        return this.#send(own, { type: "pong" })
      case "share": {
        const name = message.shareId
        if (typeof name !== "string" || !name || share) return
        const target = message.target
        const made: Share = {
          id: randomUUID(),
          name,
          chrome: own,
          tab: tabOf(message.tab),
          target: target ? Number(target.conversationId) : null,
        }
        own.shares.set(name, made)
        if (message.remoteId !== undefined || target?.at !== undefined) {
          const ask =
            made.target === null ? undefined : this.#waiting.get(made.target)
          const exact =
            ask &&
            target.machineId === "local" &&
            target.conversationId === ask.number &&
            target.at === ask.at
              ? ask
              : undefined
          if (!own.remote.claim(message.remoteId, exact) || !exact)
            return this.#end(made, stale)
          made.remote = true
          return this.#bind(made, exact)
        }
        if (made.target === null) return this.#tell()
        const ask = this.#waiting.get(made.target)
        return ask && target.machineId === "local"
          ? this.#bind(made, ask)
          : this.#end(made, "This agent does not wait for a tab now")
      }
      case "unshare":
        return share && this.#end(share, "You stopped sharing the tab", false)
      case "tab":
        if (share) share.tab = tabOf(message.tab)
        return
      case "cdp":
        if (share?.driver?.readyState === 1 && message.message)
          share.driver.send(JSON.stringify(message.message))
    }
  }
}
function parse(data: unknown): Record<string, unknown> | undefined {
  try {
    const value = JSON.parse(String(data))
    return value && typeof value === "object" ? value : undefined
  } catch {
    return
  }
}
const tabOf = (value: any): Tab => ({
  title: clean(value?.title, 300),
  url: clean(value?.url, 2000),
})
