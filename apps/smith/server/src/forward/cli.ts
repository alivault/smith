/**
 * `smith forward`: open the dev servers of a Smith hub at
 * `http://localhost:<port>` on the computer where you sit.
 *
 *   smith forward --hub https://<hub>.ts.net [--ports 3000,5173] [--all]
 *                 [--machine <label>] [--any-port] [--status-port 3149]
 *                 [--no-status]
 *
 * It needs no Smith server on this computer: `npx @alivault/smith forward
 * --hub …` works. It asks the hub for the dev servers of all machines
 * (`GET /api/preview/forward`), listens on `127.0.0.1:<port>` and
 * `[::1]:<port>` for each, and sends each connection through a WebSocket
 * tunnel to the hub (`/api/preview/tunnel`, services/preview-tunnel.ts).
 * The bytes go on unchanged, but iframe documents get the Preview's page
 * script (services/preview-frames.ts), so Back and Forward work there.
 *
 * Authentication is the same as for the web: the hub trusts its network
 * (Tailscale or a firewall). Over Tailscale Serve, only devices of the
 * tailnet reach the hub. There is no token.
 *
 * A small status endpoint, `GET http://127.0.0.1:3149/smith-forward`, tells
 * the Smith web page which ports this helper forwards, so its links open
 * `http://localhost:<port>`. Only the hub's origin may read it.
 */
import {
  createServer,
  type IncomingMessage,
  type Server as HttpServer,
} from "node:http"
import {
  createServer as createNetServer,
  type Server as NetServer,
  type Socket,
} from "node:net"
import type { Duplex } from "node:stream"

import { createWebSocketStream, WebSocket } from "ws"

import { pipePreviewFrames } from "../services/preview-frames.ts"

/** The port of the status endpoint. Not 3141, 3142, or 3150: Smith uses them. */
export const FORWARD_STATUS_PORT = 3149
const POLL_MS = 3000
/** A port that left the hub's list closes after this time. */
const GRACE_MS = 30_000
const RETRY_MS = [1000, 2000, 5000, 10_000]
/** How many next ports `--any-port` tries. */
const ANY_PORT_TRIES = 50

export type ForwardOptions = {
  /** The hub's origin, as `https://macbook-pro.tail9da215.ts.net`. */
  hub: string
  ports?: number[]
  all: boolean
  machine?: string
  anyPort: boolean
  /** The status endpoint's port; undefined: none. */
  statusPort?: number
  pollMs?: number
  /** Bind host for the forwarded ports (tests). */
  hosts?: string[]
}

export const FORWARD_HELP = `smith forward: open the dev servers of a Smith hub at http://localhost:<port>
on this computer.

Usage: smith forward --hub <url> [--ports 3000,5173] [--all]
             [--machine <label>] [--any-port] [--status-port N] [--no-status]

  --hub <url>        The Smith hub, as https://<machine>.<tailnet>.ts.net.
                     Default: $SMITH_HUB.
  --ports <list>     Forward only these ports. A port that the hub does not
                     know as a dev server is forwarded too (1024 or higher).
  --all              Also forward known dev servers that do not listen now.
  --machine <label>  Only the dev servers of this machine (label or ID).
  --any-port         When a port is busy here, use the next free port. This
                     can break logins that are bound to localhost:<port>.
  --status-port <N>  The port of the status endpoint for the Smith web page
                     (default ${FORWARD_STATUS_PORT}). --no-status turns it off.

The hub trusts its network as for the web: run this on a device of the
same tailnet. No Smith server is needed here:
  npx @alivault/smith forward --hub https://<hub>.ts.net
Ctrl-C stops.`

/** The hub URL without a path, or undefined when it is not a URL. */
export function hubOrigin(value: string) {
  try {
    const url = new URL(
      /^[a-z]+:\/\//i.test(value) ? value : `https://${value}`
    )
    if (url.protocol !== "http:" && url.protocol !== "https:") return undefined
    return url.origin
  } catch {
    return undefined
  }
}

function parsePort(text: string) {
  const port = Number(text.trim())
  return Number.isInteger(port) && port > 0 && port < 65536 ? port : undefined
}

