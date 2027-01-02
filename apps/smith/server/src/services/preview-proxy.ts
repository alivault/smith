import {
  createServer,
  request as httpRequest,
  type Agent,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type OutgoingHttpHeaders,
  type Server,
  type ServerResponse,
} from "node:http"
import { connect as netConnect, type AddressInfo, type Socket } from "node:net"
import type { Duplex, Readable } from "node:stream"

import type { MachineManager } from "../machines/manager.ts"
import type { Security } from "../security.ts"
import { isSmithServer } from "./dev-server-url.ts"
import { previewPage } from "./preview-background.ts"
import { serveTarget, type TailscaleServe } from "./tailscale-serve.ts"

export const PREVIEW_PROXY_HEADER = "x-smith-preview-proxy"
const PREVIEW_ORIGIN_HEADER = "x-smith-preview-origin"

const LOCAL_MACHINE_ID = "local"
const MAX_LISTENERS = 32

export function previewProxyRoute(url: string) {
  const match = /^\/api\/preview-proxy\/(\d{1,5})(\/[^?#]*)?(\?[^#]*)?$/.exec(
    url
  )
  if (!match) return undefined
  const port = Number(match[1])
  if (!validPort(port)) return undefined
  return { port, path: `${match[2] ?? "/"}${match[3] ?? ""}` }
}

export function validPort(port: unknown): port is number {
  return (
    typeof port === "number" &&
    Number.isInteger(port) &&
    port > 0 &&
    port < 65536
  )
}

const HOP_BY_HOP = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "host",
  "origin",
  "referer",
  PREVIEW_PROXY_HEADER,
  PREVIEW_ORIGIN_HEADER,
])

type Target = {
  endpoint: { host: string; port: number } | { socketPath: string }
  agent?: Agent | false
  path: string
  headers: OutgoingHttpHeaders
  socket: () => Socket
}

function localHeaders(headers: IncomingHttpHeaders, port: number) {
  const result: OutgoingHttpHeaders = {}
  for (const [key, value] of Object.entries(headers))
    if (value !== undefined && !HOP_BY_HOP.has(key)) result[key] = value
  result.host = `localhost:${port}`
  if (headers.origin || headers[PREVIEW_ORIGIN_HEADER])
    result.origin = `http://localhost:${port}`
  return result
}

function localTarget(
  headers: IncomingHttpHeaders,
  port: number,
  path: string
): Target {
  return {
    endpoint: { host: "localhost", port },
    path,
    headers: localHeaders(headers, port),
    socket: () => netConnect({ host: "localhost", port }),
  }
}

function previewResponseHeaders(headers: IncomingHttpHeaders, port: number) {
  const result: OutgoingHttpHeaders = { ...headers }
  delete result.connection
  delete result["keep-alive"]
  delete result["x-frame-options"]
  const policy = result["content-security-policy"]
  if (typeof policy === "string") {
    const kept = policy
      .split(";")
      .filter((part) => !/^\s*frame-ancestors\b/i.test(part))
      .join(";")
    if (kept.trim()) result["content-security-policy"] = kept
    else delete result["content-security-policy"]
  }
  const location = result.location
  if (typeof location === "string") {
    const own = new RegExp(
      `^https?://(?:localhost|127\\.0\\.0\\.1|\\[::1\\]):${port}(?=/|$)`,
      "i"
    )
    result.location = location.replace(own, "") || "/"
  }
  return result
}

export function previewReply(
  request: { method?: string; headers: IncomingHttpHeaders },
  reply: IncomingMessage,
  port: number,
  inject: boolean
): { status: number; headers: OutgoingHttpHeaders; body: Readable } {
  const headers = previewResponseHeaders(reply.headers, port)
  const page = inject ? previewPage(request, reply, headers) : undefined
  if (page) return { status: 200, headers: page.headers, body: page.body }
  return { status: reply.statusCode ?? 502, headers, body: reply }
}

function sendText(response: ServerResponse, status: number, text: string) {
  if (response.headersSent) {
    response.destroy()
    return
  }
  response.writeHead(status, { "content-type": "text/plain; charset=utf-8" })
  response.end(text)
}

