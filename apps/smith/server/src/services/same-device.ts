/**
 * Whether a request comes from a browser on this machine. The web client
 * then loads the Preview and dev server links from `http://localhost`, not
 * through a Tailscale Serve port.
 *
 * - A loopback peer without forwarded headers is this machine.
 * - Tailscale Serve connects from loopback and adds `X-Forwarded-For` with
 *   the client's tailnet IP (https://tailscale.com/s/serve-headers). The
 *   client is this machine when that IP is one of this machine's tailnet
 *   IPs (`tailscale ip`).
 * - The addresses of this machine's network interfaces count too, so a
 *   browser that opens Smith at the machine's LAN address is this machine.
 * - A peer that is not loopback is this machine only when its own address
 *   is a tailnet IP of this machine. Its forwarded headers do not count:
 *   any client can send them.
 */
import type { IncomingHttpHeaders, IncomingMessage } from "node:http"
import { networkInterfaces } from "node:os"

import { runTailscaleCli, type TailscaleRunner } from "./tailscale-serve.ts"

const CACHE_MS = 60_000
const IP_TIMEOUT_MS = 5_000

/** An IP address without zone, brackets, and IPv4-mapped prefix, lower case. */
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

/** The client that the nearest proxy saw: the last `X-Forwarded-For` entry. */
function forwardedClient(headers: IncomingHttpHeaders) {
  const entries = header(headers, "x-forwarded-for")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean)
  return entries.length > 0 ? normalizeIp(entries.at(-1)) : undefined
}

/** The request has headers that only a proxy such as Tailscale Serve adds. */
function proxied(headers: IncomingHttpHeaders) {
  return (
    headers["x-forwarded-for"] !== undefined ||
    headers["x-forwarded-host"] !== undefined ||
    headers.forwarded !== undefined ||
    Object.keys(headers).some((name) => name.startsWith("tailscale-"))
  )
}

/**
 * The check for one request. `selfIps` gives this machine's tailnet IPs; it
 * runs only when the answer needs them.
 */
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

/**
 * The address of the browser's computer: the peer, or behind a proxy on
 * loopback (Tailscale Serve), the client that the proxy saw. Undefined for
 * a loopback peer without a proxy, and for a proxy without the header.
 */
export function clientIp(
  peer: string | undefined,
  headers: IncomingHttpHeaders
) {
  if (!isLoopbackIp(peer)) return normalizeIp(peer) || undefined
  return forwardedClient(headers)
}

/** Parses `tailscale ip`: one address on each line. */
export function parseTailscaleIps(output: string) {
  return output
    .split(/\s+/)
    .map((line) => normalizeIp(line))
    .filter(
      (ip) => /^[\da-f.:]+$/.test(ip) && (ip.includes(".") || ip.includes(":"))
    )
}

/** The addresses of this machine's network interfaces, without loopback. */
export function interfaceIps() {
  return Object.values(networkInterfaces())
    .flatMap((entries) => entries ?? [])
    .map((entry) => normalizeIp(entry.address))
    .filter((ip) => ip && !isLoopbackIp(ip))
}

/**
 * This machine's tailnet IPs and interface addresses, cached for a minute.
 * Without Tailscale, only the interface addresses.
 */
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
