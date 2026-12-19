/**
 * The connection of the extension to the Smith hub: one WebSocket that
 * reconnects, the pairing, and the shared tabs.
 *
 * Each shared tab is a share. A share waits for an agent (`target` null:
 * the next agent that asks), or goes at once to an agent that asked. When
 * the hub says `bound`, a `TabSession` relays CDP for the tab. The share
 * ends when the user stops it, closes the tab or Chrome's debugging bar,
 * or when Smith ends it (Stop in the web, or the agent let go).
 *
 * Chrome is behind `DebuggerApi` and `SocketFactory`, so tests run this
 * file in Node.
 */
import {
  CLOSE_UNPAIRED,
  hubSocketUrl,
  type AgentRef,
  type ExtensionMessage,
  type HubMessage,
  type RequestKey,
  type RemoteRequest,
  type RemoteTarget,
  type TabInfo,
  type TabRequest,
} from "./protocol.ts"
import {
  isDebuggableUrl,
  TabSession,
  type CdpCommand,
  type DebuggerApi,
} from "./tab-session.ts"
import {
  RemoteTabs,
  allowedSite,
  remoteInfo,
  deviceHash,
  secureHub,
  sameRequest,
  type RemoteApi,
} from "./remote-tabs.ts"

/** The part of the browser `WebSocket` that this file uses. */
export interface SocketLike {
  readonly readyState: number
  send(data: string): void
  close(code?: number, reason?: string): void
  onopen: ((event: unknown) => void) | null
  onmessage: ((event: { data: unknown }) => void) | null
  onclose: ((event: { code: number; reason: string }) => void) | null
  onerror: ((event: unknown) => void) | null
}

export type SocketFactory = (url: string) => SocketLike

export type StoredConfig = {
  hubUrl?: string
  token?: string
  extensionId?: string
  /** Absent: off. Otherwise SHA-256 hashes of paired device tokens. */
  remoteDevices?: string[]
  name?: string
}

export interface ConfigStore {
  get(): Promise<StoredConfig>
  set(config: StoredConfig): Promise<void>
}

export type ConnectionState =
  | "unconfigured"
  | "connecting"
  | "connected"
  | "unpaired"
  | "offline"

export type ShareStatus = {
  shareId: string
  tabId: number
  tab: TabInfo
  /** The agent that drives the tab. */
  agent?: AgentRef
  /** The agent that the tab waits for; null: any agent. */
  waitingFor?: RequestKey | null
}

export type ClientStatus = {
  state: ConnectionState
  hubUrl?: string
  name?: string
  error?: string
  remoteEnabled: boolean
  remoteCount: number
  codeExpires?: number
  requests: TabRequest[]
  shares: ShareStatus[]
  /** Why the last share ended. */
  notice?: string
}

type Share = ShareStatus & {
  session?: TabSession
  endedByHub?: boolean
  remote?: RemoteTarget
  deadline?: ReturnType<typeof setTimeout>
}

const OPEN = 1
const BACKOFF_MS = [1000, 2000, 5000, 10_000, 30_000]
const PING_MS = 20_000

type ClientApi = DebuggerApi &
  Partial<RemoteApi> & {
    waitingBadge(tabId: number, on: boolean): void
  }

function supportsRemote(api: ClientApi): api is ClientApi & RemoteApi {
  return Boolean(api.queryTabs && api.getTab && api.documentId)
}

export class HubClient {
  readonly #remote = new RemoteTabs()
  readonly #api: ClientApi
  readonly #store: ConfigStore
  readonly #openSocket: SocketFactory
  readonly #userAgent: string
  readonly #version: string
  readonly #listeners = new Set<(status: ClientStatus) => void>()
  readonly #shares = new Map<string, Share>()
  #socket: SocketLike | undefined
  #state: ConnectionState = "unconfigured"
  #config: StoredConfig = {}
  #error: string | undefined
  #notice: string | undefined
  #requests: TabRequest[] = []
  #failures = 0
  #retry: ReturnType<typeof setTimeout> | undefined
  #ping: ReturnType<typeof setInterval> | undefined
  #pairing:
    | { code: string; resolve: () => void; reject: (error: Error) => void }
    | undefined
  #nextShare = 1
  #stopped = false

