/**
 * TCP tunnels to dev servers, for `smith forward` (server/src/forward/cli.ts).
 * The helper runs on the computer where the user sits. It listens on
 * `localhost:<port>` there and sends each connection through a WebSocket to
 * the hub:
 *
 *   browser → localhost:<port> (helper) → wss://<hub>/api/preview/tunnel
 *           → localhost:<port>                           (hub's machine)
 *           → <remote Smith>/api/preview-tunnel/<port>    (remote machine)
 *             → localhost:<port>
 *
 * So the page of the dev server has the origin `http://localhost:<port>` on
 * the user's computer, as on the machine itself: cookies and OAuth callbacks
 * that are bound to localhost work.
 *
 * Rules:
 * - The target is always the loopback address of the chosen machine. A
 *   request never names a host.
 * - The port must be a dev server that the machine knows (`PreviewServers`,
 *   from the `preview_available` announcements), or a port that the user
 *   listed (`explicit`): then it must be 1024 or higher and not a Smith
 *   server.
 * - The hub runs the same checks as for the API (`Security.check`) before
 *   the upgrade, and it limits the open tunnels and the new tunnels a second.
 */
import { readFileSync, writeFileSync } from "node:fs"
import type { IncomingMessage } from "node:http"
import { connect as netConnect, type Socket } from "node:net"
import { basename } from "node:path"
import type { Duplex } from "node:stream"

import { createWebSocketStream, WebSocketServer } from "ws"

import type { MachineManager } from "../machines/manager.ts"
import { isListening, isSmithServer } from "./dev-server-url.ts"

/** The capability of a server that has the tunnel and the server list. */
export const PREVIEW_TUNNEL_FEATURE = "preview-tunnel"
/** The `Upgrade` protocol between the hub and a machine: raw TCP bytes. */
export const TUNNEL_PROTOCOL = "smith-tcp"
/** The hub sets it on requests to a machine (as in `preview-proxy.ts`). */
export const HUB_HEADER = "x-smith-preview-proxy"

export const LOCAL_MACHINE_ID = "local"
/** The most dev servers that a machine keeps. */
const MAX_SERVERS = 64
/** A dev server that did not listen for this long drops off the list. */
const DROP_MS = 24 * 60 * 60 * 1000
const CONNECT_TIMEOUT_MS = 5000

/** A dev server that an agent's job or browser announced. */
export type TrackedServer = {
  port: number
  path: string
  /** The project folder of the agent. */
  cwd: string
  agentId?: string
  /** The job name, or "Agent browser". */
  label?: string
  /** When it was last announced. */
  seenAt: number
}

export type ListedServer = TrackedServer & { listening: boolean }

/** A server in the hub's list for `smith forward`. */
export type ForwardableServer = ListedServer & {
  machineId: string
  machineLabel: string
  project: string
}

export type ForwardableMachine = {
  id: string
  label: string
  state: string
  /** The machine has the tunnel (a new enough Smith). */
  tunnel: boolean
}

export function validPort(port: unknown): port is number {
  return (
    typeof port === "number" &&
    Number.isInteger(port) &&
    port > 0 &&
    port < 65536
  )
}

function parseTracked(value: unknown): TrackedServer | undefined {
  if (typeof value !== "object" || value === null) return undefined
  const item = value as Record<string, unknown>
  if (!validPort(item.port)) return undefined
  return {
    port: item.port,
    path:
      typeof item.path === "string" && item.path.startsWith("/")
        ? item.path
        : "/",
    cwd: typeof item.cwd === "string" ? item.cwd : "",
    ...(typeof item.agentId === "string" ? { agentId: item.agentId } : {}),
    ...(typeof item.label === "string" && item.label
      ? { label: item.label }
      : {}),
    seenAt: typeof item.seenAt === "number" ? item.seenAt : 0,
  }
}

/**
 * The dev servers of this machine that agents announced, one for each port.
 * The list stays in a file, so it survives a restart, as the jobs do.
 */
export class PreviewServers {
  readonly #file: string | undefined
  readonly #servers = new Map<number, TrackedServer>()
  /** When each port last listened. */
  readonly #listenedAt = new Map<number, number>()
  #saveTimer: NodeJS.Timeout | undefined

