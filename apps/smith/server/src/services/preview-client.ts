/**
 * Which of the hub's machines the browser runs on, for
 * `GET /api/preview/client`. Then the hub can forward dev servers to
 * `http://localhost:<port>` on that machine (`preview-reverse.ts`).
 *
 * - Same device (`same-device.ts`): the hub's own machine, `local`.
 * - Else the browser's address: the peer, or behind Tailscale Serve the
 *   `X-Forwarded-For` client. (The `Tailscale-User-*` headers name the
 *   user, not the device, so they do not help.)
 * - With Tailscale, `tailscale whois --json <ip>` gives the device's names
 *   and tailnet IPs.
 * - A machine matches when its own addresses (each machine tells them at
 *   `/api/preview/reverse/info`), the host of its SSH target, the IPs of
 *   that host, or its host name match the browser's device.
 * - A tailnet device that is not a machine is a candidate for Add Machine.
 */
import { lookup } from "node:dns/promises"
import type { IncomingMessage } from "node:http"
import { isIP } from "node:net"
import { userInfo } from "node:os"

import type { MachineInfo, MachineManager } from "../machines/manager.ts"
import { PREVIEW_REVERSE_FEATURE } from "./preview-reverse.ts"
import { clientIp, normalizeIp, type SameDevice } from "./same-device.ts"
import { runTailscaleCli, type TailscaleRunner } from "./tailscale-serve.ts"

const CACHE_MS = 60_000
const FACTS_CACHE_MS = 5 * 60_000
const WHOIS_TIMEOUT_MS = 3_000
const LOOKUP_TIMEOUT_MS = 2_000

/** A tailnet device from `tailscale whois --json`. */
export type WhoisNode = {
  /** The MagicDNS name without the tailnet, as `macbook-air`. */
  name: string
  /** The full MagicDNS name, as `macbook-air.tail1234.ts.net`. */
  dnsName: string
  /** The OS host name, as `Alis-MacBook-Air`. */
  hostName: string
  ips: string[]
}

export type PreviewClient = {
  machineId?: string
  machineLabel?: string
  /** A tailnet device that is not a machine: the target for Add Machine. */
  candidate?: { host: string; user: string }
}

/** What the hub knows of a machine, to match the browser's device. */
export type MachineFacts = {
  id: string
  label: string
  target: string
  /** The machine's OS host name. */
  hostname?: string
  /** The machine's own addresses (tailnet and interfaces). */
  ips?: readonly string[]
  /** The addresses of the SSH target's host. */
  resolved?: readonly string[]
}

function text(value: unknown) {
  return typeof value === "string" ? value : ""
}

/** Parses `tailscale whois --json <ip>`. Undefined when it is not a node. */
export function parseWhois(output: string): WhoisNode | undefined {
  let value: { Node?: Record<string, unknown> }
  try {
    value = JSON.parse(output) as typeof value
  } catch {
    return undefined
  }
  const node = value?.Node
  if (!node || typeof node !== "object") return undefined
  const dnsName = text(node.Name).replace(/\.$/, "").toLowerCase()
  const name = (
    text(node.ComputedName) ||
    dnsName.split(".")[0] ||
    ""
  ).toLowerCase()
  const hostinfo = (node.Hostinfo ?? {}) as Record<string, unknown>
  const ips = Array.isArray(node.Addresses)
    ? node.Addresses.flatMap((entry) =>
        typeof entry === "string"
          ? [normalizeIp(entry.replace(/\/\d+$/, ""))]
          : []
      )
    : []
  if (!name && ips.length === 0) return undefined
  return { name, dnsName, hostName: text(hostinfo.Hostname), ips }
}

