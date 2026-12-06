/**
 * Where the browser loads a dev server of a machine: from `http://localhost`
 * on this device, or through Smith's own address (a Tailscale Serve port over
 * Tailscale HTTPS). The Preview and the job links use it.
 */
import { isRemoteMachine } from "@/lib/smith/machine"

/**
 * The user's choice in the Preview: "Load from". "forward": from
 * `smith forward` on this computer (`forward-helper.ts`). "client": from
 * localhost on this computer when it is a machine of the hub, which
 * listens for the hub (`preview-client.ts`).
 */
export type PreviewLoadFrom =
  | "auto"
  | "localhost"
  | "tailscale"
  | "forward"
  | "client"

/** Stored per machine (`machineLocalStorage…`). */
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

/**
 * The choice makes sense only when both ways can work: the dev servers of
 * the local machine, with Smith open on a host that is not loopback.
 */
export function canChooseLoadFrom(machineId: string, pageHostname: string) {
  return !isRemoteMachine(machineId) && !isLoopbackHost(pageHostname)
}

/**
 * Load from `http://localhost`. Smith open on loopback: always, for the
 * local machine. Else the choice, and for "auto" the server's answer
 * whether the browser runs on the machine (`sameDevice`).
 * `localhostBlocked`: this browser did not load localhost before.
 */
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
  // `smith forward` loads from localhost on this computer, with the
  // helper's port (`forward-helper.ts`), not the hub's listener.
  if (
    loadFrom === "tailscale" ||
    loadFrom === "forward" ||
    loadFrom === "client"
  )
    return false
  return sameDevice === true && !localhostBlocked
}

/** A dev server address on this device. `localhost`, so cookies match. */
export function localhostUrl(address: { port: number; path: string }) {
  return `http://localhost:${address.port}${address.path}`
}

/** The name of the way that is not localhost, for the menu. */
export function remoteLoadLabel(pageHostname: string) {
  return pageHostname.toLowerCase().endsWith(".ts.net")
    ? "Tailscale"
    : pageHostname
}

/**
 * Whether the browser can reach an origin. A `no-cors` request gives an
 * opaque answer when it can, and fails when the browser blocks it (mixed
 * content, local network access) or nothing listens.
 */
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

/**
 * The dev server's own URL for a frame URL on a loopback host (the hub's
 * preview listener): the same path on the dev server's port. Other URLs,
 * such as a Tailscale Serve port, stay as they are.
 */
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