function forwardHttp(
  request: IncomingMessage,
  response: ServerResponse,
  target: Target,
  port: number,
  label: string,
  inject = false
) {
  const upstream = httpRequest(
    {
      ...target.endpoint,
      ...(target.agent !== undefined ? { agent: target.agent } : {}),
      method: request.method,
      path: target.path,
      headers: target.headers,
    },
    (reply) => {
      const answer = previewReply(request, reply, port, inject)
      response.writeHead(answer.status, answer.headers)
      if (answer.body !== reply)
        answer.body.once("error", () => response.destroy())
      answer.body.pipe(response)
    }
  )
  upstream.on("error", (error: NodeJS.ErrnoException) => {
    sendText(
      response,
      502,
      error.code === "ECONNREFUSED"
        ? `Nothing listens on port ${port} on ${label}. Start the dev server, then reload.`
        : `${label}: ${error.message}`
    )
  })
  response.once("close", () => {
    if (!upstream.writableFinished || !response.writableFinished)
      upstream.destroy()
  })
  request.pipe(upstream)
}

function forwardUpgrade(
  request: IncomingMessage,
  socket: Duplex,
  head: Buffer,
  target: Target
) {
  let upstream: Socket
  try {
    upstream = target.socket()
  } catch {
    socket.destroy()
    return
  }
  upstream.once("connect", () => {
    const headers: OutgoingHttpHeaders = {
      ...target.headers,
      connection: "Upgrade",
      upgrade: request.headers.upgrade ?? "websocket",
    }
    const lines = [
      `${request.method} ${target.path} HTTP/${request.httpVersion}`,
      ...Object.entries(headers).flatMap(([key, value]) =>
        value === undefined
          ? []
          : Array.isArray(value)
            ? value.map((item) => `${key}: ${item}`)
            : [`${key}: ${value}`]
      ),
    ]
    upstream.write(`${lines.join("\r\n")}\r\n\r\n`)
    if (head.length > 0) upstream.write(head)
    upstream.pipe(socket)
    socket.pipe(upstream)
  })
  upstream.once("close", () => socket.destroy())
  socket.once("close", () => upstream.destroy())
  upstream.once("error", () => socket.destroy())
  socket.once("error", () => upstream.destroy())
}

export function handlePreviewProxy(
  request: IncomingMessage,
  response: ServerResponse
) {
  const route = previewProxyRoute(request.url ?? "")
  if (!route) return false
  if (request.headers[PREVIEW_PROXY_HEADER] !== "1") {
    sendText(response, 403, "Only the Smith hub can use the preview proxy.")
    return true
  }
  forwardHttp(
    request,
    response,
    localTarget(request.headers, route.port, route.path),
    route.port,
    "this machine"
  )
  return true
}

export function upgradePreviewProxy(
  request: IncomingMessage,
  socket: Duplex,
  head: Buffer
) {
  const route = previewProxyRoute(request.url ?? "")
  if (!route) return false
  if (request.headers[PREVIEW_PROXY_HEADER] !== "1") {
    socket.destroy()
    return true
  }
  forwardUpgrade(
    request,
    socket,
    head,
    localTarget(request.headers, route.port, route.path)
  )
  return true
}

export class TailscalePreviewError extends Error {}

type Listener = {
  server: Server
  port: number
  used: number
  serve?: Promise<number>
}

export type OpenedPreview = {
  port: number
  url?: string
}

export class PreviewProxy {
  readonly #host: string
  readonly #machines: MachineManager
  readonly #security: Security
  readonly #serve: TailscaleServe | undefined
  readonly #listeners = new Map<string, Promise<Listener>>()

  constructor(
    host: string,
    machines: MachineManager,
    security: Security,
    serve?: TailscaleServe
  ) {
    this.#host = host
    this.#machines = machines
    this.#security = security
    this.#serve = serve
  }

