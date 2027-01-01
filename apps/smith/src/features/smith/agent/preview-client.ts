import {
  isLoopbackHost,
  usesLocalhost,
  type PreviewLoadFrom,
} from "@/features/smith/agent/preview-origin"
import { fetchJson } from "@/features/smith/app-shell-utils"
import { hubUrl, LOCAL_MACHINE_ID } from "@/lib/smith/machine"

export type PreviewClient = {
  sameDevice: boolean
  machineId?: string
  machineLabel?: string
  candidate?: { host: string; user: string }
  localhostForward?: boolean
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

export function clientRunsOn(
  client: PreviewClient | undefined,
  machineId: string
) {
  if (client?.sameDevice && machineId === LOCAL_MACHINE_ID) return true
  return client?.machineId === machineId
}

export function clientIsMachine(client: PreviewClient | undefined) {
  return Boolean(client?.machineId)
}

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
  if (client?.machineId === targetMachineId) return "localhost"
  const local = usesLocalhost({
    machineId: targetMachineId,
    pageHostname,
    loadFrom: loadFrom === "client" ? "auto" : loadFrom,
    sameDevice: client?.sameDevice,
    localhostBlocked: options.localhostBlocked,
  })
  if (local) return "localhost"
  if (forwardsToClient(client, targetMachineId)) return "client"
  if (clientIsMachine(client) || isLoopbackHost(pageHostname)) return "hub"
  return "helper"
}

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

let request: Promise<PreviewClient> | undefined
let answer: PreviewClient | undefined

export function fetchPreviewClient() {
  request ??= fetchJson<Record<string, unknown>>(hubUrl("/api/preview/client"))
    .then(parsePreviewClient)
    .catch(() => UNKNOWN)
    .then((value) => (answer = value))
  return request
}

export function previewClientAnswer() {
  return answer
}

export function resetPreviewClient() {
  request = undefined
}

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

const loadsFromHub = new Set<string>()

export function preferHubListener(targetMachineId: string, port: number) {
  loadsFromHub.add(`${targetMachineId}:${port}`)
}

export function prefersHubListener(targetMachineId: string, port: number) {
  return loadsFromHub.has(`${targetMachineId}:${port}`)
}

export function clearHubListenerChoice(targetMachineId: string) {
  for (const key of loadsFromHub)
    if (key.startsWith(`${targetMachineId}:`)) loadsFromHub.delete(key)
}
