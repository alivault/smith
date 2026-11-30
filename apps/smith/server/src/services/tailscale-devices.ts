/**
 * The devices of the user's tailnet, from `tailscale status --json`, for
 * `GET /api/tailscale/devices`. The iOS app and the web Add Machine dialog
 * list them. For each online device (and this machine), the server asks
 * `https://<dnsName>/api/system/health` whether Smith runs there behind
 * Tailscale Serve.
 *
 * `tailscale status --json` does not tell the Serve ports of a peer, so the
 * check uses only port 443.
 */
import { runTailscaleCli, type TailscaleRunner } from "./tailscale-serve.ts"

export type TailscaleSmith = { url: string; version?: string }

export type TailscaleSelf = {
  name: string
  dnsName: string
  os: string
  ips: string[]
  /** Smith on this machine over Tailscale Serve, if it answers. */
  smith: TailscaleSmith | null
}

export type TailscaleDevice = {
  id: string
  name: string
  dnsName: string
  os: string
  online: boolean
  /** ISO time. Absent when the device is online or Tailscale does not know. */
  lastSeen?: string
  ips: string[]
  smith: TailscaleSmith | null
}

export type TailscaleDevicesResponse = {
  ok: true
  available: boolean
  reason?: string
  self?: TailscaleSelf
  devices: TailscaleDevice[]
}

/** Asks one Smith URL for its health; null when it is not Smith. */
export type SmithProber = (url: string) => Promise<TailscaleSmith | null>

const STATUS_TIMEOUT_MS = 5_000
const PROBE_TIMEOUT_MS = 2_000
const PROBE_CONCURRENCY = 6
const CACHE_MS = 30_000

type StatusNode = {
  ID?: unknown
  HostName?: unknown
  DNSName?: unknown
  OS?: unknown
  Online?: unknown
  LastSeen?: unknown
  TailscaleIPs?: unknown
}

type Status = {
  BackendState?: unknown
  Self?: StatusNode
  Peer?: Record<string, StatusNode>
}

function text(value: unknown) {
  return typeof value === "string" ? value : ""
}

function nodeNames(node: StatusNode) {
  const dnsName = text(node.DNSName).replace(/\.$/, "")
  const name = dnsName.split(".")[0] || text(node.HostName)
  return { name, dnsName }
}

function nodeIps(node: StatusNode) {
  return Array.isArray(node.TailscaleIPs)
    ? node.TailscaleIPs.filter((ip): ip is string => typeof ip === "string")
    : []
}

/** An ISO time, or undefined for a missing or zero time (`0001-01-01`). */
function isoTime(value: unknown) {
  const raw = text(value)
  if (!raw || raw.startsWith("0001-")) return undefined
  const time = Date.parse(raw)
  return Number.isFinite(time) ? new Date(time).toISOString() : undefined
}

/** Why Tailscale cannot list devices, from its backend state. */
function backendReason(state: string) {
  switch (state) {
    case "Running":
      return undefined
    case "NeedsLogin":
      return "Tailscale is logged out"
    case "NeedsMachineAuth":
      return "This machine waits for approval in the Tailscale admin console"
    case "Stopped":
      return "Tailscale is stopped"
    default:
      return "Tailscale is not running"
  }
}

/** Why the tailscale command failed, in words for the user. */
export function commandReason(error: unknown) {
  const failure = error as NodeJS.ErrnoException
  if (failure.code === "ENOENT") return "Tailscale is not installed"
  const message = failure instanceof Error ? failure.message : String(error)
  if (/connect|running|not running|no such file|socket/i.test(message))
    return "Tailscale is not running"
  if (/logged out|login/i.test(message)) return "Tailscale is logged out"
  return message.split("\n")[0]?.trim() || "Tailscale did not answer"
}

/**
 * Parses `tailscale status --json` into the response, with `smith: null`
 * everywhere. The Smith check comes later.
 */