  constructor(file?: string) {
    this.#file = file
    if (!file) return
    try {
      const value = JSON.parse(readFileSync(file, "utf8")) as unknown
      if (Array.isArray(value))
        for (const item of value) {
          const server = parseTracked(item)
          if (server) this.#servers.set(server.port, server)
        }
    } catch {
      /* No list yet. */
    }
  }

  /** A `preview_available` event (`dev-server-url.ts`). */
  record(event: Record<string, unknown>, now = Date.now()) {
    if (!validPort(event.port)) return
    const source = event.source as
      | { kind?: unknown; name?: unknown }
      | undefined
    const label =
      source?.kind === "job" && typeof source.name === "string"
        ? source.name
        : source?.kind === "browser"
          ? "Agent browser"
          : undefined
    const old = this.#servers.get(event.port)
    const server = parseTracked({
      port: event.port,
      path: event.path,
      cwd: event.cwd,
      agentId: event.agentId,
      // A job's name is the better label than the agent's browser.
      label: label === "Agent browser" && old?.label ? old.label : label,
      seenAt: now,
    })
    if (!server) return
    this.#servers.delete(server.port)
    this.#servers.set(server.port, server)
    this.#listenedAt.set(server.port, now)
    while (this.#servers.size > MAX_SERVERS) {
      const oldest = [...this.#servers.values()].sort(
        (left, right) => left.seenAt - right.seenAt
      )[0]!
      this.#servers.delete(oldest.port)
    }
    this.#save()
  }

  has(port: number) {
    return this.#servers.has(port)
  }

  /** The announced server on a port, without a check. */
  get(port: number) {
    return this.#servers.get(port)
  }