  async open(
    machineId: string,
    port: number,
    tailscaleHost?: string
  ): Promise<OpenedPreview> {
    if (machineId !== LOCAL_MACHINE_ID && !this.#machines.get(machineId))
      throw new Error(`Unknown machine: ${machineId}`)
    if (machineId === LOCAL_MACHINE_ID && (await isSmithServer(port)))
      throw new Error(
        `Port ${port} is a Smith server, not a dev server. Enter the address of your dev server.`
      )
    const key = `${machineId}:${port}`
    let listener = this.#listeners.get(key)
    if (!listener) {
      listener = this.#listen(machineId, port)
      this.#listeners.set(key, listener)
      listener.catch(() => this.#listeners.delete(key))
      void this.#trim()
    }
    const opened = await listener
    opened.used = Date.now()
    if (!tailscaleHost) return { port: opened.port }
    const servePort = await this.#tailscale(opened)
    return { port: opened.port, url: `https://${tailscaleHost}:${servePort}` }
  }

  async #tailscale(listener: Listener) {
    const serve = this.#serve
    if (!serve)
      throw new TailscalePreviewError(
        "This Smith cannot share previews over Tailscale HTTPS."
      )
    if (!listener.serve) {
      const added = serve.add(
        listener.port,
        serveTarget(this.#host, listener.port)
      )
      listener.serve = added
      added.catch(() => {
        if (listener.serve === added) listener.serve = undefined
      })
    }
    try {
      return await listener.serve
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      throw new TailscalePreviewError(
        `Smith could not share the preview over Tailscale HTTPS: tailscale serve failed (${reason}).`
      )
    }
  }

  async #closeListener(listener: Listener) {
    await new Promise<void>((resolve) => {
      listener.server.close(() => resolve())
      listener.server.closeAllConnections()
    })
    const serve = listener.serve
    listener.serve = undefined
    if (serve && this.#serve) {
      const servePort = await serve.catch(() => undefined)
      if (servePort !== undefined)
        await this.#serve.remove(servePort).catch(() => {})
    }
  }

  async #trim() {
    if (this.#listeners.size <= MAX_LISTENERS) return
    const entries = await Promise.all(
      [...this.#listeners].map(async ([key, listener]) => ({
        key,
        listener: await listener.catch(() => undefined),
      }))
    )
    entries
      .filter((entry) => entry.listener)
      .sort((left, right) => left.listener!.used - right.listener!.used)
      .slice(0, this.#listeners.size - MAX_LISTENERS)
      .forEach((entry) => {
        this.#listeners.delete(entry.key)
        void this.#closeListener(entry.listener!)
      })
  }

  #target(
    machineId: string,
    port: number,
    request: IncomingMessage
  ): Target | string {
    const path = request.url ?? "/"
    if (machineId === LOCAL_MACHINE_ID)
      return localTarget(request.headers, port, path)
    const connection = this.#machines.get(machineId)
    if (!connection) return `Unknown machine: ${machineId}`
    let remote: ReturnType<typeof connection.endpoint>
    try {
      remote = connection.endpoint()
    } catch (error) {
      return error instanceof Error ? error.message : String(error)
    }
    const headers: OutgoingHttpHeaders = {}
    for (const [key, value] of Object.entries(request.headers))
      if (value !== undefined && !HOP_BY_HOP.has(key)) headers[key] = value
    headers.host = "127.0.0.1"
    headers[PREVIEW_PROXY_HEADER] = "1"
    if (request.headers.origin) headers[PREVIEW_ORIGIN_HEADER] = "1"
    return {
      endpoint: remote.endpoint,
      agent: remote.agent,
      path: `/api/preview-proxy/${port}${path}`,
      headers,
      socket: () => connection.socket(),
    }
  }

  #label(machineId: string) {
    return machineId === LOCAL_MACHINE_ID
      ? "this machine"
      : (this.#machines.get(machineId)?.profile.label ?? machineId)
  }

  async #listen(machineId: string, port: number): Promise<Listener> {
    const server = createServer((request, response) => {
      try {
        this.#security.check(request)
      } catch {
        sendText(response, 403, "Not allowed")
        return
      }
      const target = this.#target(machineId, port, request)
      if (typeof target === "string") {
        sendText(response, 503, target)
        return
      }
      forwardHttp(request, response, target, port, this.#label(machineId), true)
    })
    server.on("upgrade", (request: IncomingMessage, socket: Duplex, head) => {
      try {
        this.#security.check(request)
      } catch {
        socket.destroy()
        return
      }
      const target = this.#target(machineId, port, request)
      if (typeof target === "string") {
        socket.destroy()
        return
      }
      forwardUpgrade(request, socket, head as Buffer, target)
    })
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject)
      server.listen(0, this.#host, () => {
        server.off("error", reject)
        resolve()
      })
    })
    return {
      server,
      port: (server.address() as AddressInfo).port,
      used: Date.now(),
    }
  }

  async close() {
    const listeners = await Promise.all(
      [...this.#listeners.values()].map((listener) =>
        listener.catch(() => undefined)
      )
    )
    this.#listeners.clear()
    await Promise.all(
      listeners
        .filter((listener) => listener !== undefined)
        .map((listener) => this.#closeListener(listener))
    )
  }
}