  constructor(options: {
    api: ClientApi
    store: ConfigStore
    openSocket: SocketFactory
    userAgent?: string
    version?: string
  }) {
    this.#api = options.api
    this.#store = options.store
    this.#openSocket = options.openSocket
    this.#userAgent = options.userAgent ?? ""
    this.#version = options.version ?? "0"
  }

  /** Read the stored hub and token, and connect when there are both. */
  async start() {
    this.#config = await this.#store.get()
    if (this.#config.hubUrl && this.#config.token) this.#connect()
    else this.#setState("unconfigured")
  }

  status(): ClientStatus {
    return {
      state: this.#state,
      remoteEnabled: Boolean(this.#config.remoteDevices),
      remoteCount: this.#config.remoteDevices?.length ?? 0,
      codeExpires: this.#remote.expires,
      ...(this.#config.hubUrl ? { hubUrl: this.#config.hubUrl } : {}),
      ...(this.#config.name ? { name: this.#config.name } : {}),
      ...(this.#error ? { error: this.#error } : {}),
      ...(this.#notice ? { notice: this.#notice } : {}),
      requests: this.#requests,
      shares: [...this.#shares.values()].map(
        ({ shareId, tabId, tab, agent, waitingFor }) => ({
          shareId,
          tabId,
          tab,
          ...(agent ? { agent } : {}),
          ...(waitingFor !== undefined ? { waitingFor } : {}),
        })
      ),
    }
  }

  subscribe(listener: (status: ClientStatus) => void) {
    this.#listeners.add(listener)
    return () => {
      this.#listeners.delete(listener)
    }
  }

  #changed() {
    const status = this.status()
    for (const listener of this.#listeners) listener(status)
  }

  #setState(state: ConnectionState, error?: string) {
    this.#state = state
    this.#error = error
    this.#changed()
  }

  /**
   * Pair with a hub: the code comes from Settings → Browser extension.
   * Resolves when the hub gave a token.
   */
  pair(hubUrl: string, code: string, name: string) {
    this.#pairing?.reject(new Error("Another pairing started"))
    this.#closeSocket()
    this.#config = { hubUrl, name }
    return new Promise<void>((resolve, reject) => {
      this.#pairing = {
        code: code.trim().toUpperCase(),
        resolve,
        reject,
      }
      this.#connect()
    })
  }

  /** Forget the hub and its token. */
  async forget() {
    this.#closeSocket()
    this.#config = {}
    await this.#store.set({})
    this.#setState("unconfigured")
  }

  /** Close the connection and do not connect again. */
  stop() {
    this.#stopped = true
    this.#closeSocket()
  }

  /** Connect again now, for example from the options page. */
  reconnect() {
    if (!this.#config.hubUrl || !this.#config.token) return
    this.#failures = 0
    this.#closeSocket()
    this.#connect()
  }

  #connect() {
    if (this.#retry) clearTimeout(this.#retry)
    this.#retry = undefined
    const hubUrl = this.#config.hubUrl
    if (!hubUrl) return
    let socket: SocketLike
    try {
      socket = this.#openSocket(hubSocketUrl(hubUrl))
    } catch (error) {
      this.#failed(error instanceof Error ? error.message : String(error))
      return
    }
    this.#socket = socket
    // A socket for a pairing: its end never unpairs the stored hub.
    const forPairing = Boolean(this.#pairing)
    this.#setState("connecting")
    socket.onopen = () => {
      if (this.#socket !== socket) return
      const pairing = this.#pairing
      const name = this.#config.name ?? "Chrome"
      if (pairing)
        this.#send({
          type: "pair",
          code: pairing.code,
          name,
          version: this.#version,
        })
      else
        this.#send({
          type: "hello",
          token: this.#config.token ?? "",
          name,
          version: this.#version,
        })
    }
    socket.onmessage = (event) => {
      if (this.#socket !== socket) return
      let message: HubMessage
      try {
        message = JSON.parse(String(event.data)) as HubMessage
      } catch {
        return
      }
      void this.#onMessage(message)
    }
    socket.onclose = (event) => {
      if (this.#socket !== socket) return
      this.#socket = undefined
      this.#lost(event.code, event.reason, forPairing)
    }
    socket.onerror = () => undefined
  }

  #send(message: ExtensionMessage) {
    const socket = this.#socket
    if (socket && socket.readyState === OPEN)
      socket.send(JSON.stringify(message))
  }

  #announceRemote() {
    if (this.#state === "connected")
      this.#send({
        type: "remote-tabs-status",
        enabled: Boolean(this.#config.remoteDevices),
      })
    this.#changed()
  }

  async setRemoteEnabled(enabled: boolean) {
    if (enabled) {
      if (!supportsRemote(this.#api))
        throw new Error("Remote tab sharing is unavailable.")
      if (
        !this.#config.token ||
        !this.#config.hubUrl ||
        this.#state !== "connected"
      )
        throw new Error("Connect to your hub first.")
      if (!secureHub(this.#config.hubUrl))
        throw new Error(
          "Remote tab sharing needs an HTTPS or loopback hub URL."
        )
      if (this.#config.remoteDevices) return
      this.#config.remoteDevices = []
    } else {
      delete this.#config.remoteDevices
      this.#remote.reset()
      for (const share of this.#shares.values())
        if (share.remote)
          this.unshare(share.tabId, "Remote tab sharing was turned off")
    }
    this.#announceRemote()
    await this.#store.set(this.#config)
  }

  generateCode() {
    if (!this.#config.remoteDevices || this.#state !== "connected")
      throw new Error(
        "Connect to your hub and turn on Remote tab sharing first."
      )
    const code = this.#remote.generate()
    this.#changed()
    return code
  }

  #busy = (id: number) =>
    Boolean(this.shareOf(id)) ||
    this.#sessions().some((session) => session.owns(id))

  async #remoteRequest(message: RemoteRequest) {
    const { id, action, target } = message
    if (typeof id !== "string" || !id) return
    const socket = this.#socket
    const devices = this.#config.remoteDevices
    const hub = this.#config.hubUrl
    const failed = (error: string) => {
      if (socket === this.#socket)
        this.#send({ type: "remote-tabs-result", id, error })
    }
    if (
      !devices ||
      !hub ||
      this.#state !== "connected" ||
      !secureHub(hub) ||
      !supportsRemote(this.#api)
    )
      return failed("Remote tab sharing is off.")
    const active = () =>
      this.#socket === socket && this.#config.remoteDevices === devices
    try {
      const owner = await deviceHash(message.token)
      if (!active() || !owner) return failed("Pair this device again.")
      if (action === "pair") {
        const accepted = this.#remote.consume(message.code)
        this.#changed()
        if (!accepted)
          return failed("Incorrect or expired code. Check Options in Chrome.")
        if (!devices.includes(owner)) {
          devices.push(owner)
          try {
            await this.#store.set(this.#config)
          } catch {
            devices.splice(devices.indexOf(owner), 1)
            return failed("Chrome could not save the device.")
          }
        }
        if (!active()) return failed("Device pairing canceled.")
        this.#changed()
        this.#send({ type: "remote-tabs-result", id })
        return
      }
      if (!devices.includes(owner))
        return failed("Pair this device in Chrome first.")
      if (!target) return failed("Missing tab request.")
      const current = () =>
        active() &&
        devices.includes(owner) &&
        this.#requests.some((request) => sameRequest(request, target))
      if (!current()) return failed("This agent is no longer asking for a tab.")
      if (action === "list") {
        const tabs = await this.#remote.list(
          this.#api,
          owner,
          target,
          hub,
          current,
          this.#busy
        )
        if (current()) this.#send({ type: "remote-tabs-result", id, tabs })
        else failed("This request expired. Refresh the list.")
      } else if (action === "share" && message.tabId) {
        await this.#remote.attach(
          this.#api,
          owner,
          target,
          hub,
          message.tabId,
          current,
          this.#busy,
          (tab) => this.#offer(tab, target, id)
        )
      } else failed("Invalid tab request.")
    } catch {
      // Chrome errors can contain URLs, titles or internal IDs.
      failed(
        "The tab changed or is unavailable. Refresh the list or share from Chrome."
      )
    }
  }

  async #onMessage(message: HubMessage) {
    switch (message.type) {
      case "remote-tabs":
        return this.#remoteRequest(message)
      case "paired": {
        if (!this.#pairing) return
        const pairing = this.#pairing
        this.#config = {
          ...this.#config,
          token: message.token,
          extensionId: message.extensionId,
        }
        await this.#store.set(this.#config)
        if (this.#pairing !== pairing) return
        this.#pairing = undefined
        pairing.resolve()
        return
      }
      case "welcome":
        this.#failures = 0
        if (this.#ping) clearInterval(this.#ping)
        // Messages keep the service worker and the connection alive.
        this.#ping = setInterval(() => {
          this.#remote.prune(this.#requests)
          this.#send({ type: "ping" })
        }, PING_MS)
        this.#state = "connected"
        this.#error = undefined
        this.#announceRemote()
        return
      case "refused": {
        // A wrong code keeps the stored pairing: see `#lost`.
        const pairing = this.#pairing
        this.#pairing = undefined
        pairing?.reject(new Error(message.reason))
        this.#error = message.reason
        return
      }
      case "requests":
        this.#requests = message.requests
        this.#remote.prune(this.#requests)
        this.#changed()
        return
      case "bound":
        this.#bind(message.shareId, message.agent)
        return
      case "ended": {
        const share = this.#shares.get(message.shareId)
        if (!share) return
        share.endedByHub = true
        if (share.session) share.session.end(message.reason)
        else this.#drop(share, message.reason)
        return
      }
      case "cdp":
        this.#cdp(message.shareId, message.message)
        return
      case "pong":
        return
    }
  }

  #cdp(shareId: string, command: CdpCommand) {
    const session = this.#shares.get(shareId)?.session
    if (session) {
      void session.handle(command)
      return
    }
    this.#send({
      type: "cdp",
      shareId,
      message: {
        id: command.id,
        ...(command.sessionId ? { sessionId: command.sessionId } : {}),
        error: { message: "The tab is not shared" },
      },
    })
  }

  #bind(shareId: string, agent: AgentRef) {
    const share = this.#shares.get(shareId)
    if (!share || share.session) return
    if (
      share.remote &&
      (share.remote.machineId !== agent.machineId ||
        share.remote.conversationId !== agent.conversationId)
    ) {
      this.#drop(share, "Unexpected agent for remote tab")
      return
    }
    clearTimeout(share.deadline)
    share.agent = agent
    delete share.waitingFor
    this.#api.waitingBadge(share.tabId, false)
    share.session = new TabSession({
      tabId: share.tabId,
      api: this.#api,
      alreadyAttached: Boolean(share.remote),
      userAgent: this.#userAgent,
      send: (message) => this.#send({ type: "cdp", shareId, message }),
      onEnd: (reason) => this.#drop(share, reason),
    })
    this.#changed()
  }

  /** Forget a share; tell the hub unless the hub ended it. */
  #drop(share: Share, reason: string) {
    if (this.#shares.get(share.shareId) !== share) return
    this.#shares.delete(share.shareId)
    clearTimeout(share.deadline)
    if (share.remote && !share.session)
      void this.#api.detach(share.tabId).catch(() => undefined)
    this.#api.waitingBadge(share.tabId, false)
    if (!share.endedByHub)
      this.#send({ type: "unshare", shareId: share.shareId, reason })
    this.#notice = reason
    this.#changed()
  }

  /** The connection is gone: so are the shares. */
  #endShares() {
    this.#remote.reset()
    this.#requests = []
    if (this.#ping) clearInterval(this.#ping)
    this.#ping = undefined
    for (const share of [...this.#shares.values()]) {
      share.endedByHub = true
      if (share.session) share.session.end("The connection to Smith closed")
      else this.#drop(share, "The connection to Smith closed")
    }
  }

  #lost(code: number, reason: string, forPairing = false) {
    this.#endShares()
    const pairing = this.#pairing
    this.#pairing = undefined
    pairing?.reject(
      new Error(reason || "Could not reach the hub. Check the URL.")
    )
    if (forPairing && !this.#config.token) {
      // The pairing failed: go back to the stored hub, if there is one.
      void this.#store.get().then((config) => {
        this.#config = config
        if (config.hubUrl && config.token) this.#connect()
        else this.#setState("unconfigured", reason || undefined)
      })
      return
    }
    if (code === CLOSE_UNPAIRED) {
      // The hub forgot this extension: pair again.
      this.#config = { ...this.#config }
      delete this.#config.token
      delete this.#config.remoteDevices
      void this.#store.set(this.#config)
      this.#setState(
        "unpaired",
        reason || "The hub does not know this extension. Pair it again."
      )
      return
    }
    this.#failed(reason || "The connection to the hub closed")
  }

  #failed(error: string) {
    if (this.#stopped) return
    const delay = BACKOFF_MS[Math.min(this.#failures, BACKOFF_MS.length - 1)]!
    this.#failures += 1
    this.#setState("offline", error)
    this.#retry = setTimeout(() => this.#connect(), delay)
  }

  #closeSocket() {
    if (this.#retry) clearTimeout(this.#retry)
    this.#retry = undefined
    const socket = this.#socket
    this.#socket = undefined
    if (socket) {
      socket.close(1000, "closed")
      this.#endShares()
    }
  }

  /** Share a tab, with one agent that asked or with the next one. */
  share(
    tab: { id: number; title: string; url: string },
    target: RequestKey | null
  ) {
    if (this.#state !== "connected")
      throw new Error("The extension is not connected to Smith")
    if (!isDebuggableUrl(tab.url))
      throw new Error("Chrome does not let extensions control this page")
    if (this.#busy(tab.id) || this.#remote.reserved(tab.id))
      throw new Error("This tab is shared already")
    return this.#offer(tab, target)
  }

  #offer(
    tab: TabInfo & { id: number },
    target: RequestKey | RemoteTarget | null,
    remoteId?: string
  ) {
    this.#remote.invalidate(tab.id)
    const shareId = `s${Date.now().toString(36)}${this.#nextShare++}`
    const share: Share = {
      shareId,
      tabId: tab.id,
      tab: remoteId ? remoteInfo(tab) : { title: tab.title, url: tab.url },
      waitingFor: target,
    }
    if (remoteId && target && "at" in target) {
      share.remote = target
      share.deadline = setTimeout(
        () => this.#drop(share, "Remote share timed out"),
        30_000
      )
    }
    this.#shares.set(shareId, share)
    this.#notice = undefined
    this.#api.waitingBadge(tab.id, true)
    this.#send({ type: "share", shareId, tab: share.tab, target, remoteId })
    this.#changed()
    return shareId
  }

  /** Stop sharing a tab. */
  unshare(tabId: number, reason = "The user stopped sharing the tab") {
    const share = this.shareOf(tabId)
    if (!share) return
    if (share.session) share.session.end(reason)
    else this.#drop(share, reason)
  }

  shareOf(tabId: number) {
    return [...this.#shares.values()].find((share) => share.tabId === tabId)
  }

  #sessions() {
    return [...this.#shares.values()].flatMap((share) =>
      share.session ? [share.session] : []
    )
  }

  // The Chrome events, from `background.ts`.

  debuggerEvent(
    source: { tabId?: number; sessionId?: string },
    method: string,
    params?: unknown
  ) {
    for (const session of this.#sessions())
      if (source.tabId !== undefined && session.owns(source.tabId))
        session.debuggerEvent(source, method, params)
  }

  debuggerDetached(tabId: number, reason: string) {
    this.#remote.invalidate(tabId)
    const pending = this.shareOf(tabId)
    if (pending?.remote && !pending.session)
      this.#drop(pending, "Chrome detached the debugger")
    for (const session of this.#sessions())
      session.debuggerDetached(tabId, reason)
  }

  tabCreated(tab: { id?: number; openerTabId?: number }) {
    for (const session of this.#sessions()) session.tabCreated(tab)
  }

  tabRemoved(tabId: number) {
    this.#remote.invalidate(tabId)
    const share = this.shareOf(tabId)
    if (share && !share.session) this.#drop(share, "The user closed the tab")
    for (const session of this.#sessions()) session.tabRemoved(tabId)
  }

  tabNavigating(tabId: number) {
    this.#remote.invalidate(tabId)
    const share = this.shareOf(tabId)
    if (share?.remote && !share.session?.rootReady)
      this.unshare(tabId, "The tab changed before sharing")
  }

  tabUpdated(tabId: number, tab: { title?: string; url?: string }) {
    for (const session of this.#sessions())
      if (tab.url !== undefined) session.tabNavigated(tabId)
    const share = this.shareOf(tabId)
    if (!share) return
    const info = {
      title: tab.title ?? share.tab.title,
      url: tab.url ?? share.tab.url,
    }
    if (
      share.remote &&
      (!URL.canParse(info.url) ||
        !allowedSite(new URL(info.url), this.#config.hubUrl!))
    ) {
      this.unshare(tabId, "This site cannot be shared remotely")
      return
    }
    const next = share.remote ? remoteInfo(info) : info
    if (next.title === share.tab.title && next.url === share.tab.url) return
    share.tab = next
    this.#send({ type: "tab", shareId: share.shareId, tab: next })
    this.#changed()
  }
}
