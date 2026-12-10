/**
 * The computer of this browser, as the hub sees it (`GET
 * /api/preview/client`, server/src/services/preview-client.ts): the hub's
 * own machine, another of its machines, or a tailnet device that is not a
 * machine yet. When it is a machine, the hub can forward a dev server of
 * another machine to `http://localhost:<port>` there
 * (`POST /api/preview/forward-to-client`), without `smith forward`.
 */
import {
  isLoopbackHost,
  usesLocalhost,
  type PreviewLoadFrom,
} from "@/features/smith/agent/preview-origin"
import { fetchJson } from "@/features/smith/app-shell-utils"
import { hubUrl } from "@/lib/smith/machine"

export type PreviewClient = {
  /** The browser runs on the hub's machine. */
  sameDevice: boolean
  /** The machine of the browser's computer; `local` is the hub's. */
  machineId?: string
  machineLabel?: string
  /** A tailnet device that is not a machine: the target for Add Machine. */
  candidate?: { host: string; user: string }
  /** "Open dev servers at localhost on this computer" of the machine. */
  localhostForward?: boolean
  /** The machine's Smith can listen for the hub (not an old version). */
  canForward?: boolean
}

const UNKNOWN: PreviewClient = { sameDevice: false }

export function parsePreviewClient(value: unknown): PreviewClient {
  if (typeof value !== "object" || value === null) return UNKNOWN
  const item = value as Record<string, unknown>
  const candidate = item.candidate as Record<string, unknown> | undefined
  return {
    sameDevice: item.sameDevice === true,
    ...(typeof item.machineId === "string" && item.machineId
      ? { machineId: item.machineId }
      : {}),
    ...(typeof item.machineLabel === "string" && item.machineLabel
      ? { machineLabel: item.machineLabel }
      : {}),
    ...(candidate &&
    typeof candidate.host === "string" &&
    candidate.host &&
    typeof candidate.user === "string"
      ? { candidate: { host: candidate.host, user: candidate.user } }
      : {}),
    ...(typeof item.localhostForward === "boolean"
      ? { localhostForward: item.localhostForward }
      : {}),
    ...(typeof item.canForward === "boolean"
      ? { canForward: item.canForward }
      : {}),
  }
}

/**
 * The browser runs on a machine of the hub that is not the dev server's,
 * and the hub can forward the dev server to localhost there.
 */
export function forwardsToClient(
  client: PreviewClient | undefined,
  targetMachineId: string
) {
  return Boolean(
    client?.machineId &&
    client.machineId !== targetMachineId &&
    client.localhostForward !== false &&
    client.canForward !== false
  )
}

/** The browser's computer is one of the hub's machines. */
export function clientIsMachine(client: PreviewClient | undefined) {
  return Boolean(client?.machineId)
}

/**
 * How a new tab opens a dev server, first match wins:
 * - `localhost`: the browser runs on the dev server's machine.
 * - `client`: the browser's computer is another machine of the hub; the
 *   hub forwards the port to localhost there.
 * - `helper`: ask `smith forward` on this computer. Never when the
 *   computer is a machine: no request to 127.0.0.1:3149 then.
 * - `hub`: through the hub (Tailscale Serve or the hub's host).
 * The user's "Load from" choice comes first.
 */
export type TabRoute = "localhost" | "client" | "helper" | "hub"

export function tabRoute(options: {
  targetMachineId: string
  pageHostname: string
  loadFrom: PreviewLoadFrom
  client: PreviewClient | undefined
  localhostBlocked?: boolean
}): TabRoute {
  const { targetMachineId, pageHostname, loadFrom, client } = options
  if (loadFrom === "tailscale") return "hub"
  if (loadFrom === "forward") return "helper"
  // The browser runs on the dev server's own machine.
  if (client?.machineId === targetMachineId) return "localhost"
  const local = usesLocalhost({
    machineId: targetMachineId,
    pageHostname,
    // "client" is "auto" for the hub's own dev servers.
    loadFrom: loadFrom === "client" ? "auto" : loadFrom,
    sameDevice: client?.sameDevice,
    localhostBlocked: options.localhostBlocked,
  })
  if (local) return "localhost"
  if (forwardsToClient(client, targetMachineId)) return "client"
  if (clientIsMachine(client) || isLoopbackHost(pageHostname)) return "hub"
  return "helper"
}