/** The options, `"help"`, or an error message. */
export function parseForwardArgs(
  argv: readonly string[],
  env: NodeJS.ProcessEnv = process.env
): ForwardOptions | "help" | string {
  let hub = env.SMITH_HUB ?? ""
  let ports: number[] | undefined
  let all = false
  let machine: string | undefined
  let anyPort = false
  let statusPort: number | undefined = FORWARD_STATUS_PORT
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]!
    const [name, inline] = arg.startsWith("--")
      ? (arg.split(/=(.*)/s, 2) as [string, string | undefined])
      : [arg, undefined]
    const value = () => inline ?? argv[(index += 1)] ?? ""
    switch (name) {
      case "--help":
      case "-h":
      case "help":
        return "help"
      case "--hub":
        hub = value()
        break
      case "--ports": {
        const list = value()
          .split(",")
          .filter((item) => item.trim())
        const parsed = list.map(parsePort)
        if (!list.length || parsed.some((port) => port === undefined))
          return `--ports needs ports, as --ports 3000,5173`
        ports = [...new Set(parsed as number[])]
        break
      }
      case "--all":
        all = true
        break
      case "--machine":
        machine = value()
        if (!machine) return "--machine needs a machine label or ID"
        break
      case "--any-port":
        anyPort = true
        break
      case "--status-port": {
        const port = parsePort(value())
        if (port === undefined) return "--status-port needs a port"
        if ([3141, 3142, 3150].includes(port))
          return `--status-port ${port}: Smith uses this port`
        statusPort = port
        break
      }
      case "--no-status":
        statusPort = undefined
        break
      default:
        return `Unknown option: ${arg}`
    }
  }
  if (!hub)
    return "--hub is required, as --hub https://<machine>.<tailnet>.ts.net"
  const origin = hubOrigin(hub)
  if (!origin) return `--hub ${hub} is not a URL`
  return {
    hub: origin,
    ...(ports ? { ports } : {}),
    all,
    ...(machine ? { machine } : {}),
    anyPort,
    ...(statusPort !== undefined ? { statusPort } : {}),
  }
}

/** A dev server in the hub's list (`ForwardableServer` in the server). */
export type HubServer = {
  machineId: string
  machineLabel: string
  port: number
  path: string
  project: string
  label?: string
  seenAt: number
  listening: boolean
}

export type HubMachine = { id: string; label: string; state: string }

/** Where a local port goes. */
export type ForwardTarget = {
  port: number
  machineId: string
  machineLabel: string
  project: string
  label?: string
  /** The user listed it, and the hub does not know it as a dev server. */
  explicit: boolean
}

/**
 * The ports to forward, from the hub's list. One machine for each port:
 * a listening one first, then the one announced last; the others give a
 * warning.
 */
export function chooseForwards(
  list: { machines: HubMachine[]; servers: HubServer[] },
  options: Pick<ForwardOptions, "ports" | "all" | "machine">
) {
  const warnings: string[] = []
  let machine: HubMachine | undefined
  if (options.machine) {
    const wanted = options.machine.toLowerCase()
    machine =
      list.machines.find((item) => item.id.toLowerCase() === wanted) ??
      list.machines.find((item) => item.label.toLowerCase() === wanted)
    if (!machine) {
      warnings.push(
        `No machine is called ${options.machine}. Machines: ${list.machines.map((item) => item.label).join(", ")}.`
      )
      return { targets: [] as ForwardTarget[], warnings }
    }
  }
  const listed = options.ports ? new Set(options.ports) : undefined
  const candidates = list.servers.filter(
    (server) =>
      (!machine || server.machineId === machine.id) &&
      (!listed || listed.has(server.port)) &&
      (options.all || listed?.has(server.port) || server.listening)
  )
  const byPort = new Map<number, HubServer[]>()
  for (const server of candidates)
    byPort.set(server.port, [...(byPort.get(server.port) ?? []), server])
  const targets: ForwardTarget[] = []
  for (const [port, servers] of byPort) {
    servers.sort(
      (left, right) =>
        Number(right.listening) - Number(left.listening) ||
        right.seenAt - left.seenAt
    )
    const chosen = servers[0]!
    const others = servers
      .slice(1)
      .filter((server) => server.machineId !== chosen.machineId)
    if (others.length)
      warnings.push(
        `Port ${port} runs on ${[chosen, ...others].map((server) => server.machineLabel).join(" and ")}: forwarding ${chosen.machineLabel}. Pick one with --machine.`
      )
    targets.push({
      port,
      machineId: chosen.machineId,
      machineLabel: chosen.machineLabel,
      project: chosen.project,
      ...(chosen.label ? { label: chosen.label } : {}),
      explicit: false,
    })
  }
  // A listed port that the hub does not know: the chosen machine, or the
  // hub's own machine.
  for (const port of options.ports ?? []) {
    if (byPort.has(port)) continue
    const target = machine ??
      list.machines.find((item) => item.id === "local") ?? {
        id: "local",
        label: "hub",
      }
    targets.push({
      port,
      machineId: target.id,
      machineLabel: target.label,
      project: "",
      explicit: true,
    })
  }
  return { targets: targets.sort((a, b) => a.port - b.port), warnings }
}