/** The host of an SSH target: `ssh://ali@host:22` gives `host`. */
export function targetHost(target: string) {
  return target
    .trim()
    .replace(/^ssh:\/\//, "")
    .replace(/^[^@]*@/, "")
    .replace(/:\d+$/, "")
    .replace(/^\[|\]$/g, "")
    .toLowerCase()
}

/** A host name without `.local` or `.lan`, lower case. */
function plainHostName(name: string) {
  return name
    .trim()
    .toLowerCase()
    .replace(/\.(local|lan|home)$/, "")
}

/**
 * The machine of the browser's device, or undefined. `ip` is the
 * browser's address, `whois` its tailnet node when Tailscale knows it.
 */
export function matchMachine(
  ip: string,
  whois: WhoisNode | undefined,
  machines: readonly MachineFacts[]
) {
  const deviceIps = new Set([normalizeIp(ip), ...(whois?.ips ?? [])])
  const names = new Set(
    [whois?.name, whois?.dnsName, plainHostName(whois?.hostName ?? "")].filter(
      (name): name is string => Boolean(name)
    )
  )
  const hasIp = (list: readonly string[] | undefined) =>
    (list ?? []).some((entry) => deviceIps.has(normalizeIp(entry)))
  const rules: Array<(machine: MachineFacts) => boolean> = [
    // The machine's own addresses: the surest.
    (machine) => hasIp(machine.ips),
    // The SSH target is the device's address or MagicDNS name.
    (machine) => {
      const host = targetHost(machine.target)
      if (
        deviceIps.has(normalizeIp(host)) ||
        names.has(host) ||
        names.has(plainHostName(host))
      )
        return true
      // `macbook-air.tail1234.ts.net` and `macbook-air` are one device.
      return (
        Boolean(whois?.name) &&
        !isIP(host) &&
        host.endsWith(".ts.net") &&
        host.split(".")[0] === whois?.name
      )
    },
    (machine) => hasIp(machine.resolved),
    (machine) =>
      Boolean(machine.hostname) &&
      names.has(plainHostName(machine.hostname ?? "")),
  ]
  for (const rule of rules) {
    const found = machines.find(rule)
    if (found) return found
  }
  return undefined
}

type Facts = { at: number; value: Promise<{ ips: string[]; hostname: string }> }

/** Finds the browser's machine for a request; cached for a minute. */
export class PreviewClients {
  readonly #sameDevice: Pick<SameDevice, "check">
  readonly #machines: Pick<MachineManager, "list" | "get">
  readonly #run: TailscaleRunner
  readonly #lookup: (host: string) => Promise<string[]>
  readonly #now: () => number
  readonly #user: string
  readonly #localLabel: () => string
  readonly #cache = new Map<
    string,
    { at: number; value: Promise<PreviewClient> }
  >()
  readonly #facts = new Map<string, Facts>()

  constructor(options: {
    sameDevice: Pick<SameDevice, "check">
    machines: Pick<MachineManager, "list" | "get">
    /** The hub's own label now (`machines/local-label.ts`). */
    localLabel: () => string
    run?: TailscaleRunner
    lookup?: (host: string) => Promise<string[]>
    now?: () => number
    /** The SSH user of a candidate; the hub's own user by default. */
    user?: string
  }) {
    this.#sameDevice = options.sameDevice
    this.#machines = options.machines
    this.#localLabel = options.localLabel
    this.#run = options.run ?? runTailscaleCli
    this.#lookup = options.lookup ?? lookupHost
    this.#now = options.now ?? Date.now
    this.#user = options.user ?? safeUser()
  }

  async find(
    request: Pick<IncomingMessage, "headers" | "socket">
  ): Promise<PreviewClient> {
    if (await this.#sameDevice.check(request))
      return { machineId: "local", machineLabel: this.#localLabel() }
    const ip = clientIp(request.socket.remoteAddress, request.headers)
    if (!ip) return {}
    const now = this.#now()
    const cached = this.#cache.get(ip)
    if (cached && now - cached.at < CACHE_MS) return cached.value
    const value = this.#find(ip).catch(() => ({}))
    this.#cache.set(ip, { at: now, value })
    if (this.#cache.size > 256)
      this.#cache.delete(this.#cache.keys().next().value!)
    return value
  }

  async #find(ip: string): Promise<PreviewClient> {
    const [whois, machines] = await Promise.all([
      this.#run(["whois", "--json", ip], { timeoutMs: WHOIS_TIMEOUT_MS })
        .then(parseWhois)
        .catch(() => undefined),
      Promise.all(
        this.#machines.list().map((info) => this.#machineFacts(info))
      ),
    ])
    const found = matchMachine(ip, whois, machines)
    if (found) return { machineId: found.id, machineLabel: found.label }
    if (whois?.name)
      return {
        candidate: { host: whois.name, user: this.#user },
      }
    return {}
  }

  async #machineFacts(info: MachineInfo): Promise<MachineFacts> {
    const host = targetHost(info.target)
    const [own, resolved] = await Promise.all([
      this.#ownFacts(info),
      isIP(host) ? Promise.resolve([host]) : this.#lookup(host).catch(() => []),
    ])
    return {
      id: info.id,
      label: info.label,
      target: info.target,
      hostname: own.hostname || info.summary?.hostname || "",
      ips: own.ips,
      resolved,
    }
  }

  /** The machine's own addresses, from the machine; cached. */
  #ownFacts(info: MachineInfo) {
    const empty = { ips: [] as string[], hostname: "" }
    if (
      info.state !== "online" ||
      !info.features?.includes(PREVIEW_REVERSE_FEATURE)
    )
      return Promise.resolve(empty)
    const now = this.#now()
    const cached = this.#facts.get(info.id)
    if (cached && now - cached.at < FACTS_CACHE_MS) return cached.value
    const value = (async () => {
      const answer = (await this.#machines
        .get(info.id)
        ?.request("GET", "/api/preview/reverse/info", { timeoutMs: 3000 })) as
        | { ips?: unknown; hostname?: unknown }
        | undefined
      return {
        ips: Array.isArray(answer?.ips)
          ? answer.ips.filter((ip): ip is string => typeof ip === "string")
          : [],
        hostname: text(answer?.hostname),
      }
    })().catch(() => {
      this.#facts.delete(info.id)
      return empty
    })
    this.#facts.set(info.id, { at: now, value })
    return value
  }
}

async function lookupHost(host: string) {
  if (!host) return []
  const answer = await Promise.race([
    lookup(host, { all: true }),
    new Promise<never>((_, reject) =>
      setTimeout(
        () => reject(new Error("lookup timed out")),
        LOOKUP_TIMEOUT_MS
      ).unref()
    ),
  ])
  return answer.map((entry) => normalizeIp(entry.address))
}

function safeUser() {
  try {
    return userInfo().username
  } catch {
    return ""
  }
}