export function parseTailscaleStatus(output: string): TailscaleDevicesResponse {
  let status: Status
  try {
    status = JSON.parse(output) as Status
  } catch {
    return {
      ok: true,
      available: false,
      reason: "Tailscale gave output that is not JSON",
      devices: [],
    }
  }
  const reason = backendReason(text(status.BackendState))
  if (reason) return { ok: true, available: false, reason, devices: [] }
  const self = status.Self
  const devices = Object.values(status.Peer ?? {})
    // Mullvad exit nodes are not devices of the user.
    .filter((node) => !text(node.DNSName).endsWith(".mullvad.ts.net."))
    .map((node): TailscaleDevice => {
      const online = node.Online === true
      const lastSeen = online ? undefined : isoTime(node.LastSeen)
      return {
        id: text(node.ID) || text(node.DNSName) || text(node.HostName),
        ...nodeNames(node),
        os: text(node.OS),
        online,
        ...(lastSeen ? { lastSeen } : {}),
        ips: nodeIps(node),
        smith: null,
      }
    })
  return {
    ok: true,
    available: true,
    ...(self
      ? {
          self: {
            ...nodeNames(self),
            os: text(self.OS),
            ips: nodeIps(self),
            smith: null,
          },
        }
      : {}),
    devices,
  }
}

/** Smith first, then online, then by name. */
export function sortDevices(devices: TailscaleDevice[]) {
  return [...devices].sort(
    (a, b) =>
      Number(Boolean(b.smith)) - Number(Boolean(a.smith)) ||
      Number(b.online) - Number(a.online) ||
      a.name.localeCompare(b.name, undefined, { sensitivity: "base" }) ||
      a.dnsName.localeCompare(b.dnsName)
  )
}

/** Asks `<url>/api/system/health` with a short timeout. */
export const fetchSmithHealth: SmithProber = async (url) => {
  try {
    const response = await fetch(`${url}/api/system/health`, {
      headers: { accept: "application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    })
    if (!response.ok) return null
    const body = (await response.json()) as { ok?: unknown; version?: unknown }
    if (body?.ok !== true) return null
    return {
      url,
      ...(typeof body.version === "string" ? { version: body.version } : {}),
    }
  } catch {
    return null
  }
}

/** Runs the tasks with at most `limit` at a time. */
async function pool(tasks: Array<() => Promise<void>>, limit: number) {
  let next = 0
  const worker = async () => {
    while (next < tasks.length) await tasks[next++]!()
  }
  await Promise.all(
    Array.from({ length: Math.min(limit, tasks.length) }, worker)
  )
}

/** Adds the Smith check to a parsed response, and sorts the devices. */
export async function probeSmith(
  response: TailscaleDevicesResponse,
  probe: SmithProber,
  concurrency = PROBE_CONCURRENCY
): Promise<TailscaleDevicesResponse> {
  if (!response.available) return response
  const self = response.self ? { ...response.self } : undefined
  const devices = response.devices.map((device) => ({ ...device }))
  const targets: Array<{ dnsName: string; smith: TailscaleSmith | null }> = [
    ...(self?.dnsName ? [self] : []),
    ...devices.filter((device) => device.online && device.dnsName),
  ]
  await pool(
    targets.map((target) => async () => {
      target.smith = await probe(`https://${target.dnsName}`).catch(() => null)
    }),
    concurrency
  )
  return {
    ...response,
    ...(self ? { self } : {}),
    devices: sortDevices(devices),
  }
}

/**
 * The devices, cached for 30 seconds. Requests at the same time share one
 * run of `tailscale status` and of the Smith checks.
 */
export class TailscaleDevices {
  readonly #run: TailscaleRunner
  readonly #probe: SmithProber
  readonly #now: () => number
  #cached: { at: number; result: Promise<TailscaleDevicesResponse> } | null =
    null

  constructor(
    options: {
      run?: TailscaleRunner
      probe?: SmithProber
      now?: () => number
    } = {}
  ) {
    this.#run = options.run ?? runTailscaleCli
    this.#probe = options.probe ?? fetchSmithHealth
    this.#now = options.now ?? Date.now
  }

  list() {
    const now = this.#now()
    if (this.#cached && now - this.#cached.at < CACHE_MS)
      return this.#cached.result
    const result = this.#load()
    this.#cached = { at: now, result }
    // The cache time starts when the answer is ready.
    void result.then(() => {
      if (this.#cached?.result === result) this.#cached.at = this.#now()
    })
    return result
  }

  async #load(): Promise<TailscaleDevicesResponse> {
    let output: string
    try {
      output = await this.#run(["status", "--json"], {
        timeoutMs: STATUS_TIMEOUT_MS,
      })
    } catch (error) {
      return {
        ok: true,
        available: false,
        reason: commandReason(error),
        devices: [],
      }
    }
    return probeSmith(parseTailscaleStatus(output), this.#probe)
  }
}