type Entry = {
  target: ForwardTarget
  localPort?: number
  servers: NetServer[]
  state: "starting" | "ready" | "busy" | "error"
  message?: string
  open: number
  wantedAt: number
  /** The last tunnel error, cleared by a good tunnel. */
  lastError?: string
  retryAt?: number
}

export type ForwardStatus = {
  hub: string
  hubState: "connecting" | "connected" | "unreachable"
  hubError?: string
  warnings: string[]
  entries: Array<{
    port: number
    localPort?: number
    machineId: string
    machineLabel: string
    project: string
    label?: string
    state: Entry["state"]
    message?: string
    open: number
    lastError?: string
  }>
}

function listen(server: NetServer, port: number, host: string) {
  return new Promise<void>((resolve, reject) => {
    const failed = (error: Error) => reject(error)
    server.once("error", failed)
    server.listen({ port, host, exclusive: true }, () => {
      server.off("error", failed)
      resolve()
    })
  })
}

function closeServer(server: NetServer | HttpServer) {
  return new Promise<void>((resolve) => server.close(() => resolve()))
}

/** The helper: listeners, tunnels, and the status endpoint. */
export class Forwarder {
  readonly options: ForwardOptions
  readonly #entries = new Map<number, Entry>()
  readonly #sockets = new Set<Socket>()
  readonly #onChange: () => void
  #hubState: ForwardStatus["hubState"] = "connecting"
  #hubError: string | undefined
  #warnings: string[] = []
  #failures = 0
  #timer: NodeJS.Timeout | undefined
  #status: HttpServer | undefined
  #statusWarning: string | undefined
  #stopped = false
  #polling: Promise<void> | undefined

  constructor(options: ForwardOptions, onChange: () => void = () => {}) {
    this.options = options
    this.#onChange = onChange
  }

