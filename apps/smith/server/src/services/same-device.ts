import type { IncomingHttpHeaders, IncomingMessage } from "node:http"
import { networkInterfaces } from "node:os"

import { runTailscaleCli, type TailscaleRunner } from "./tailscale-serve.ts"

const CACHE_MS = 60_000
const IP_TIMEOUT_MS = 5_000

export function normalizeIp(address: string | undefined) {
  let ip = (address ?? "").trim().toLowerCase()
  if (ip.startsWith("[") && ip.includes("]")) ip = ip.slice(1, ip.indexOf("]"))
  ip = ip.replace(/%.*$/, "")
  if (ip.startsWith("::ffff:") && ip.includes(".")) ip = ip.slice(7)
  return ip
}

export function isLoopbackIp(address: string | undefined) {
  const ip = normalizeIp(address)
  return ip === "::1" || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(ip)
}

function header(headers: IncomingHttpHeaders, name: string) {
  const value = headers[name]
  return Array.isArray(value) ? value.join(",") : (value ?? "")
}

function forwardedClient(headers: IncomingHttpHeaders) {
  const entries = header(headers, "x-forwarded-for")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean)
  return entries.length > 0 ? normalizeIp(entries.at(-1)) : undefined
}

function proxied(headers: IncomingHttpHeaders) {
  return (
    headers["x-forwarded-for"] !== undefined ||
    headers["x-forwarded-host"] !== undefined ||
    headers.forwarded !== undefined ||
    Object.keys(headers).some((name) => name.startsWith("tailscale-"))
  )
}

export async function isSameDevice(
  peer: string | undefined,
  headers: IncomingHttpHeaders,
  selfIps: () => Promise<readonly string[]>
) {
  const contains = async (ip: string) =>
    (await selfIps()).some((own) => normalizeIp(own) === ip)
  if (!isLoopbackIp(peer)) {
    const ip = normalizeIp(peer)
    return ip ? contains(ip) : false
  }
  const client = forwardedClient(headers)
  if (client === undefined) return !proxied(headers)
  if (isLoopbackIp(client)) return true
  return contains(client)
}

export function clientIp(
  peer: string | undefined,
  headers: IncomingHttpHeaders
) {
  if (!isLoopbackIp(peer)) return normalizeIp(peer) || undefined
  return forwardedClient(headers)
}

export function parseTailscaleIps(output: string) {
  return output
    .split(/\s+/)
    .map((line) => normalizeIp(line))
    .filter(
      (ip) => /^[\da-f.:]+$/.test(ip) && (ip.includes(".") || ip.includes(":"))
    )
}

export function interfaceIps() {
  return Object.values(networkInterfaces())
    .flatMap((entries) => entries ?? [])
    .map((entry) => normalizeIp(entry.address))
    .filter((ip) => ip && !isLoopbackIp(ip))
}

export class SameDevice {
  readonly #run: TailscaleRunner
  readonly #interfaces: () => string[]
  readonly #now: () => number
  #cached: { at: number; ips: Promise<string[]> } | null = null

  constructor(
    options: {
      run?: TailscaleRunner
      interfaces?: () => string[]
      now?: () => number
    } = {}
  ) {
    this.#run = options.run ?? runTailscaleCli
    this.#interfaces = options.interfaces ?? interfaceIps
    this.#now = options.now ?? Date.now
  }

  selfIps(): Promise<string[]> {
    const now = this.#now()
    if (this.#cached && now - this.#cached.at < CACHE_MS)
      return this.#cached.ips
    const ips = this.#run(["ip"], { timeoutMs: IP_TIMEOUT_MS })
      .then(parseTailscaleIps)
      .catch(() => [])
      .then((tailnet) => [...new Set([...tailnet, ...this.#interfaces()])])
    this.#cached = { at: now, ips }
    return ips
  }

  check(request: Pick<IncomingMessage, "headers" | "socket">) {
    return isSameDevice(request.socket.remoteAddress, request.headers, () =>
      this.selfIps()
    )
  }
}
