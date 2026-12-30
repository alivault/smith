import * as React from "react"

import {
  isLoopbackHost,
  type PreviewLoadFrom,
} from "@/features/smith/agent/preview-origin"

export const FORWARD_HELPER_URL = "http://127.0.0.1:3149/smith-forward"

export type ForwardedPort = {
  port: number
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

export function wantsForwardHelper(pageHostname: string) {
  return !isLoopbackHost(pageHostname)
}

export function forwardCommand(pageOrigin: string) {
  return `npx @alivault/smith forward --hub ${pageOrigin}`
}

let state: ForwardHelperState = NOT_RUNNING
let checking: Promise<ForwardHelperState> | undefined
let checkedAt = 0
let watchingFocus = false
const listeners = new Set<() => void>()
const FOCUS_CHECK_MS = 5000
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
  } catch {}
}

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

export function forwardHelperState() {
  return state
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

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
