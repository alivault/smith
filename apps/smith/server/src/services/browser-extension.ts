/**
 * The hub side of the Smith Chrome extension (`apps/chrome-extension`):
 * pairing, the extension's WebSocket, and the shares of tabs.
 *
 * Auth: the hub trusts the tailnet for its API, but an extension must be
 * paired. Settings → Browser extension makes a code (8 letters, 10
 * minutes, 5 tries). The user types it in the extension, which sends it in
 * its first message; the hub answers with a token and keeps only a hash of
 * it (`<data>/browser-extensions.json`). Each later connection starts with
 * the token. A connection without a known token is refused and closed
 * (code 4401), also on localhost. Removing a paired extension closes its
 * connection.
 *
 * Shares: the user shares a tab with an agent that asked (a request), or
 * with the next agent that asks. The hub then links the tab to the agent's
 * machine (`user-tab.ts`): in the process for this machine, or over the
 * SSH socket of a remote machine (only the hub dials). Playwright runs on
 * the agent's machine; the hub only relays CDP messages.
 *
 * Messages: see `apps/chrome-extension/src/protocol.ts`.
 */
import {
  createHash,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from "node:crypto"
import { readFileSync, writeFileSync } from "node:fs"
import type { IncomingMessage } from "node:http"
import { join } from "node:path"
import type { Duplex } from "node:stream"

import { WebSocketServer, type WebSocket } from "ws"

import { conflict } from "../http.ts"
import {
  RemoteTabs,
  secureTransport,
  stale,
  type RemoteAction,
  type RemoteResult,
} from "./remote-tabs.ts"
import type { MachineManager } from "../machines/manager.ts"
import { LOCAL_MACHINE_ID, openUpgrade, TunnelError } from "./preview-tunnel.ts"
import {
  linkPair,
  socketLink,
  USER_TAB_FEATURE,
  USER_TAB_PROTOCOL,
  type LinkMessage,
  type TabInfo,
  type UserTabLink,
  type UserTabRequest,
  type UserTabs,
} from "./user-tab.ts"

export const EXTENSION_PATH = "/api/browser/extension"
/** The close code for a connection without a known token. */
export const CLOSE_UNPAIRED = 4401
const CODE_TTL_MS = 10 * 60_000
const CODE_TRIES = 5
const HELLO_TIMEOUT_MS = 10_000
/** No 0/O, 1/I/L: easy to read and type. */
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"

/** An agent that asked for a tab, on any machine of the hub. */
export type TabRequest = {
  machineId: string
  machineLabel: string
  conversationId: number
  agentId: string
  title: string
  reason: string
  at: number
}

type RequestKey = { machineId: string; conversationId: number }

type ExtensionMessage =
  | { type: "hello"; token: string; name: string; version: string }
  | { type: "pair"; code: string; name: string; version: string }
  | {
      type: "share"
      shareId: string
      tab: TabInfo
      target: (RequestKey & { at?: number }) | null
      remoteId?: string
    }
  | { type: "remote-tabs-status"; enabled: boolean }
  | RemoteResult
  | { type: "unshare"; shareId: string; reason: string }
  | { type: "tab"; shareId: string; tab: TabInfo }
  | { type: "cdp"; shareId: string; message: Record<string, unknown> }
  | { type: "ping" }

type PairedExtension = {
  id: string
  name: string
  /** sha256 of the token, hex. */
  tokenHash: string
  createdAt: number
  lastSeenAt?: number
}

function hash(token: string) {
  return createHash("sha256").update(token).digest("hex")
}

/** The paired extensions, in a file of the hub. */
export class ExtensionPairings {
  readonly #file: string
  #extensions: PairedExtension[]
  #code: { code: string; expiresAt: number; tries: number } | undefined
  readonly #now: () => number

  constructor(dataDir: string, now: () => number = Date.now) {
    this.#file = join(dataDir, "browser-extensions.json")
    this.#now = now
    this.#extensions = this.#read()
  }

  #read(): PairedExtension[] {
    try {
      const value = JSON.parse(readFileSync(this.#file, "utf8")) as {
        extensions?: unknown
      }
      return Array.isArray(value.extensions)
        ? (value.extensions as PairedExtension[]).filter(
            (entry) =>
              typeof entry?.id === "string" &&
              typeof entry.tokenHash === "string"
          )
        : []
    } catch {
      return []
    }
  }

  #write() {
    writeFileSync(
      this.#file,
      `${JSON.stringify({ extensions: this.#extensions }, null, 2)}\n`,
      { mode: 0o600 }
    )
  }

  list() {
    return this.#extensions.map(({ tokenHash: _hash, ...entry }) => entry)
  }

  /** A new pairing code. It replaces the code before it. */
  createCode() {
    const bytes = randomBytes(8)
    const code = [...bytes]
      .map((byte) => CODE_ALPHABET[byte % CODE_ALPHABET.length])
      .join("")
    this.#code = { code, expiresAt: this.#now() + CODE_TTL_MS, tries: 0 }
    return { code, expiresAt: this.#code.expiresAt }
  }

  /** Pair with a code: returns the new extension and its token. */
  pair(code: string, name: string) {
    const current = this.#code
    if (!current || current.expiresAt < this.#now())
      throw new Error(
        "The pairing code expired. Make a new one in Smith: Settings → Browser extension."
      )
    const given = code.replace(/[\s-]/g, "").toUpperCase()
    const same =
      given.length === current.code.length &&
      timingSafeEqual(Buffer.from(given), Buffer.from(current.code))
    if (!same) {
      current.tries += 1
      if (current.tries >= CODE_TRIES) this.#code = undefined
      throw new Error("The pairing code is not correct.")
    }
    this.#code = undefined
    const token = randomBytes(32).toString("base64url")
    const extension: PairedExtension = {
      id: randomUUID(),
      name: name.trim().slice(0, 64) || "Chrome",
      tokenHash: hash(token),
      createdAt: this.#now(),
    }
    this.#extensions.push(extension)
    this.#write()
    return { id: extension.id, name: extension.name, token }
  }

  /** The extension of a token. */
  verify(token: string) {
    if (!token) return undefined
    const wanted = Buffer.from(hash(token), "hex")
    return this.#extensions.find((entry) =>
      timingSafeEqual(Buffer.from(entry.tokenHash, "hex"), wanted)
    )
  }

  /** Note a connection, and the name the extension gave. */
  seen(id: string, name: string) {
    const entry = this.#extensions.find((item) => item.id === id)
    if (!entry) return
    entry.lastSeenAt = this.#now()
    if (name.trim()) entry.name = name.trim().slice(0, 64)
    this.#write()
  }

  remove(id: string) {
    const before = this.#extensions.length
    this.#extensions = this.#extensions.filter((entry) => entry.id !== id)
    if (this.#extensions.length === before) return false
    this.#write()
    return true
  }
}

type Connection = {
  socket: WebSocket
  extensionId?: string
  name: string
  shares: Map<string, Share>
  remote: RemoteTabs
  secure: boolean
}

type Share = {
  shareId: string
  connection: Connection
  tab: TabInfo
  /** The agent that the share waits for; null: the next one. */
  target: RequestKey | null
  /** The agent that drives the tab. */
  agent?: TabRequest
  link?: UserTabLink
  binding?: boolean
  remote?: boolean
  pending?: ReturnType<RemoteTabs["claim"]>
  cancelOpen?: () => void
}

type Machines = Pick<
  MachineManager,
  "get" | "list" | "onRemoteEvent" | "subscribe"
>

/** The hub: extension connections, the requests of all machines, shares. */
export class BrowserExtensionHub {
  readonly pairings: ExtensionPairings
  readonly #local: UserTabs
  readonly #localLabel: () => string
  readonly #machines: Machines | undefined
  readonly #sockets = new WebSocketServer({
    noServer: true,
    perMessageDeflate: false,
    maxPayload: 256 * 1024 * 1024,
  })
  readonly #connections = new Set<Connection>()
  /** The requests of remote machines, from their events. */
  readonly #remote = new Map<string, TabRequest[]>()
  /** Requests that a share is linking to now. */
  readonly #binding = new Set<string>()
  readonly #stops: Array<() => void> = []

  constructor(options: {
    dataDir: string
    local: UserTabs
    /** The hub's own label now (`machines/local-label.ts`). */
    localLabel: () => string
    machines?: Machines
    now?: () => number
  }) {
    this.pairings = new ExtensionPairings(options.dataDir, options.now)
    this.#local = options.local
    this.#localLabel = options.localLabel
    this.#machines = options.machines
    this.#stops.push(options.local.onRequests(() => this.#requestsChanged()))
    if (options.machines) {
      this.#stops.push(
        options.machines.onRemoteEvent(({ machine, payload }) => {
          if (payload.type !== "user_tab_requests") return
          this.#setRemote(machine.id, machine.label, payload.requests)
        })
      )
      // A machine that comes online: ask for its requests.
      const seen = new Set<string>()
      this.#stops.push(
        options.machines.subscribe(() => {
          for (const info of options.machines!.list()) {
            const online = info.state === "online"
            if (online && !seen.has(info.id)) {
              seen.add(info.id)
              void this.refresh(info.id)
            } else if (!online && seen.has(info.id)) {
              seen.delete(info.id)
              if (this.#remote.delete(info.id)) this.#requestsChanged()
            }
          }
        })
      )
    }
  }

  #setRemote(machineId: string, label: string, value: unknown) {
    const requests = Array.isArray(value)
      ? value.flatMap((entry): TabRequest[] => {
          const item = entry as Partial<UserTabRequest>
          if (
            typeof item?.conversationId !== "number" ||
            typeof item.agentId !== "string"
          )
            return []
          return [
            {
              machineId,
              machineLabel: label,
              conversationId: item.conversationId,
              agentId: item.agentId,
              title: typeof item.title === "string" ? item.title : item.agentId,
              reason: typeof item.reason === "string" ? item.reason : "",
              at: typeof item.at === "number" ? item.at : 0,
            },
          ]
        })
      : []
    this.#remote.set(machineId, requests)
    this.#requestsChanged()
  }

  /** Ask a remote machine for its requests (or all online machines). */
  async refresh(machineId?: string) {
    const machines = this.#machines
    if (!machines) return
    const ids = machineId
      ? [machineId]
      : machines
          .list()
          .filter((info) => info.state === "online")
          .map((info) => info.id)
    await Promise.all(
      ids.map(async (id) => {
        const connection = machines.get(id)
        if (!connection?.online) return
        if (!connection.info().features?.includes(USER_TAB_FEATURE)) return
        const previous = this.#remote.get(id)
        try {
          const answer = (await connection.request(
            "GET",
            "/api/browser/user-tab/requests",
            { timeoutMs: 10_000 }
          )) as { requests?: unknown }
          // An event or a successful bind can supersede this snapshot.
          if (connection.online && this.#remote.get(id) === previous)
            this.#setRemote(id, connection.profile.label, answer.requests)
        } catch {
          // The machine's next event brings them.
        }
      })
    )
  }

  /** The agents that wait for a tab, on all machines, oldest first. */
  requests(): TabRequest[] {
    const local = this.#local.requests().map((request) => ({
      machineId: LOCAL_MACHINE_ID,
      machineLabel: this.#localLabel(),
      ...request,
    }))
    return [...local, ...[...this.#remote.values()].flat()].sort(
      (left, right) => left.at - right.at
    )
  }

  #requestsChanged() {
    const requests = this.requests()
    for (const connection of this.#connections)
      if (connection.extensionId)
        this.#send(connection, { type: "requests", requests })
    this.#matchWaitingShares(requests)
  }

  /** Give the shares for "any agent" to the agents that wait. */
  #matchWaitingShares(requests: TabRequest[]) {
    const free = requests.filter(
      (request) => !this.#binding.has(keyOf(request))
    )
    for (const connection of this.#connections)
      for (const share of connection.shares.values()) {
        if (share.link || share.binding || share.target !== null) continue
        const request = free.shift()
        if (!request) return
        void this.#bind(share, request)
      }
  }

  #current(request: TabRequest) {
    return (
      !this.#binding.has(keyOf(request)) &&
      this.requests().some(
        (entry) =>
          keyOf(entry) === keyOf(request) &&
          entry.agentId === request.agentId &&
          entry.at === request.at
      )
    )
  }

  remoteTabs(action: RemoteAction, signal: AbortSignal) {
    const available = [...this.#connections].filter(
      (connection) =>
        connection.extensionId === action.extensionId &&
        connection.remote.enabled &&
        connection.socket.readyState === connection.socket.OPEN
    )
    const [connection] = available
    if (!connection || available.length !== 1)
      throw conflict(
        "Connect one Chrome extension with remote tab sharing enabled over HTTPS or localhost."
      )
    let request: TabRequest | undefined
    if (action.action !== "pair") {
      request = this.requests().find(
        (entry) =>
          entry.machineId === action.machineId &&
          entry.agentId === action.agentId
      )
      if (
        !request ||
        !Number.isSafeInteger(request.at) ||
        request.at <= 0 ||
        this.#binding.has(keyOf(request)) ||
        (action.action === "share" && request.at !== action.at)
      )
        throw stale()
    }
    return connection.remote.send(action, request, connection.socket, signal)
  }

  /** The state for Settings → Browser extension. */
  status() {
    const connected = new Map<string, Connection[]>()
    for (const connection of this.#connections)
      if (connection.extensionId)
        connected.set(connection.extensionId, [
          ...(connected.get(connection.extensionId) ?? []),
          connection,
        ])
    return {
      extensions: this.pairings.list().map((entry) => ({
        ...entry,
        connected: connected.has(entry.id),
        remoteTabs:
          connected
            .get(entry.id)
            ?.some((connection) => connection.remote.enabled) ?? false,
      })),
      shares: [...this.#connections].flatMap((connection) =>
        [...connection.shares.values()].map((share) => ({
          extensionId: connection.extensionId ?? "",
          extensionName: connection.name,
          tab: share.remote
            ? { title: share.tab.title, url: webOrigin(share.tab.url) }
            : share.tab,
          ...(share.agent
            ? {
                agent: {
                  machineId: share.agent.machineId,
                  machineLabel: share.agent.machineLabel,
                  agentId: share.agent.agentId,
                  title: share.agent.title,
                },
              }
            : {}),
        }))
      ),
      requests: this.requests(),
    }
  }

  /** Remove a paired extension and close its connections. */
  remove(id: string) {
    const removed = this.pairings.remove(id)
    for (const connection of this.#connections)
      if (connection.extensionId === id) {
        this.#disableRemote(connection)
        connection.socket.close(CLOSE_UNPAIRED, "This extension was removed")
      }
    return removed
  }

  /**
   * The extension's upgrade to `/api/browser/extension`. False when the
   * request is not one. The caller checks the Host first.
   */
  upgrade(request: IncomingMessage, socket: Duplex, head: Buffer) {
    const url = new URL(request.url ?? "/", "http://localhost")
    if (url.pathname !== EXTENSION_PATH) return false
    this.#sockets.handleUpgrade(request, socket, head, (websocket) =>
      this.#run(websocket, secureTransport(request))
    )
    return true
  }

  #send(connection: Connection, message: Record<string, unknown>) {
    if (connection.socket.readyState === connection.socket.OPEN)
      connection.socket.send(JSON.stringify(message))
  }

  #disableRemote(connection: Connection) {
    connection.remote.disable()
    for (const share of connection.shares.values())
      if (share.remote) this.#endShare(share, "Remote tab sharing stopped.")
  }

  #run(socket: WebSocket, secure: boolean) {
    const connection: Connection = {
      socket,
      name: "",
      shares: new Map(),
      secure,
      remote: new RemoteTabs(),
    }
    this.#connections.add(connection)
    socket.on("error", () => socket.terminate())
    const hello = setTimeout(() => {
      if (!connection.extensionId)
        socket.close(CLOSE_UNPAIRED, "No token in time")
    }, HELLO_TIMEOUT_MS)
    hello.unref()
    socket.on("message", (data) => {
      let message: ExtensionMessage
      try {
        message = JSON.parse(
          (Array.isArray(data)
            ? Buffer.concat(data)
            : Buffer.from(data as ArrayBuffer)
          ).toString("utf8")
        ) as ExtensionMessage
      } catch {
        socket.close(1003, "Not JSON")
        return
      }
      try {
        if (socket.readyState === socket.OPEN)
          this.#onMessage(connection, message)
      } catch {
        console.warn("[smith] browser extension message failed")
      }
    })
    socket.once("close", () => {
      clearTimeout(hello)
      this.#connections.delete(connection)
      this.#disableRemote(connection)
      for (const share of connection.shares.values())
        share.link?.close("The Chrome extension disconnected")
      connection.shares.clear()
    })
  }

  #welcome(connection: Connection, id: string, name: string) {
    connection.extensionId = id
    connection.name = name
    this.pairings.seen(id, name)
    this.#send(connection, { type: "welcome", extensionId: id, name })
    this.#send(connection, { type: "requests", requests: this.requests() })
    void this.refresh()
  }

  #onMessage(connection: Connection, message: ExtensionMessage) {
    if (!connection.extensionId) {
      const refuse = (reason: string) => {
        this.#send(connection, { type: "refused", reason })
        connection.socket.close(CLOSE_UNPAIRED, reason.slice(0, 120))
      }
      if (message.type === "hello") {
        const paired = this.pairings.verify(String(message.token ?? ""))
        if (!paired) {
          refuse("This extension is not paired with this hub. Pair it again.")
          return
        }
        this.#welcome(
          connection,
          paired.id,
          String(message.name ?? paired.name)
        )
        return
      }
      if (message.type === "pair") {
        let paired: ReturnType<ExtensionPairings["pair"]>
        try {
          paired = this.pairings.pair(
            String(message.code ?? ""),
            String(message.name ?? "")
          )
        } catch (error) {
          refuse(error instanceof Error ? error.message : String(error))
          return
        }
        this.#send(connection, {
          type: "paired",
          extensionId: paired.id,
          token: paired.token,
        })
        this.#welcome(connection, paired.id, paired.name)
        return
      }
      refuse("Send a token first.")
      return
    }
    switch (message.type) {
      case "ping":
        this.#send(connection, { type: "pong" })
        return
      case "remote-tabs-status":
        if (connection.secure && message.enabled === true)
          connection.remote.enabled = true
        else this.#disableRemote(connection)
        return
      case "remote-tabs-result":
        connection.remote.result(message, (request) => this.#current(request))
        return
      case "share": {
        const remote =
          message.remoteId !== undefined
            ? connection.remote.claim(message.remoteId, message.target)
            : undefined
        if (
          typeof message.shareId !== "string" ||
          !message.shareId ||
          connection.shares.has(message.shareId)
        ) {
          remote?.fail(conflict("Invalid or duplicate share."))
          return
        }
        if (
          (message.remoteId !== undefined ||
            message.target?.at !== undefined) &&
          !remote
        ) {
          this.#send(connection, {
            type: "ended",
            shareId: message.shareId,
            reason: "Remote tab request expired.",
          })
          return
        }
        const share: Share = {
          shareId: message.shareId,
          ...(remote ? { remote: true, pending: remote } : {}),
          connection,
          tab: cleanTab(message.tab),
          target: message.target
            ? {
                machineId: String(message.target.machineId),
                conversationId: Number(message.target.conversationId),
              }
            : null,
        }
        connection.shares.set(share.shareId, share)
        if (remote) {
          remote.cancel = () =>
            this.#endShare(share, "Remote tab request cancelled.")
          if (
            !remote.request ||
            !this.#current(remote.request) ||
            !webOrigin(share.tab.url)
          ) {
            remote.fail(stale())
            return
          }
          void this.#bind(share, remote.request)
          return
        }
        if (share.target) {
          const target = share.target
          const request =
            this.requests().find((entry) => keyOf(entry) === keyOf(target)) ??
            undefined
          if (!request || this.#binding.has(keyOf(target))) {
            this.#endShare(share, "This agent does not wait for a tab now.")
            return
          }
          void this.#bind(share, request)
        } else this.#matchWaitingShares(this.requests())
        return
      }
      case "unshare": {
        const share = connection.shares.get(message.shareId)
        if (!share) return
        connection.shares.delete(share.shareId)
        share.pending?.fail(conflict("Chrome stopped sharing the tab."))
        share.cancelOpen?.()
        share.link?.close(
          typeof message.reason === "string" && message.reason
            ? message.reason
            : "The user stopped sharing the tab"
        )
        return
      }
      case "tab": {
        const share = connection.shares.get(message.shareId)
        if (!share) return
        share.tab = cleanTab(message.tab)
        share.link?.send({ type: "tab", tab: share.tab })
        return
      }
      case "cdp": {
        const share = connection.shares.get(message.shareId)
        if (
          share?.link &&
          message.message &&
          typeof message.message === "object"
        )
          share.link.send({ type: "cdp", message: message.message })
        return
      }
    }
  }

  #endShare(share: Share, reason: string) {
    if (share.connection.shares.get(share.shareId) !== share) return
    share.connection.shares.delete(share.shareId)
    share.pending?.fail(
      conflict(
        "Could not attach the tab. Refresh the request and check that Smith is up to date on the agent’s machine."
      )
    )
    share.cancelOpen?.()
    share.link?.close(reason)
    this.#send(share.connection, {
      type: "ended",
      shareId: share.shareId,
      reason,
    })
  }

  /** Link a share to an agent that waits. */
  async #bind(share: Share, request: TabRequest) {
    const key = keyOf(request)
    share.binding = true
    this.#binding.add(key)
    let link: UserTabLink
    try {
      link = await this.#open(request, share)
    } catch (error) {
      share.binding = false
      this.#binding.delete(key)
      this.#endShare(
        share,
        error instanceof Error ? error.message : String(error)
      )
      return
    } finally {
      delete share.cancelOpen
      this.#binding.delete(key)
    }
    share.binding = false
    // The user stopped the share, or the extension left, meanwhile.
    if (share.connection.shares.get(share.shareId) !== share) {
      link.close("The user stopped sharing the tab")
      return
    }
    if (link.closed) {
      this.#endShare(share, "The tab connection closed.")
      return
    }
    share.link = link
    share.agent = request
    // The machine's event comes later: the request is taken now.
    const remote = this.#remote.get(request.machineId)
    if (remote)
      this.#remote.set(
        request.machineId,
        remote.filter(
          (entry) => keyOf(entry) !== key || entry.at !== request.at
        )
      )
    link.onMessage((message: LinkMessage) => {
      if (message.type === "cdp")
        this.#send(share.connection, {
          type: "cdp",
          shareId: share.shareId,
          message: message.message,
        })
    })
    link.onClose((reason) => this.#endShare(share, reason))
    this.#send(share.connection, {
      type: "bound",
      shareId: share.shareId,
      agent: {
        machineId: request.machineId,
        machineLabel: request.machineLabel,
        conversationId: request.conversationId,
        agentId: request.agentId,
        title: request.title,
      },
    })
    share.pending?.finish({ ok: true })
    delete share.pending
    this.#requestsChanged()
  }

  /** The link to the agent's machine. */
  async #open(request: TabRequest, share: Share): Promise<UserTabLink> {
    const { tab } = share
    if (request.machineId === LOCAL_MACHINE_ID) {
      const [hubEnd, agentEnd] = linkPair()
      this.#local.attach(request.conversationId, agentEnd, tab, request.at)
      return hubEnd
    }
    const connection = this.#machines?.get(request.machineId)
    if (!connection) throw new Error(`Unknown machine: ${request.machineId}`)
    if (!connection.online)
      throw new Error(`${connection.profile.label} is ${connection.state}.`)
    const update = `Update Smith on ${connection.profile.label} to share a tab with its agents.`
    if (!connection.info().features?.includes(USER_TAB_FEATURE))
      throw new Error(update)
    const query = new URLSearchParams({
      conversation: String(request.conversationId),
      title: tab.title,
      url: tab.url,
    })
    try {
      if (share.remote) query.set("at", String(request.at))
      const path = share.remote ? "attach-exact" : "attach"
      const socket = await openUpgrade(
        () => {
          const stream = connection.socket()
          share.cancelOpen = () => stream.destroy(new Error("Share cancelled"))
          return stream
        },
        {
          path: `/api/browser/user-tab/${path}?${query.toString()}`,
          protocol: USER_TAB_PROTOCOL,
          missing: update,
        }
      )
      const link = socketLink(socket)
      socket.resume()
      return link
    } catch (error) {
      if (error instanceof TunnelError && error.status === 409)
        throw new Error("This agent does not wait for a tab now.")
      throw error
    } finally {
      // The machine's list changed: ask again.
      void this.refresh(request.machineId)
    }
  }

  close() {
    for (const stop of this.#stops.splice(0)) stop()
    for (const connection of this.#connections) connection.socket.terminate()
    this.#connections.clear()
  }
}

function keyOf(request: RequestKey) {
  return `${request.machineId}:${request.conversationId}`
}

function webOrigin(value: string) {
  if (!URL.canParse(value)) return ""
  const url = new URL(value)
  return url.protocol === "http:" || url.protocol === "https:" ? url.origin : ""
}

function cleanTab(value: unknown): TabInfo {
  const tab = (value ?? {}) as { title?: unknown; url?: unknown }
  return {
    title: typeof tab.title === "string" ? tab.title.slice(0, 300) : "",
    url: typeof tab.url === "string" ? tab.url.slice(0, 2000) : "",
  }
}
