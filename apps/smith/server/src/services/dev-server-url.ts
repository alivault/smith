import { connect } from "node:net"
import { setTimeout as delay } from "node:timers/promises"

import type { ConversationId } from "@earendil-works/pi-durable"

import { agentIdOf, type HostServices } from "../extensions/host.ts"
import { plainText } from "./job-log.ts"

export type PreviewAvailableEvent = {
  type: "preview_available"
  agentId: string
  cwd: string
  port: number
  path: string
  source?: PreviewSource
}

export type PreviewSource = { kind: "job"; name: string } | { kind: "browser" }

const LOCAL_URL =
  /\bhttps?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\]):(\d{2,5})(\/[^\s"'<>`)\]]*)?/gi

export function findLocalUrls(text: string) {
  const found: Array<{ port: number; path: string }> = []
  for (const match of plainText(text).matchAll(LOCAL_URL)) {
    const port = Number(match[1])
    if (port <= 0 || port >= 65536) continue
    if (found.some((entry) => entry.port === port)) continue
    found.push({ port, path: match[2] ?? "/" })
  }
  return found
}

export function isListening(port: number, timeoutMs = 1000) {
  return new Promise<boolean>((resolve) => {
    const socket = connect({ host: "localhost", port })
    const done = (listening: boolean) => {
      socket.destroy()
      resolve(listening)
    }
    socket.setTimeout(timeoutMs, () => done(false))
    socket.once("connect", () => done(true))
    socket.once("error", () => done(false))
  })
}

const MAX_CHECKED_PORTS = 32

export async function listeningPorts(ports: readonly unknown[]) {
  const valid = [
    ...new Set(
      ports
        .map((port) => (typeof port === "string" ? Number(port) : port))
        .filter(
          (port): port is number =>
            typeof port === "number" &&
            Number.isInteger(port) &&
            port > 0 &&
            port < 65536
        )
    ),
  ].slice(0, MAX_CHECKED_PORTS)
  const results = await Promise.all(valid.map((port) => isListening(port, 500)))
  return valid.filter((_, index) => results[index])
}

export async function isSmithServer(port: number, timeoutMs = 1000) {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/api/system/health`, {
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (!response.ok) return false
    const health = (await response.json()) as { engine?: unknown }
    return health.engine === "pi-durable"
  } catch {
    return false
  }
}

export async function announcePreview(
  services: Pick<HostServices, "agents" | "events">,
  conversationId: ConversationId,
  cwd: string,
  url: { port: number; path: string },
  source?: PreviewSource
) {
  let listening = false
  for (let attempt = 0; attempt < 5 && !listening; attempt += 1) {
    if (attempt > 0) await delay(1000)
    listening = await isListening(url.port)
  }
  if (!listening || (await isSmithServer(url.port))) return false
  const agentId =
    services.agents.current(agentIdOf(conversationId)) ??
    agentIdOf(conversationId)
  const event: PreviewAvailableEvent = {
    type: "preview_available",
    agentId,
    cwd,
    port: url.port,
    path: url.path,
    ...(source ? { source } : {}),
  }
  services.events.push(event, { agentId })
  return true
}

const SCAN_LIMIT = 64 * 1024

export class DevServerScanner {
  #scanned = 0
  #tail = ""
  readonly #seen = new Set<number>()
  readonly #onFound: (url: { port: number; path: string }) => void

  constructor(onFound: (url: { port: number; path: string }) => void) {
    this.#onFound = onFound
  }

  output(data: string) {
    if (this.#scanned >= SCAN_LIMIT) return
    this.#scanned += data.length
    const text = this.#tail + data
    const lineEnd = text.lastIndexOf("\n")
    this.#tail = lineEnd < 0 ? text.slice(-512) : text.slice(lineEnd + 1)
    const complete = lineEnd < 0 ? "" : text.slice(0, lineEnd)
    for (const url of findLocalUrls(complete)) {
      if (this.#seen.has(url.port)) continue
      this.#seen.add(url.port)
      this.#onFound(url)
    }
  }
}
