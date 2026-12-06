/**
 * `smith forward` on the computer where the user sits
 * (server/src/forward/cli.ts). It forwards the dev servers of the hub to
 * `http://localhost:<port>` there, and tells which ones at
 * `http://127.0.0.1:3149/smith-forward`, to the hub's page only. Then the
 * new tabs and job links open the dev server at localhost, so logins that
 * are bound to `localhost:<port>` work.
 *
 * An https page may read `http://127.0.0.1`: browsers count loopback as
 * trustworthy. Chrome can ask for local network access first. When the
 * browser blocks it (Safari can), nothing changes.
 */
import * as React from "react"

import {
  isLoopbackHost,
  type PreviewLoadFrom,
} from "@/features/smith/agent/preview-origin"

/** The status endpoint of the helper. Not 3141, 3142, or 3150. */
export const FORWARD_HELPER_URL = "http://127.0.0.1:3149/smith-forward"

/** A port that the helper forwards. */
export type ForwardedPort = {
  /** The port on the machine. */
  port: number
  /** The port on this computer, when it is not the same (`--any-port`). */
  localPort?: number
  machineId: string
}

export type ForwardHelperState =
  | { running: false }
  | { running: true; ports: ForwardedPort[] }

const NOT_RUNNING: ForwardHelperState = { running: false }

function validPort(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value > 0 &&
    value < 65536
  )
}

/**
 * The helper's answer, for this page. A helper of another hub does not
 * count: its ports go to other machines.
 */
export function parseForwardStatus(
  value: unknown,
  pageOrigin: string
): ForwardHelperState {
  if (typeof value !== "object" || value === null) return NOT_RUNNING
  const { ok, hub, ports } = value as Record<string, unknown>
  if (ok !== true || hub !== pageOrigin || !Array.isArray(ports))
    return NOT_RUNNING
  return {
    running: true,
    ports: ports.flatMap((item): ForwardedPort[] => {
      if (typeof item !== "object" || item === null) return []
      const { port, localPort, machineId } = item as Record<string, unknown>
      if (!validPort(port) || typeof machineId !== "string") return []
      return [
        { port, machineId, ...(validPort(localPort) ? { localPort } : {}) },
      ]
    }),
  }
}

/** The port on this computer for a dev server, or undefined. */
export function forwardedPort(
  state: ForwardHelperState,
  machineId: string,
  port: number
) {
  if (!state.running) return undefined
  const entry = state.ports.find(
    (item) => item.machineId === machineId && item.port === port
  )
  return entry ? (entry.localPort ?? entry.port) : undefined
}

/**
 * The URL of a dev server through the helper: `http://localhost:<port>`
 * with the dev server's path. Undefined when the helper does not forward
 * it.
 */
export function forwardedUrl(
  state: ForwardHelperState,
  machineId: string,
  address: { port: number; path: string }
) {
  const port = forwardedPort(state, machineId, address.port)
  return port === undefined
    ? undefined
    : `http://localhost:${port}${address.path || "/"}`
}

/**
 * The URL through the helper for a "Load from" choice: with "auto" and
 * "forward", when the helper forwards the port. The user's choice of
 * localhost or Tailscale stays.
 */
export function helperUrl(options: {
  state: ForwardHelperState
  machineId: string
  address: { port: number; path: string }
  loadFrom: PreviewLoadFrom
}) {
  if (options.loadFrom !== "auto" && options.loadFrom !== "forward")
    return undefined
  return forwardedUrl(options.state, options.machineId, options.address)
}

/**
 * The URL for a new tab of the page that a Preview frame shows: the same
 * path on the helper's port. `src` is any URL of the frame (the hub's
 * listener, a Tailscale Serve port, or localhost).
 */
export function helperTabUrl(options: {
  state: ForwardHelperState
  machineId: string
  port: number
  src: string
  loadFrom: PreviewLoadFrom
}) {
  let path: string
  try {
    const url = new URL(options.src)
    path = `${url.pathname}${url.search}${url.hash}`
  } catch {
    return undefined
  }
  return helperUrl({
    ...options,
    address: { port: options.port, path },
  })
}

/**
 * Whether the page asks for the helper. On a loopback page, the browser
 * runs on the hub's machine: localhost works without it.
 */
export function wantsForwardHelper(pageHostname: string) {
  return !isLoopbackHost(pageHostname)
}

/** The command that starts the helper for this hub. */
export function forwardCommand(pageOrigin: string) {
  return `npx @alivault/smith forward --hub ${pageOrigin}`
}

// One state for the page.
let state: ForwardHelperState = NOT_RUNNING
let checking: Promise<ForwardHelperState> | undefined
let checkedAt = 0
let watchingFocus = false
const listeners = new Set<() => void>()
/** A check after focus waits this long after the last one. */
const FOCUS_CHECK_MS = 5000
/**
 * Set when this browser found the helper one time. Until then, only a user
 * action (the Load from menu, a new tab) asks the helper: Chrome can show a
 * local network prompt for each request to 127.0.0.1, and most users never
 * run the helper.
 */
const SEEN_KEY = "smith.forwardHelperSeen"

function helperSeen() {
  try {
    return window.localStorage.getItem(SEEN_KEY) === "1"
  } catch {
    return false
  }
}

function markHelperSeen() {
  try {
    window.localStorage.setItem(SEEN_KEY, "1")
  } catch {
    // Private mode: the page asks only on user actions.
  }
}

/**
 * Ask the helper which ports it forwards. After the first check, the page
 * asks again when it gets the focus: the user may have started or stopped
 * the helper in the meantime. `force` (a user action) always asks; other
 * checks ask only after this browser found the helper one time.
 */
export function checkForwardHelper(force = false) {
  if (typeof window === "undefined") return Promise.resolve(state)
  if (!wantsForwardHelper(window.location.hostname))
    return Promise.resolve(state)
  if (!watchingFocus) {
    watchingFocus = true
    window.addEventListener("focus", () => void checkForwardHelper())
  }
  if (!force && !helperSeen()) return Promise.resolve(state)
  if (checking) return checking
  if (!force && checkedAt && Date.now() - checkedAt < FOCUS_CHECK_MS)
    return Promise.resolve(state)
  checking = fetch(FORWARD_HELPER_URL, {
    cache: "no-store",
    credentials: "omit",
    signal: AbortSignal.timeout(2000),
  })
    .then((response) => (response.ok ? response.json() : undefined))
    .then((value: unknown) => parseForwardStatus(value, window.location.origin))
    .catch(() => NOT_RUNNING)
    .then((next) => {
      checkedAt = Date.now()
      checking = undefined
      if (next.running) markHelperSeen()
      if (JSON.stringify(next) !== JSON.stringify(state)) {
        state = next
        for (const listener of listeners) listener()
      }
      return state
    })
  return checking
}

/** The helper state now, without a check. */
export function forwardHelperState() {
  return state
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/**
 * The helper state, checked one time for the page and again after focus.
 * `enabled`: false skips the checks (a loopback page).
 */
export function useForwardHelper(enabled = true) {
  React.useEffect(() => {
    if (enabled) void checkForwardHelper()
  }, [enabled])
  return React.useSyncExternalStore(
    subscribe,
    () => state,
    () => NOT_RUNNING
  )
}
