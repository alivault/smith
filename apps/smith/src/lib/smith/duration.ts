import * as React from "react"

/**
 * A duration in short form: "0.4s" under a second, "12s" under a minute,
 * then "1m 4s" and "1h 2m".
 */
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

/** A clock time with seconds, as "10:42:03". */
export function formatClockTime(time: number) {
  return new Date(time).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  })
}

/**
 * The tooltip of a tool call's time: "Writing 34s · Ran 0.1s · Started
 * 10:42:03 · Ended 10:43:07". It leaves out what is unknown.
 */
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

// One clock for all running durations: it ticks once a second while a
// component reads it, and stops when none does.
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
  // Without a running clock, give the current second, so the first render
  // of a row is current and two reads in one render agree.
  if (!timer) now = Math.floor(Date.now() / 1000) * 1000
  return now
}

/** The current time, updated once a second by one shared clock. */
export function useSecondClock() {
  return React.useSyncExternalStore(subscribeNow, nowSnapshot, nowSnapshot)
}
