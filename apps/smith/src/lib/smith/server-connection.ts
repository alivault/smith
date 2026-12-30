import * as React from "react"

import { LOCAL_MACHINE_ID, machineApiUrl } from "@/lib/smith/machine"

export type ServerConnectionState =
  | "unknown"
  | "online"
  | "restarting"
  | "reconnecting"
  | "down"

export const SERVER_UNREACHABLE_MESSAGE = "Smith cannot reach its server."

export const SERVER_RESTARTING_EVENT = "server_restarting"

export class ServerUnreachableError extends Error {
  constructor() {
    super(SERVER_UNREACHABLE_MESSAGE)
    this.name = "ServerUnreachableError"
  }
}

export function isGatewayFailure(status: number, body: string) {
  if (![502, 503, 504].includes(status)) return false
  try {
    JSON.parse(body)
    return false
  } catch {
    return true
  }
}

export function isServerLost(state: ServerConnectionState) {
  return state === "restarting" || state === "reconnecting" || state === "down"
}

export const FAST_RETRY_MS = 15_000
export const FAST_RETRY_DELAY_MS = 500
export const SLOW_RETRY_DELAYS_MS = [2000, 3000, 5000]
export const DOWN_AFTER_MS = 20_000

async function fetchServerHealth() {
  try {
    const response = await fetch(
      machineApiUrl(LOCAL_MACHINE_ID, "/api/system/health"),
      { cache: "no-store", signal: AbortSignal.timeout(5000) }
    )
    if (!response.ok) return false
    const body = (await response.json().catch(() => ({}))) as {
      phase?: unknown
    }
    return body.phase !== "draining"
  } catch {
    return false
  }
}

export type ServerConnection = ReturnType<typeof createServerConnection>

export function createServerConnection(
  checkHealth: () => Promise<boolean> = fetchServerHealth
) {
  let state: ServerConnectionState = "unknown"
  const listeners = new Set<() => void>()
  const reconnectListeners = new Set<() => void>()
  let checking = false
  let generation = 0
  let retryTimer: ReturnType<typeof setTimeout> | undefined
  let downTimer: ReturnType<typeof setTimeout> | undefined
  let lostAt = 0
  let slowRetryCount = 0

  function setState(next: ServerConnectionState) {
    if (state === next) return
    const reconnected = isServerLost(state) && next === "online"
    state = next
    for (const listener of listeners) listener()
    if (reconnected) for (const listener of reconnectListeners) listener()
  }

  function clearTimers() {
    if (retryTimer !== undefined) clearTimeout(retryTimer)
    if (downTimer !== undefined) clearTimeout(downTimer)
    retryTimer = undefined
    downTimer = undefined
  }

  function online() {
    clearTimers()
    setState("online")
  }

  function lose(next: "restarting" | "reconnecting") {
    if (!isServerLost(state)) {
      lostAt = Date.now()
      slowRetryCount = 0
      clearTimers()
      downTimer = setTimeout(() => {
        downTimer = undefined
        if (isServerLost(state)) setState("down")
      }, DOWN_AFTER_MS)
    }
    if (state !== "down") setState(next)
    scheduleRetry()
  }

  function scheduleRetry() {
    if (retryTimer !== undefined) return
    let delay = FAST_RETRY_DELAY_MS
    if (Date.now() - lostAt >= FAST_RETRY_MS) {
      delay =
        SLOW_RETRY_DELAYS_MS[
          Math.min(slowRetryCount, SLOW_RETRY_DELAYS_MS.length - 1)
        ]!
      slowRetryCount += 1
    }
    retryTimer = setTimeout(() => {
      retryTimer = undefined
      check()
    }, delay)
  }

  function check() {
    if (checking) return
    checking = true
    const started = generation
    void checkHealth().then((ok) => {
      checking = false
      if (started !== generation) {
        if (isServerLost(state)) scheduleRetry()
        return
      }
      if (ok) online()
      else lose(state === "restarting" ? "restarting" : "reconnecting")
    })
  }

  return {
    state: () => state,

    markOnline() {
      if (state === "restarting") return
      online()
    },

    markRestarting() {
      generation += 1
      if (retryTimer !== undefined) clearTimeout(retryTimer)
      retryTimer = undefined
      lose("restarting")
    },

    check() {
      if (retryTimer !== undefined) return
      check()
    },

    onReconnect(listener: () => void) {
      reconnectListeners.add(listener)
      return () => {
        reconnectListeners.delete(listener)
      }
    },

    onChange(listener: () => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

const connection = createServerConnection()

export function markServerOnline() {
  connection.markOnline()
}

export function markServerRestarting() {
  connection.markRestarting()
}

export function checkServerConnection() {
  connection.check()
}

export function serverConnectionState() {
  return connection.state()
}

export function onServerReconnect(listener: () => void) {
  return connection.onReconnect(listener)
}

export function onServerConnectionChange(listener: () => void) {
  return connection.onChange(listener)
}

export function useServerConnection() {
  return React.useSyncExternalStore(
    onServerConnectionChange,
    serverConnectionState,
    serverConnectionState
  )
}