  get #wsOrigin() {
    return this.options.hub.replace(/^http/, "ws")
  }

  async start() {
    if (this.options.statusPort !== undefined) await this.#startStatus()
    await this.poll()
  }

  /** Ask the hub for its list now, and apply it. */
  poll() {
    this.#polling ??= this.#poll().finally(() => {
      this.#polling = undefined
    })
    return this.#polling
  }

  async #poll() {
    if (this.#stopped) return
    if (this.#timer) clearTimeout(this.#timer)
    this.#timer = undefined
    let delay = this.options.pollMs ?? POLL_MS
    try {
      const response = await fetch(`${this.options.hub}/api/preview/forward`, {
        signal: AbortSignal.timeout(10_000),
        headers: { accept: "application/json" },
      })
      const data = (await response.json().catch(() => ({}))) as {
        ok?: boolean
        error?: string
        machines?: HubMachine[]
        servers?: HubServer[]
      }
      if (!response.ok || !data.ok)
        throw new Error(
          response.status === 404
            ? "The hub has no smith forward support: update Smith on the hub."
            : (data.error ?? `The hub answered ${response.status}`)
        )
      this.#hubState = "connected"
      this.#hubError = undefined
      this.#failures = 0
      const { targets, warnings } = chooseForwards(
        { machines: data.machines ?? [], servers: data.servers ?? [] },
        this.options
      )
      this.#warnings = warnings
      await this.#apply(targets)
    } catch (error) {
      if (this.#stopped) return
      this.#hubState = "unreachable"
      this.#hubError = error instanceof Error ? error.message : String(error)
      delay = RETRY_MS[Math.min(this.#failures, RETRY_MS.length - 1)]!
      this.#failures += 1
    }
    this.#onChange()
    if (!this.#stopped) {
      this.#timer = setTimeout(() => void this.poll(), delay)
      this.#timer.unref?.()
    }
  }

  async #apply(targets: ForwardTarget[], now = Date.now()) {
    for (const target of targets) {
      const entry = this.#entries.get(target.port)
      if (entry) {
        entry.target = target
        entry.wantedAt = now
        if (entry.state === "busy" && (entry.retryAt ?? 0) <= now)
          await this.#open(entry)
        continue
      }
      const created: Entry = {
        target,
        servers: [],
        state: "starting",
        open: 0,
        wantedAt: now,
      }
      this.#entries.set(target.port, created)
      await this.#open(created)
    }
    for (const [port, entry] of this.#entries)
      if (now - entry.wantedAt > GRACE_MS) {
        this.#entries.delete(port)
        await Promise.all(entry.servers.map(closeServer))
      }
  }

  /** Listen for a port; a busy port is skipped (or moves, with --any-port). */
  async #open(entry: Entry) {
    const hosts = this.options.hosts ?? ["127.0.0.1", "::1"]
    const tries = this.options.anyPort ? ANY_PORT_TRIES : 1
    let lastError = ""
    for (let offset = 0; offset < tries; offset += 1) {
      const port = entry.target.port + offset
      if (port >= 65536) break
      if (
        offset > 0 &&
        (this.#entries.has(port) ||
          [3141, 3142, 3150, this.options.statusPort].includes(port))
      )
        continue
      const servers: NetServer[] = []
      let failed: NodeJS.ErrnoException | undefined
      for (const [index, host] of hosts.entries()) {
        const server = createNetServer((socket) =>
          this.#connection(entry, socket)
        )
        try {
          await listen(server, port, host)
          servers.push(server)
        } catch (error) {
          const code = (error as NodeJS.ErrnoException).code
          // No IPv6 here: 127.0.0.1 is enough.
          if (
            index > 0 &&
            (code === "EADDRNOTAVAIL" || code === "EAFNOSUPPORT")
          )
            continue
          failed = error as NodeJS.ErrnoException
          break
        }
      }
      if (!failed) {
        entry.servers = servers
        entry.localPort = port
        entry.state = "ready"
        entry.message =
          offset > 0
            ? `port ${entry.target.port} is busy here: localhost:${port} instead`
            : undefined
        return
      }
      await Promise.all(servers.map(closeServer))
      lastError =
        failed.code === "EADDRINUSE"
          ? `busy here: another program uses localhost:${entry.target.port}`
          : failed.message
      if (failed.code !== "EADDRINUSE") break
    }
    entry.state = lastError.startsWith("busy") ? "busy" : "error"
    entry.message = lastError
    entry.retryAt = Date.now() + 10_000
  }

  #connection(entry: Entry, socket: Socket) {
    socket.pause()
    this.#sockets.add(socket)
    entry.open += 1
    let counted = true
    const done = () => {
      if (!counted) return
      counted = false
      entry.open -= 1
      this.#sockets.delete(socket)
      this.#onChange()
    }
    socket.once("close", done)
    socket.on("error", () => socket.destroy())
    this.#onChange()
    // Raw bytes, but iframe documents get the Preview's page script.
    pipePreviewFrames(socket, {
      port: entry.localPort ?? entry.target.port,
      connect: () => this.#tunnel(entry, socket),
    })
  }

  /** A WebSocket tunnel to the hub for a connection of `socket`. */
  #tunnel(entry: Entry, socket: Socket) {
    return new Promise<Duplex>((resolve, reject) => {
      const { target } = entry
      const query = new URLSearchParams({
        machine: target.machineId,
        port: String(target.port),
        ...(target.explicit ? { explicit: "1" } : {}),
      })
      const websocket = new WebSocket(
        `${this.#wsOrigin}/api/preview/tunnel?${query}`,
        { perMessageDeflate: false, handshakeTimeout: 15_000 }
      )
      socket.once("close", () => {
        if (websocket.readyState === WebSocket.CONNECTING) websocket.terminate()
      })
      const failed = (message: string) => {
        entry.lastError = message
        this.#onChange()
        reject(new Error(message))
      }
      websocket.on("unexpected-response", (request, response) => {
        let text = ""
        response.setEncoding("utf8")
        response.on("data", (chunk: string) => {
          if (text.length < 2000) text += chunk
        })
        const finish = () => {
          request.destroy()
          failed(
            `${response.statusCode}: ${text.trim() || "the hub refused the tunnel"}`
          )
        }
        response.once("end", finish)
        response.once("error", finish)
      })
      websocket.once("error", (error) => failed(error.message))
      websocket.once("open", () => {
        if (entry.lastError) {
          entry.lastError = undefined
          this.#onChange()
        }
        resolve(createWebSocketStream(websocket))
      })
    })
  }

  /** The status endpoint for the web page. */
  async #startStatus() {
    const port = this.options.statusPort!
    const server = createServer((request, response) =>
      this.#statusRequest(request, response)
    )
    try {
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject)
        server.listen(port, "127.0.0.1", () => {
          server.off("error", reject)
          resolve()
        })
      })
      this.#status = server
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      this.#statusWarning =
        code === "EADDRINUSE"
          ? `The status port ${port} is busy: does another smith forward run? The Smith web page does not see this one.`
          : `No status endpoint: ${(error as Error).message}`
    }
  }

  #statusRequest(
    request: IncomingMessage,
    response: import("node:http").ServerResponse
  ) {
    const host = (request.headers.host ?? "").replace(/:\d+$/, "")
    // A DNS name that points to 127.0.0.1 must not read it (DNS rebinding).
    if (!["127.0.0.1", "localhost", "[::1]"].includes(host)) {
      response.writeHead(403).end()
      return
    }
    const origin = request.headers.origin
    if (origin !== undefined && origin !== this.options.hub) {
      response.writeHead(403, { "content-type": "text/plain" })
      response.end("Only the Smith hub's page can read this.")
      return
    }
    const cors: Record<string, string> = origin
      ? {
          "access-control-allow-origin": origin,
          vary: "Origin",
          // Chrome asks before a public page reaches the local network.
          "access-control-allow-private-network": "true",
        }
      : {}
    const path = new URL(request.url ?? "/", "http://localhost").pathname
    if (path !== "/smith-forward") {
      response.writeHead(404, cors).end()
      return
    }
    if (request.method === "OPTIONS") {
      response.writeHead(204, {
        ...cors,
        "access-control-allow-methods": "GET",
        "access-control-max-age": "600",
      })
      response.end()
      return
    }
    if (request.method !== "GET") {
      response.writeHead(405, cors).end()
      return
    }
    response.writeHead(200, {
      ...cors,
      "content-type": "application/json",
      "cache-control": "no-store",
    })
    response.end(JSON.stringify(this.statusBody()))
  }

  /** What `GET /smith-forward` answers. */
  statusBody() {
    return {
      ok: true,
      hub: this.options.hub,
      ports: [...this.#entries.values()]
        .filter((entry) => entry.state === "ready")
        .map((entry) => ({
          port: entry.target.port,
          ...(entry.localPort !== entry.target.port
            ? { localPort: entry.localPort }
            : {}),
          machineId: entry.target.machineId,
        })),
    }
  }

  status(): ForwardStatus {
    return {
      hub: this.options.hub,
      hubState: this.#hubState,
      ...(this.#hubError ? { hubError: this.#hubError } : {}),
      warnings: [
        ...(this.#statusWarning ? [this.#statusWarning] : []),
        ...this.#warnings,
      ],
      entries: [...this.#entries.values()]
        .sort((left, right) => left.target.port - right.target.port)
        .map((entry) => ({
          port: entry.target.port,
          ...(entry.localPort !== undefined
            ? { localPort: entry.localPort }
            : {}),
          machineId: entry.target.machineId,
          machineLabel: entry.target.machineLabel,
          project: entry.target.project,
          ...(entry.target.label ? { label: entry.target.label } : {}),
          state: entry.state,
          ...(entry.message ? { message: entry.message } : {}),
          open: entry.open,
          ...(entry.lastError ? { lastError: entry.lastError } : {}),
        })),
    }
  }

  async stop() {
    this.#stopped = true
    if (this.#timer) clearTimeout(this.#timer)
    for (const socket of this.#sockets) socket.destroy()
    const servers = [...this.#entries.values()].flatMap(
      (entry) => entry.servers
    )
    this.#entries.clear()
    await Promise.all([
      ...servers.map(closeServer),
      ...(this.#status ? [closeServer(this.#status)] : []),
    ])
  }
}

/**
 * The live table, as lines. Without `counts` (output that is not a
 * terminal), it leaves out the open connections, so it changes less often.
 */
export function formatStatus(status: ForwardStatus, counts = true) {
  const hub =
    status.hubState === "connected"
      ? "connected"
      : status.hubState === "connecting"
        ? "connecting…"
        : `unreachable (${status.hubError ?? "no answer"}); trying again`
  const lines = [`smith forward → ${status.hub}: ${hub}`]
  if (status.entries.length === 0)
    lines.push(
      status.hubState === "connected"
        ? "  No dev servers yet. They come when an agent starts one."
        : ""
    )
  const rows = status.entries.map((entry) => {
    const where = [
      entry.machineLabel,
      entry.project,
      entry.label && entry.label !== entry.project ? entry.label : "",
    ]
      .filter(Boolean)
      .join(" / ")
    const local = `localhost:${entry.localPort ?? entry.port}`
    const state =
      entry.state === "ready"
        ? [
            entry.lastError ? `error: ${entry.lastError}` : "ready",
            counts && entry.open ? `${entry.open} open` : "",
            entry.message ?? "",
          ]
            .filter(Boolean)
            .join(" · ")
        : (entry.message ?? entry.state)
    return [
      local,
      `${where}${entry.localPort && entry.localPort !== entry.port ? ` :${entry.port}` : ""}`,
      state,
    ]
  })
  const width = (column: number) =>
    Math.max(0, ...rows.map((row) => row[column]!.length))
  for (const row of rows)
    lines.push(
      `  ${row[0]!.padEnd(width(0))}  →  ${row[1]!.padEnd(width(1))}  ${row[2]}`
    )
  for (const warning of status.warnings) lines.push(`  ! ${warning}`)
  lines.push("Ctrl-C stops.")
  return lines.filter((line, index) => index === 0 || line !== "")
}

/** `smith forward …`: runs until Ctrl-C. Returns the exit code. */
export async function forwardCommand(argv: readonly string[]) {
  const options = parseForwardArgs(argv)
  if (options === "help") {
    console.log(FORWARD_HELP)
    return 0
  }
  if (typeof options === "string") {
    console.error(options)
    console.error("Run smith forward --help for the options.")
    return 2
  }
  const tty = process.stdout.isTTY
  let shown: string[] = []
  const render = () => {
    const lines = formatStatus(forwarder.status(), tty)
    if (lines.join("\n") === shown.join("\n")) return
    if (tty && shown.length)
      process.stdout.write(`\x1b[${shown.length}F\x1b[0J`)
    process.stdout.write(`${lines.join("\n")}\n`)
    shown = lines
  }
  let renderTimer: NodeJS.Timeout | undefined
  const scheduleRender = () => {
    renderTimer ??= setTimeout(() => {
      renderTimer = undefined
      render()
    }, 100)
  }
  const forwarder = new Forwarder(options, scheduleRender)
  await forwarder.start()
  render()
  await new Promise<void>((resolve) => {
    const stop = () => resolve()
    // The launcher (bin/smith.mjs) sends the signal again: keep the handler.
    for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const)
      process.on(signal, stop)
  })
  if (renderTimer) clearTimeout(renderTimer)
  await forwarder.stop()
  return 0
}
