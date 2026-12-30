import * as React from "react"

export function formatDuration(milliseconds: number) {
  const ms = Math.max(0, milliseconds)
  if (ms < 950) return `${(ms / 1000).toFixed(1)}s`
  const totalSeconds = Math.round(ms / 1000)
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  if (hours > 0) return `${hours}h ${minutes}m`
  if (minutes > 0) return `${minutes}m ${seconds}s`
  return `${seconds}s`
}

export function formatClockTime(time: number) {
  return new Date(time).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  })
}

export function toolDurationTitle({
  callStartedAt,
  endedAt,
  startedAt,
}: {
  callStartedAt?: number
  endedAt?: number
  startedAt?: number
}) {
  const parts: string[] = []
  if (callStartedAt !== undefined && startedAt !== undefined)
    parts.push(`Writing ${formatDuration(startedAt - callStartedAt)}`)
  if (startedAt !== undefined && endedAt !== undefined)
    parts.push(`Ran ${formatDuration(endedAt - startedAt)}`)
  const start = callStartedAt ?? startedAt
  if (start !== undefined) parts.push(`Started ${formatClockTime(start)}`)
  if (endedAt !== undefined) parts.push(`Ended ${formatClockTime(endedAt)}`)
  return parts.join(" · ")
}

const listeners = new Set<() => void>()
let now = 0
let timer: ReturnType<typeof setInterval> | undefined

function tick() {
  now = Date.now()
  for (const listener of listeners) listener()
}

function subscribeNow(listener: () => void) {
  listeners.add(listener)
  if (!timer) {
    now = Date.now()
    timer = setInterval(tick, 1000)
  }
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0 && timer) {
      clearInterval(timer)
      timer = undefined
    }
  }
}

function nowSnapshot() {
  if (!timer) now = Math.floor(Date.now() / 1000) * 1000
  return now
}

export function useSecondClock() {
  return React.useSyncExternalStore(subscribeNow, nowSnapshot, nowSnapshot)
}
