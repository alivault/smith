import { isRemoteMachine } from "@/lib/smith/machine"

export type PreviewLoadFrom =
  | "auto"
  | "localhost"
  | "tailscale"
  | "forward"
  | "client"

export const PREVIEW_LOAD_FROM_STORAGE_KEY = "smith-preview-load-from"

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "0.0.0.0"])

export function isLoopbackHost(hostname: string) {
  return LOOPBACK_HOSTS.has(hostname.toLowerCase())
}

export function parseLoadFrom(value: string | null | undefined) {
  return value === "localhost" ||
    value === "tailscale" ||
    value === "forward" ||
    value === "client"
    ? (value as PreviewLoadFrom)
    : "auto"
}

export function canChooseLoadFrom(machineId: string, pageHostname: string) {
  return !isRemoteMachine(machineId) && !isLoopbackHost(pageHostname)
}

export function usesLocalhost({
  machineId,
  pageHostname,
  loadFrom,
  sameDevice,
  localhostBlocked = false,
}: {
  machineId: string
  pageHostname: string
  loadFrom: PreviewLoadFrom
  sameDevice: boolean | undefined
  localhostBlocked?: boolean
}) {
  if (isRemoteMachine(machineId)) return false
  if (isLoopbackHost(pageHostname)) return true
  if (loadFrom === "localhost") return true
  if (
    loadFrom === "tailscale" ||
    loadFrom === "forward" ||
    loadFrom === "client"
  )
    return false
  return sameDevice === true && !localhostBlocked
}

export function localhostUrl(address: { port: number; path: string }) {
  return `http://localhost:${address.port}${address.path}`
}

export function remoteLoadLabel(pageHostname: string) {
  return pageHostname.toLowerCase().endsWith(".ts.net")
    ? "Tailscale"
    : pageHostname
}

export async function canReach(
  origin: string,
  timeoutMs = 10_000,
  fetcher: typeof fetch = fetch
) {
  try {
    await fetcher(`${origin}/`, {
      method: "HEAD",
      mode: "no-cors",
      cache: "no-store",
      credentials: "omit",
      signal: AbortSignal.timeout(timeoutMs),
    })
    return true
  } catch {
    return false
  }
}

export function devServerUrl(src: string, port: number) {
  try {
    const url = new URL(src)
    if (!isLoopbackHost(url.hostname)) return src
    return localhostUrl({
      port,
      path: `${url.pathname}${url.search}${url.hash}`,
    })
  } catch {
    return src
  }
}