  /** The servers, newest first, with whether each one listens now. */
  async list(now = Date.now()): Promise<ListedServer[]> {
    const servers = [...this.#servers.values()]
    const listening = await Promise.all(
      servers.map((server) => isListening(server.port, 500))
    )
    let dropped = false
    const result: ListedServer[] = []
    servers.forEach((server, index) => {
      const live = listening[index] === true
      if (live) this.#listenedAt.set(server.port, now)
      const last = Math.max(
        this.#listenedAt.get(server.port) ?? 0,
        server.seenAt
      )
      if (!live && now - last > DROP_MS) {
        this.#servers.delete(server.port)
        dropped = true
        return
      }
      result.push({ ...server, listening: live })
    })
    if (dropped) this.#save()
    return result.sort((left, right) => right.seenAt - left.seenAt)
  }

  #save() {
    if (!this.#file || this.#saveTimer) return
    this.#saveTimer = setTimeout(() => {
      this.#saveTimer = undefined
      try {
        writeFileSync(
          this.#file!,
          JSON.stringify([...this.#servers.values()], null, 2)
        )
      } catch {
        /* The list in memory still works. */
      }
    }, 500)
    this.#saveTimer.unref()
  }
}

/** A tunnel that cannot open, with the HTTP status for the upgrade answer. */
export class TunnelError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

/**
 * Whether a tunnel to a port of this machine may open: a known dev server,
 * or a port that the user listed, 1024 or higher and not a Smith server.
 */
export async function checkTunnelPort(
  servers: PreviewServers,
  port: number,
  explicit: boolean
) {
  if (!validPort(port)) throw new TunnelError(400, "port must be a port")
  if (servers.has(port)) return
  if (!explicit)
    throw new TunnelError(
      403,
      `Port ${port} is not a dev server that Smith knows. List it with --ports to forward it.`
    )
  if (port < 1024)
    throw new TunnelError(403, `Port ${port} is below 1024: not a dev server.`)
  if (await isSmithServer(port, 500))
    throw new TunnelError(403, `Port ${port} is a Smith server.`)
}

/** A TCP connection to a port on this machine's loopback address. */
export function connectLoopback(port: number) {
  return new Promise<Socket>((resolve, reject) => {
    // "localhost": a dev server can listen on 127.0.0.1 or on ::1 only.
    const socket = netConnect({
      host: "localhost",
      port,
      autoSelectFamily: true,
    })
    const timer = setTimeout(
      () => socket.destroy(new Error("The connection timed out")),
      CONNECT_TIMEOUT_MS
    )
    socket.once("connect", () => {
      clearTimeout(timer)
      socket.off("error", failed)
      // Until the caller adds its own listener: a reset in between must not
      // throw. A net socket closes itself after an error.
      socket.on("error", ignoreError)
      resolve(socket)
    })
    const failed = (error: NodeJS.ErrnoException) => {
      clearTimeout(timer)
      reject(
        new TunnelError(
          502,
          error.code === "ECONNREFUSED"
            ? `Nothing listens on port ${port}.`
            : error.message
        )
      )
    }
    socket.once("error", failed)
  })
}

const STATUS_TEXT: Record<number, string> = {
  400: "Bad Request",
  403: "Forbidden",
  404: "Not Found",
  409: "Conflict",
  410: "Gone",
  429: "Too Many Requests",
  502: "Bad Gateway",
  503: "Service Unavailable",
}

/** Answer an upgrade request with an error, and close the socket. */
export function refuse(socket: Duplex, status: number, message: string) {
  if (socket.destroyed) return
  const body = Buffer.from(message)
  socket.end(
    `HTTP/1.1 ${status} ${STATUS_TEXT[status] ?? "Error"}\r\n` +
      "Content-Type: text/plain; charset=utf-8\r\n" +
      `Content-Length: ${body.length}\r\n` +
      "Connection: close\r\n\r\n" +
      body.toString()
  )
}

function ignoreError() {}

/**
 * Pipe two streams both ways, with backpressure (`pipe` pauses the source
 * while the target is full). An end goes on to the other side, after the
 * data before it. An error, or a close without an end, closes both at once.
 */
export function splice(left: Duplex, right: Duplex) {
  const close = () => {
    left.destroy()
    right.destroy()
  }
  left.pipe(right)
  right.pipe(left)
  // `on`, not `once`: a socket can emit a second error (ECONNRESET after
  // a write error), and an error without a listener throws.
  left.on("error", close)
  right.on("error", close)
  left.once("close", () => {
    if (!left.readableEnded) right.destroy()
  })
  right.once("close", () => {
    if (!right.readableEnded) left.destroy()
  })
}

/** `/api/preview-tunnel/<port>`: the port and whether the user listed it. */
function machineTunnelRoute(url: string) {
  const match = /^\/api\/preview-tunnel\/(\d{1,5})(?:\?(.*))?$/.exec(url)
  if (!match) return undefined
  return {
    port: Number(match[1]),
    explicit: new URLSearchParams(match[2] ?? "").get("explicit") === "1",
  }
}

/**
 * The machine side: an upgrade to `smith-tcp` at
 * `/api/preview-tunnel/<port>` from the hub, to the port on this machine.
 * False when the request is not one.
 */
export function upgradeMachineTunnel(
  request: IncomingMessage,
  socket: Duplex,
  head: Buffer,
  servers: PreviewServers,
  /** The connection to a port of this machine; tests change it. */
  connect: (port: number) => Promise<Socket> = connectLoopback
) {
  const route = machineTunnelRoute(request.url ?? "")
  if (!route) return false
  if (
    request.headers[HUB_HEADER] !== "1" ||
    request.headers.upgrade?.toLowerCase() !== TUNNEL_PROTOCOL
  ) {
    refuse(socket, 403, "Only the Smith hub can open a tunnel.")
    return true
  }
  void (async () => {
    let target: Socket
    try {
      await checkTunnelPort(servers, route.port, route.explicit)
      target = await connect(route.port)
    } catch (error) {
      refuse(
        socket,
        error instanceof TunnelError ? error.status : 502,
        error instanceof Error ? error.message : String(error)
      )
      return
    }
    if (socket.destroyed) {
      target.destroy()
      return
    }
    socket.write(
      "HTTP/1.1 101 Switching Protocols\r\n" +
        `Upgrade: ${TUNNEL_PROTOCOL}\r\n` +
        "Connection: Upgrade\r\n\r\n"
    )
    if (head.length > 0) target.write(head)
    splice(socket, target)
  })()
  return true
}

/**
 * Open a tunnel through a remote machine's Smith server: an upgrade to
 * `smith-tcp`, then raw bytes.
 */
export function openRemoteTunnel(
  open: () => Socket,
  port: number,
  explicit: boolean
) {
  return openUpgrade(open, {
    path: `/api/preview-tunnel/${port}${explicit ? "?explicit=1" : ""}`,
    protocol: TUNNEL_PROTOCOL,
    missing:
      "Update Smith on this machine: it has no tunnel for smith forward.",
  })
}

/**
 * An upgrade request to a Smith server on a new socket (`open`), as the
 * hub sends it to a machine. Resolves with the socket after the
 * `101 Switching Protocols`; then it carries the protocol's bytes. Rejects
 * with the status and body of an error answer. `missing` is the error for
 * a 404: the server has no such route (an old Smith).
 */
export function openUpgrade(
  open: () => Socket,
  options: { path: string; protocol: string; missing: string }
) {
  return new Promise<Socket>((resolve, reject) => {
    let socket: Socket
    try {
      socket = open()
    } catch (error) {
      reject(
        new TunnelError(
          503,
          error instanceof Error ? error.message : String(error)
        )
      )
      return
    }
    let buffer = Buffer.alloc(0)
    let done = false
    const fail = (error: TunnelError) => {
      if (done) return
      done = true
      clearTimeout(timer)
      socket.destroy()
      reject(error)
    }
    const timer = setTimeout(
      () => fail(new TunnelError(502, "The machine did not answer in time")),
      CONNECT_TIMEOUT_MS * 2
    )
    socket.once("connect", () => {
      socket.write(
        `GET ${options.path} HTTP/1.1\r\n` +
          "Host: 127.0.0.1\r\n" +
          "Connection: Upgrade\r\n" +
          `Upgrade: ${options.protocol}\r\n` +
          `${HUB_HEADER}: 1\r\n\r\n`
      )
    })
    const onData = (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk])
      const end = buffer.indexOf("\r\n\r\n")
      if (end < 0) {
        if (buffer.length > 16 * 1024)
          fail(new TunnelError(502, "The machine sent a bad answer"))
        return
      }
      const head = buffer.subarray(0, end).toString("latin1")
      const status = Number(/^HTTP\/1\.[01] (\d{3})/.exec(head)?.[1] ?? 0)
      if (status === 101) {
        done = true
        clearTimeout(timer)
        socket.off("data", onData)
        socket.off("error", onError)
        socket.off("end", onEnd)
        socket.on("error", ignoreError)
        // Keep the bytes after the answer until the caller reads: the
        // machine can send at once (a waiting connection of a reverse
        // forward).
        socket.pause()
        const rest = buffer.subarray(end + 4)
        if (rest.length > 0) socket.unshift(rest)
        resolve(socket)
        return
      }
      // An error: the body follows, then the machine closes.
      if (status === 404 || status === 0) {
        fail(new TunnelError(502, options.missing))
        return
      }
      const body = buffer.subarray(end + 4).toString("utf8")
      const length = Number(/content-length:\s*(\d+)/i.exec(head)?.[1] ?? -1)
      if (length >= 0 && Buffer.byteLength(body) >= length)
        fail(new TunnelError(status, body || `The machine refused (${status})`))
    }
    const onEnd = () => {
      const text = buffer.toString("utf8")
      const status = Number(/^HTTP\/1\.[01] (\d{3})/.exec(text)?.[1] ?? 502)
      const body = text.split("\r\n\r\n").slice(1).join("\r\n\r\n")
      fail(new TunnelError(status, body || "The machine closed the connection"))
    }
    const onError = (error: Error) => fail(new TunnelError(502, error.message))
    socket.on("data", onData)
    socket.once("end", onEnd)
    socket.once("error", onError)
  })
}

