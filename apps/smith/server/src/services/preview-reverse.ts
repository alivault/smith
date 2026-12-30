/**
 * Dev servers at `http://localhost:<port>` on the computer where the user
 * sits, when that computer is one of the hub's machines (the "client
 * machine"). No terminal: the hub asks the client machine's Smith to
 * listen, and pipes each connection through itself to the dev server.
 *
 * Only the hub dials. It reaches each machine's Smith over SSH
 * (`connection.socket()`), so the machines need no address of the hub:
 *
 *   hub → client   GET /api/preview-reverse/listen?port=<p>  (smith-reverse)
 *                  The client listens on 127.0.0.1:<p> and [::1]:<p>, and
 *                  keeps this socket as the control channel. For each new
 *                  connection it writes one line, `c <id>`.
 *   hub → client   GET /api/preview-reverse/accept/<id>       (smith-tcp)
 *                  The client pipes the waiting connection to this socket.
 *   hub → target   localhost:<p> on the hub, or
 *                  GET /api/preview-tunnel/<p> on a remote target
 *                  (`preview-tunnel.ts`)
 *
 * The bytes: browser → client 127.0.0.1:<p> → client Smith → SSH → hub →
 * (SSH → target Smith →) target localhost:<p>. When the client machine is
 * the hub itself, the hub listens in its own process.
 *
 * The hub reads the request heads on its side of the pipe: iframe
 * documents get the Preview's page script (`preview-frames.ts`), so the
 * Preview can load `http://localhost:<port>`. All else goes on unchanged.
 * The hub does it, not the client machine, because only the hub can open a
 * new connection to the target for such a request.
 *
 * A listener closes when the control socket closes (the hub or the SSH
 * connection went away), after an idle time without connections, when the
 * dev server is gone, or when the user turns the machine's setting off.
 */
import { randomBytes } from "node:crypto"
import { readFileSync, writeFileSync } from "node:fs"
import type { IncomingMessage } from "node:http"
import {
  createServer as createNetServer,
  type Server as NetServer,
  type Socket,
} from "node:net"
import type { Duplex } from "node:stream"

import type { MachineManager } from "../machines/manager.ts"
import { isListening } from "./dev-server-url.ts"
import { pipePreviewFrames } from "./preview-frames.ts"
import {
  HUB_HEADER,
  LOCAL_MACHINE_ID,
  openUpgrade,
  refuse,
  splice,
  TUNNEL_PROTOCOL,
  TunnelError,
  validPort,
  type PreviewTunnels,
} from "./preview-tunnel.ts"

/** The capability of a server that can listen for the hub. */
export const PREVIEW_REVERSE_FEATURE = "preview-reverse"
/** The `Upgrade` protocol of the control channel: lines of text. */
const CONTROL_PROTOCOL = "smith-reverse"
/** A waiting connection closes when the hub does not take it in time. */
const PENDING_MS = 10_000
const MAX_PENDING = 64
/** A listener without connections closes after this time. */
export const DEFAULT_IDLE_MS = 30 * 60_000
/** Smith's own ports: never a dev server. */
const SMITH_PORTS = new Set([3141, 3142, 3149, 3150])

/** The hosts of a listener: IPv4 and IPv6 loopback. */
const LOOPBACK_HOSTS = ["127.0.0.1", "::1"]

/**
 * Listen on a port of this machine's loopback addresses. A port that is in
 * use (also by a server on all addresses) is busy: an error, never another
 * port. IPv6 is skipped when the machine has no `::1`.
 */
export async function listenLoopback(
  port: number,
  onConnection: (socket: Socket) => void,
  hosts: readonly string[] = LOOPBACK_HOSTS
) {
  // A server on 0.0.0.0 or `*` does not always stop a bind to 127.0.0.1,
  // so ask first.
  if (await isListening(port, 500)) throw busy(port)
  const servers: NetServer[] = []
  try {
    for (const host of hosts) {
      const server = createNetServer({ pauseOnConnect: true }, onConnection)
      try {
        await new Promise<void>((resolve, reject) => {
          server.once("error", reject)
          server.listen({ port, host, exclusive: true }, () => {
            server.off("error", reject)
            resolve()
          })
        })
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code
        if (
          host.includes(":") &&
          (code === "EADDRNOTAVAIL" || code === "EAFNOSUPPORT")
        )
          continue
        if (code === "EADDRINUSE" || code === "EACCES") throw busy(port)
        throw error
      }
      servers.push(server)
    }
  } catch (error) {
    for (const server of servers) server.close()
    throw error
  }
  return {
    close() {
      for (const server of servers) server.close()
    },
  }
}