/**
 * With "Automatic", the Preview iframe loads the dev server at
 * `http://localhost:<port>` on this computer through the hub's forward
 * (`tabRoute` "client"), so it has the same origin and cookies as a new
 * tab. The forward puts the page script into iframe documents
 * (server/src/services/preview-frames.ts), so Back and Forward work.
 * Not when this browser blocked localhost before: then the hub's listener.
 */
export function framesFromClient(options: {
  targetMachineId: string
  pageHostname: string
  loadFrom: PreviewLoadFrom
  client: PreviewClient | undefined
  localhostBlocked?: boolean
}) {
  if (options.loadFrom !== "auto" || options.localhostBlocked) return false
  return tabRoute(options) === "client"
}

/**
 * Smith takes a message of the Preview iframe only from its window and
 * from the exact origin of the URL it loaded: the hub's listener, or
 * `http://localhost:<port>` of this preview. Not another localhost port.
 */
export function acceptsFrameMessage(
  event: { origin: string; source: unknown },
  frame: { window: unknown; origin: string }
) {
  return (
    Boolean(frame.window) &&
    event.source === frame.window &&
    Boolean(frame.origin) &&
    event.origin === frame.origin
  )
}

/** The URL at localhost on this computer, with the path of the page. */
export function clientTabUrl(port: number, src: string | undefined) {
  let path = "/"
  if (src)
    try {
      const url = new URL(src)
      path = `${url.pathname}${url.search}${url.hash}`
    } catch {
      path = src.startsWith("/") ? src : "/"
    }
  return `http://localhost:${port}${path}`
}

// One answer for the page: the computer does not change while it is open.
let request: Promise<PreviewClient> | undefined
let answer: PreviewClient | undefined

/** Ask the hub about this browser's computer (UNKNOWN on error). */
export function fetchPreviewClient() {
  request ??= fetchJson<Record<string, unknown>>(hubUrl("/api/preview/client"))
    .then(parsePreviewClient)
    .catch(() => UNKNOWN)
    .then((value) => (answer = value))
  return request
}

/** The answer, when it came. */
export function previewClientAnswer() {
  return answer
}

/** Ask again: after a change of the machine setting. */
export function resetPreviewClient() {
  request = undefined
}

/**
 * Make the browser's machine listen on localhost for the port of the
 * target machine. Returns `http://localhost:<port>`.
 */
export async function forwardToClient(targetMachineId: string, port: number) {
  const response = await fetchJson<
    { ok: true; url: string } | { ok: false; error: string }
  >(hubUrl("/api/preview/forward-to-client"), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ targetMachine: targetMachineId, port }),
  })
  if (!response.ok) throw new Error(response.error)
  return response.url
}

/**
 * Ports that the user stopped forwarding in the Preview ("Stop
 * forwarding", "Load from the hub instead"), by `<machine>:<port>`. The
 * Preview loads them from the hub's listener until the page reloads or the
 * user picks a "Load from" choice of the machine.
 */
const loadsFromHub = new Set<string>()

export function preferHubListener(targetMachineId: string, port: number) {
  loadsFromHub.add(`${targetMachineId}:${port}`)
}

export function prefersHubListener(targetMachineId: string, port: number) {
  return loadsFromHub.has(`${targetMachineId}:${port}`)
}

/** Forward the ports of a machine again, as the "Load from" choice says. */
export function clearHubListenerChoice(targetMachineId: string) {
  for (const key of loadsFromHub)
    if (key.startsWith(`${targetMachineId}:`)) loadsFromHub.delete(key)
}