/** Limits of the hub's tunnels. */
export type TunnelLimits = {
  /** Open tunnels at one time. */
  maxOpen: number
  /** New tunnels in one second. */
  perSecond: number
}

const DEFAULT_LIMITS: TunnelLimits = { maxOpen: 256, perSecond: 64 }

/**
 * The open tunnels of `smith forward` to one port of a machine. Each
 * connection of the browser is one tunnel.
 */
export type HelperTunnel = {
  machineId: string
  port: number
  /** Tunnels that are open now. */
  open: number
  /** When the first of the open tunnels opened. */
  since: number
  /** The address of the helper's computer, as the hub sees it. */
  remote?: string
}

/** The address of the computer that sent a request. */
function remoteAddress(request: IncomingMessage) {
  const forwarded = request.headers["x-forwarded-for"]
  const first = (Array.isArray(forwarded) ? forwarded[0] : forwarded)
    ?.split(",")[0]
    ?.trim()
  const address = first || request.socket.remoteAddress || ""
  return address.replace(/^::ffff:/, "") || undefined
}

/** The hub side of `smith forward`. */
export class PreviewTunnels {
  readonly #machines: Pick<MachineManager, "get" | "list">
  readonly #servers: PreviewServers
  readonly #limits: TunnelLimits
  readonly #connectLocal: (port: number) => Promise<Socket>
  readonly #localLabel: () => string
  readonly #sockets = new WebSocketServer({
    noServer: true,
    perMessageDeflate: false,
    maxPayload: 16 * 1024 * 1024,
  })
  #open = 0
  #windowStart = 0
  #windowCount = 0
  /** The open tunnels of the helpers, by `<machine>:<port>`. */
  readonly #helper = new Map<string, HelperTunnel>()
  readonly #listeners = new Set<() => void>()

  constructor(options: {
    machines: Pick<MachineManager, "get" | "list">
    servers: PreviewServers
    /** The hub's own label now (`machines/local-label.ts`). */
    localLabel: () => string
    limits?: Partial<TunnelLimits>
    /** The connection to a port of this machine; tests change it. */
    connectLocal?: (port: number) => Promise<Socket>
  }) {
    this.#machines = options.machines
    this.#servers = options.servers
    this.#localLabel = options.localLabel
    this.#limits = { ...DEFAULT_LIMITS, ...options.limits }
    this.#connectLocal = options.connectLocal ?? connectLoopback
  }

  get openCount() {
    return this.#open
  }

  /** The open tunnels of `smith forward`, by machine and port. */
  helperTunnels(): HelperTunnel[] {
    return [...this.#helper.values()].map((tunnel) => ({ ...tunnel }))
  }

  /** Called when a tunnel of a helper opens or closes. */
  onChange(listener: () => void) {
    this.#listeners.add(listener)
    return () => {
      this.#listeners.delete(listener)
    }
  }

  #changed() {
    for (const listener of this.#listeners)
      try {
        listener()
      } catch (error) {
        console.error("[smith] tunnel listener failed:", error)
      }
  }

  /** Count an open tunnel of a helper; returns its release. */
  #track(machineId: string, port: number, remote: string | undefined) {
    const key = `${machineId}:${port}`
    const entry = this.#helper.get(key) ?? {
      machineId,
      port,
      open: 0,
      since: Date.now(),
    }
    entry.open += 1
    if (remote) entry.remote = remote
    this.#helper.set(key, entry)
    this.#changed()
    let done = false
    return () => {
      if (done) return
      done = true
      entry.open -= 1
      if (entry.open <= 0 && this.#helper.get(key) === entry)
        this.#helper.delete(key)
      this.#changed()
    }
  }

  /**
   * The dev servers that a machine announced: the hub's own list, or the
   * list of a remote machine (`GET /api/preview/servers`). Empty on error.
   */
  async serversOf(machineId: string): Promise<ListedServer[]> {
    if (machineId === LOCAL_MACHINE_ID) return this.#servers.list()
    const connection = this.#machines.get(machineId)
    if (
      !connection?.online ||
      !connection.info().features?.includes(PREVIEW_TUNNEL_FEATURE)
    )
      return []
    try {
      const answer = (await connection.request("GET", "/api/preview/servers", {
        timeoutMs: 5000,
      })) as { servers?: unknown } | undefined
      return Array.isArray(answer?.servers)
        ? answer.servers.flatMap((item) => {
            const server = parseTracked(item)
            return server
              ? [
                  {
                    ...server,
                    listening:
                      (item as { listening?: unknown }).listening === true,
                  },
                ]
              : []
          })
        : []
    } catch {
      return []
    }
  }

  /** The dev servers of all machines, for `GET /api/preview/forward`. */
  async forwardable() {
    const machines: ForwardableMachine[] = [
      {
        id: LOCAL_MACHINE_ID,
        label: this.#localLabel(),
        state: "online",
        tunnel: true,
      },
      ...this.#machines.list().map((info) => ({
        id: info.id,
        label: info.label,
        state: info.state,
        tunnel: Boolean(info.features?.includes(PREVIEW_TUNNEL_FEATURE)),
      })),
    ]
    const lists = await Promise.all(
      machines.map(async (machine): Promise<ListedServer[]> => {
        if (machine.id === LOCAL_MACHINE_ID) return this.#servers.list()
        if (machine.state !== "online" || !machine.tunnel) return []
        return this.serversOf(machine.id)
      })
    )
    const servers: ForwardableServer[] = lists.flatMap((list, index) =>
      list.map((server) => ({
        ...server,
        machineId: machines[index]!.id,
        machineLabel: machines[index]!.label,
        project: server.cwd ? basename(server.cwd) : "",
      }))
    )
    return { machines, servers }
  }

  /** Whether the limits allow a new tunnel now. */
  #take(now = Date.now()) {
    if (this.#open >= this.#limits.maxOpen)
      throw new TunnelError(503, "Too many open tunnels")
    if (now - this.#windowStart >= 1000) {
      this.#windowStart = now
      this.#windowCount = 0
    }
    if (this.#windowCount >= this.#limits.perSecond)
      throw new TunnelError(429, "Too many new tunnels")
    this.#windowCount += 1
  }

  /**
   * A connection to a port on a machine's loopback address, with the same
   * checks as a tunnel. The reverse forwards (`preview-reverse.ts`) use it.
   */
  async target(machineId: string, port: number, explicit: boolean) {
    if (machineId === LOCAL_MACHINE_ID) {
      await checkTunnelPort(this.#servers, port, explicit)
      return this.#connectLocal(port)
    }
    const connection = this.#machines.get(machineId)
    if (!connection) throw new TunnelError(404, `Unknown machine: ${machineId}`)
    if (!connection.info().features?.includes(PREVIEW_TUNNEL_FEATURE))
      throw new TunnelError(
        502,
        `Update Smith on ${connection.profile.label}: it has no tunnel for smith forward.`
      )
    return openRemoteTunnel(() => connection.socket(), port, explicit)
  }

  /**
   * `GET /api/preview/tunnel?machine=<id>&port=<p>[&explicit=1]`, a
   * WebSocket upgrade. Run `Security.check` first. False when the request
   * is not one.
   */
  upgrade(request: IncomingMessage, socket: Duplex, head: Buffer) {
    const url = new URL(request.url ?? "/", "http://localhost")
    if (url.pathname !== "/api/preview/tunnel") return false
    const port = Number(url.searchParams.get("port"))
    const machineId = url.searchParams.get("machine") || LOCAL_MACHINE_ID
    const explicit = url.searchParams.get("explicit") === "1"
    if (!validPort(port)) {
      refuse(socket, 400, "port must be a port")
      return true
    }
    if (request.headers.upgrade?.toLowerCase() !== "websocket") {
      refuse(socket, 400, "The tunnel is a WebSocket")
      return true
    }
    try {
      this.#take()
    } catch (error) {
      const tunnel = error as TunnelError
      refuse(socket, tunnel.status, tunnel.message)
      return true
    }
    this.#open += 1
    let counted = true
    const release = () => {
      if (!counted) return
      counted = false
      this.#open -= 1
    }
    void this.target(machineId, port, explicit).then(
      (target) => {
        if (socket.destroyed) {
          target.destroy()
          release()
          return
        }
        // A bad handshake closes the socket without a WebSocket.
        let upgraded = false
        socket.once("close", () => {
          if (upgraded) return
          target.destroy()
          release()
        })
        this.#sockets.handleUpgrade(request, socket, head, (websocket) => {
          upgraded = true
          const untrack = this.#track(machineId, port, remoteAddress(request))
          const done = () => {
            release()
            untrack()
          }
          const stream = createWebSocketStream(websocket)
          stream.once("close", done)
          target.once("close", done)
          splice(stream, target)
        })
      },
      (error: unknown) => {
        release()
        refuse(
          socket,
          error instanceof TunnelError ? error.status : 502,
          error instanceof Error ? error.message : String(error)
        )
      }
    )
    return true
  }

  close() {
    for (const client of this.#sockets.clients) client.terminate()
    this.#sockets.close()
  }
}