function busy(port: number) {
  return new TunnelError(409, `Port ${port} is busy`)
}

/** `/api/preview-reverse/listen?port=<p>` or `/accept/<id>`. */
function reverseRoute(url: string) {
  const parsed = new URL(url, "http://localhost")
  if (parsed.pathname === "/api/preview-reverse/listen")
    return {
      kind: "listen" as const,
      port: Number(parsed.searchParams.get("port")),
    }
  const accept = /^\/api\/preview-reverse\/accept\/([a-f0-9]{8,64})$/.exec(
    parsed.pathname
  )
  if (accept) return { kind: "accept" as const, id: accept[1]! }
  return undefined
}

type Pending = { socket: Socket; timer: NodeJS.Timeout; port: number }

/**
 * The machine side: the listeners that the hub asked for. Every Smith
 * server has one; the hub uses its own for the hub's machine.
 */
export class ReverseListeners {
  readonly #listeners = new Map<number, { close(): void }>()
  readonly #pending = new Map<string, Pending>()
  readonly #hosts: readonly string[]

  constructor(options: { hosts?: readonly string[] } = {}) {
    this.#hosts = options.hosts ?? LOOPBACK_HOSTS
  }

  /** The ports that listen now. */
  get ports() {
    return [...this.#listeners.keys()]
  }

  /**
   * Listen on a port. `onConnection` gets each connection, paused.
   * Throws a 409 `TunnelError` when the port is busy.
   */
  async listen(port: number, onConnection: (socket: Socket) => void) {
    if (!validPort(port)) throw new TunnelError(400, "port must be a port")
    if (port < 1024 || SMITH_PORTS.has(port))
      throw new TunnelError(403, `Port ${port} is not a dev server port.`)
    if (this.#listeners.has(port)) throw busy(port)
    const listener = await listenLoopback(
      port,
      (socket) => {
        socket.on("error", () => socket.destroy())
        onConnection(socket)
      },
      this.#hosts
    )
    // Two requests at one time: the second one lost the race.
    if (this.#listeners.has(port)) {
      listener.close()
      throw busy(port)
    }
    let closed = false
    const handle = {
      close: () => {
        if (closed) return
        closed = true
        listener.close()
        if (this.#listeners.get(port) === handle) this.#listeners.delete(port)
        for (const [id, pending] of this.#pending)
          if (pending.port === port) {
            clearTimeout(pending.timer)
            pending.socket.destroy()
            this.#pending.delete(id)
          }
      },
    }
    this.#listeners.set(port, handle)
    return handle
  }

  /**
   * The hub's upgrades: `listen` (the control channel) and `accept` (one
   * connection). False when the request is not one.
   */
  upgrade(request: IncomingMessage, socket: Duplex, head: Buffer) {
    const route = reverseRoute(request.url ?? "/")
    if (!route) return false
    const protocol =
      route.kind === "listen" ? CONTROL_PROTOCOL : TUNNEL_PROTOCOL
    if (
      request.headers[HUB_HEADER] !== "1" ||
      request.headers.upgrade?.toLowerCase() !== protocol
    ) {
      refuse(socket, 403, "Only the Smith hub can open a forward.")
      return true
    }
    if (route.kind === "accept") {
      const pending = this.#pending.get(route.id)
      if (!pending) {
        refuse(socket, 410, "The connection is gone.")
        return true
      }
      this.#pending.delete(route.id)
      clearTimeout(pending.timer)
      socket.write(
        "HTTP/1.1 101 Switching Protocols\r\n" +
          `Upgrade: ${TUNNEL_PROTOCOL}\r\n` +
          "Connection: Upgrade\r\n\r\n"
      )
      if (head.length > 0) pending.socket.write(head)
      splice(socket, pending.socket)
      pending.socket.resume()
      return true
    }
    void (async () => {
      let handle: { close(): void }
      try {
        handle = await this.listen(route.port, (connection) => {
          if (this.#pending.size >= MAX_PENDING) {
            connection.destroy()
            return
          }
          const id = randomBytes(12).toString("hex")
          const timer = setTimeout(() => {
            this.#pending.delete(id)
            connection.destroy()
          }, PENDING_MS)
          timer.unref()
          this.#pending.set(id, { socket: connection, timer, port: route.port })
          connection.once("close", () => {
            if (this.#pending.get(id)?.socket !== connection) return
            clearTimeout(timer)
            this.#pending.delete(id)
          })
          socket.write(`c ${id}\n`)
        })
      } catch (error) {
        refuse(
          socket,
          error instanceof TunnelError ? error.status : 502,
          error instanceof Error ? error.message : String(error)
        )
        return
      }
      if (socket.destroyed) {
        handle.close()
        return
      }
      socket.write(
        "HTTP/1.1 101 Switching Protocols\r\n" +
          `Upgrade: ${CONTROL_PROTOCOL}\r\n` +
          "Connection: Upgrade\r\n\r\n"
      )
      // The hub sends nothing; a close of the channel closes the listener.
      socket.resume()
      socket.once("end", () => socket.destroy())
      socket.once("close", () => handle.close())
      socket.once("error", () => socket.destroy())
    })()
    return true
  }

  close() {
    for (const listener of [...this.#listeners.values()]) listener.close()
  }
}

/**
 * The machine setting "Open dev servers at localhost on this computer",
 * on by default. The hub keeps the machines where it is off, in a file.
 */
export class LocalhostForwardSetting {
  readonly #file: string | undefined
  readonly #off = new Set<string>()
  readonly #listeners = new Set<(machineId: string, on: boolean) => void>()

  constructor(file?: string) {
    this.#file = file
    if (!file) return
    try {
      const value = JSON.parse(readFileSync(file, "utf8")) as { off?: unknown }
      if (Array.isArray(value.off))
        for (const id of value.off)
          if (typeof id === "string") this.#off.add(id)
    } catch {
      /* On for all machines. */
    }
  }

  enabled(machineId: string) {
    return !this.#off.has(machineId)
  }

  set(machineId: string, on: boolean) {
    if (on === this.enabled(machineId)) return
    if (on) this.#off.delete(machineId)
    else this.#off.add(machineId)
    if (this.#file)
      try {
        writeFileSync(
          this.#file,
          `${JSON.stringify({ off: [...this.#off] }, null, 2)}\n`
        )
      } catch (error) {
        console.warn("[smith] could not save the localhost setting:", error)
      }
    for (const listener of this.#listeners) listener(machineId, on)
  }

  subscribe(listener: (machineId: string, on: boolean) => void) {
    this.#listeners.add(listener)
    return () => {
      this.#listeners.delete(listener)
    }
  }
}

type Forward = {
  key: string
  clientId: string
  targetId: string
  port: number
  /** Connections that are open now. */
  open: number
  openedAt: number
  lastUsed: number
  close(): void
}

/** A forward in the hub's list (`GET /api/preview/forwards`). */
export type ReverseForwardInfo = {
  clientId: string
  clientLabel: string
  targetId: string
  targetLabel: string
  port: number
  /** Connections that are open now. */
  connections: number
  openedAt: number
  lastUsedAt: number
}

/** The hub side: one forward for each client machine and port. */
export class ReverseForwards {
  readonly #machines: Pick<MachineManager, "get">
  readonly #tunnels: Pick<PreviewTunnels, "target">
  readonly #setting: LocalhostForwardSetting
  readonly #local: ReverseListeners
  readonly #localLabel: () => string
  readonly #idleMs: number
  readonly #now: () => number
  readonly #forwards = new Map<string, Forward>()
  readonly #starting = new Map<string, Promise<Forward>>()
  readonly #timer: NodeJS.Timeout
  readonly #stopSetting: () => void
  readonly #listeners = new Set<() => void>()

  constructor(options: {
    machines: Pick<MachineManager, "get">
    tunnels: Pick<PreviewTunnels, "target">
    setting: LocalhostForwardSetting
    /** The listeners of the hub's own machine. */
    local: ReverseListeners
    /** The hub's own label now (`machines/local-label.ts`). */
    localLabel: () => string
    idleMs?: number
    now?: () => number
  }) {
    this.#machines = options.machines
    this.#tunnels = options.tunnels
    this.#setting = options.setting
    this.#local = options.local
    this.#localLabel = options.localLabel
    this.#idleMs = options.idleMs ?? DEFAULT_IDLE_MS
    this.#now = options.now ?? Date.now
    this.#timer = setInterval(
      () => this.sweep(),
      Math.max(50, Math.min(60_000, this.#idleMs / 2))
    )
    this.#timer.unref()
    this.#stopSetting = this.#setting.subscribe((machineId, on) => {
      if (!on) this.closeClient(machineId)
    })
  }

  #label(machineId: string) {
    return machineId === LOCAL_MACHINE_ID
      ? this.#localLabel()
      : (this.#machines.get(machineId)?.profile.label ?? machineId)
  }

  /** The forwards now, for the machines palette and tests. */
  list(): (ReverseForwardInfo & { open: number })[] {
    return [...this.#forwards.values()].map(
      ({ clientId, targetId, port, open, openedAt, lastUsed }) => ({
        clientId,
        clientLabel: this.#label(clientId),
        targetId,
        targetLabel: this.#label(targetId),
        port,
        open,
        connections: open,
        openedAt,
        lastUsedAt: lastUsed,
      })
    )
  }

  /**
   * Called when a forward opens or closes, and when its count of open
   * connections changes. Not throttled.
   */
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
        console.error("[smith] forward listener failed:", error)
      }
  }

  /**
   * Close the forward of a port on a client machine: the client machine
   * closes its listener. False when there is none.
   */
  stop(clientId: string, port: number) {
    const forward = this.#forwards.get(`${clientId}:${port}`)
    if (!forward) return false
    forward.close()
    return true
  }

  /**
   * Make sure that the client machine listens on `localhost:<port>` and
   * forwards it to the port of the target machine.
   */
  async ensure(options: { clientId: string; targetId: string; port: number }) {
    const { clientId, targetId, port } = options
    if (!validPort(port)) throw new TunnelError(400, "port must be a port")
    if (clientId === targetId)
      throw new TunnelError(
        400,
        "The dev server runs on this computer: open it at localhost."
      )
    if (!this.#setting.enabled(clientId))
      throw new TunnelError(
        403,
        `Open dev servers at localhost is off for ${this.#label(clientId)}.`
      )
    if (port < 1024 || SMITH_PORTS.has(port))
      throw new TunnelError(403, `Port ${port} is not a dev server port.`)
    // The target must answer now: an error before the tab loads.
    const probe = await this.#tunnels.target(targetId, port, true)
    probe.destroy()
    const key = `${clientId}:${port}`
    const existing = this.#forwards.get(key)
    if (existing?.targetId === targetId) {
      existing.lastUsed = this.#now()
      return { url: `http://localhost:${port}` }
    }
    const starting = this.#starting.get(key)
    if (starting) {
      const forward = await starting
      if (forward.targetId !== targetId)
        throw new TunnelError(
          409,
          `Port ${port} is busy on ${this.#label(clientId)}.`
        )
      return { url: `http://localhost:${port}` }
    }
    // The same port of another machine: this one takes it.
    existing?.close()
    // A machine closes the listener of the old forward a moment later.
    const start = this.#start(clientId, targetId, port).catch(
      async (error: unknown) => {
        if (
          !existing ||
          !(error instanceof TunnelError) ||
          error.status !== 409
        )
          throw error
        await new Promise((resolve) => setTimeout(resolve, 500))
        return this.#start(clientId, targetId, port)
      }
    )
    this.#starting.set(key, start)
    try {
      await start
    } finally {
      this.#starting.delete(key)
    }
    return { url: `http://localhost:${port}` }
  }

  async #start(clientId: string, targetId: string, port: number) {
    const key = `${clientId}:${port}`
    let closeListener = () => {}
    let closed = false
    const forward: Forward = {
      key,
      clientId,
      targetId,
      port,
      open: 0,
      openedAt: this.#now(),
      lastUsed: this.#now(),
      close: () => {
        if (closed) return
        closed = true
        closeListener()
        if (this.#forwards.get(key) === forward) {
          this.#forwards.delete(key)
          this.#changed()
        }
      },
    }
    const busyHere = (error: unknown) =>
      error instanceof TunnelError && error.status === 409
        ? new TunnelError(
            409,
            `Port ${port} is busy on ${this.#label(clientId)}.`
          )
        : error
    if (clientId === LOCAL_MACHINE_ID) {
      let handle: { close(): void }
      try {
        handle = await this.#local.listen(port, (socket) =>
          this.#pipe(forward, Promise.resolve(socket))
        )
      } catch (error) {
        throw busyHere(error)
      }
      closeListener = () => handle.close()
    } else {
      const connection = this.#machines.get(clientId)
      if (!connection)
        throw new TunnelError(404, `Unknown machine: ${clientId}`)
      if (!connection.online)
        throw new TunnelError(
          503,
          `${connection.profile.label} is ${connection.state}.`
        )
      const update = `Update Smith on ${connection.profile.label} to open dev servers at localhost there.`
      if (!connection.info().features?.includes(PREVIEW_REVERSE_FEATURE))
        throw new TunnelError(502, update)
      let control: Socket
      try {
        control = await openUpgrade(() => connection.socket(), {
          path: `/api/preview-reverse/listen?port=${port}`,
          protocol: CONTROL_PROTOCOL,
          missing: update,
        })
      } catch (error) {
        throw busyHere(error)
      }
      closeListener = () => control.destroy()
      let buffer = ""
      control.setEncoding("utf8")
      control.on("data", (chunk: string) => {
        buffer += chunk
        if (buffer.length > 64 * 1024) {
          forward.close()
          return
        }
        let end: number
        while ((end = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, end).trim()
          buffer = buffer.slice(end + 1)
          const match = /^c ([a-f0-9]{8,64})$/.exec(line)
          if (!match) continue
          this.#pipe(
            forward,
            openUpgrade(() => connection.socket(), {
              path: `/api/preview-reverse/accept/${match[1]}`,
              protocol: TUNNEL_PROTOCOL,
              missing: update,
            })
          )
        }
      })
      control.once("close", () => forward.close())
      control.once("error", () => control.destroy())
      control.resume()
    }
    this.#forwards.set(key, forward)
    this.#changed()
    return forward
  }

  /**
   * Pipe one connection of the client machine to the target. The bytes go
   * on unchanged, but for iframe documents: they get the page script
   * (`preview-frames.ts`), so the Preview can load `localhost:<port>`.
   */
  #pipe(forward: Forward, client: Promise<Socket>) {
    forward.open += 1
    forward.lastUsed = this.#now()
    this.#changed()
    let counted = true
    const done = () => {
      if (!counted) return
      counted = false
      forward.open -= 1
      forward.lastUsed = this.#now()
      this.#changed()
    }
    const connect = () =>
      this.#tunnels
        .target(forward.targetId, forward.port, true)
        .catch((error: unknown) => {
          // The dev server is gone: the listener goes too.
          if (
            error instanceof TunnelError &&
            /Nothing listens/.test(error.message)
          )
            forward.close()
          throw error
        })
    void client.then(
      (socket) => {
        socket.once("close", done)
        pipePreviewFrames(socket, { port: forward.port, connect })
      },
      () => done()
    )
  }

  /** Close the forwards that were not used for the idle time. */
  sweep() {
    const now = this.#now()
    for (const forward of [...this.#forwards.values()])
      if (forward.open === 0 && now - forward.lastUsed >= this.#idleMs)
        forward.close()
  }

  /** Close all forwards to a client machine. */
  closeClient(clientId: string) {
    for (const forward of [...this.#forwards.values()])
      if (forward.clientId === clientId) forward.close()
  }

  close() {
    clearInterval(this.#timer)
    this.#stopSetting()
    for (const forward of [...this.#forwards.values()]) forward.close()
  }
}
