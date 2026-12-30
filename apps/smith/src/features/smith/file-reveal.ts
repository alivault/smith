import * as React from "react"

export type FileReveal = {
  line: number
  endLine?: number
  nonce: number
}

const reveals = new Map<string, FileReveal>()
const listeners = new Set<() => void>()
let nextNonce = 1

function revealKey(machineId: string, cwd: string, path: string) {
  return `${machineId}\u0000${cwd}\u0000${path}`
}

function notify() {
  for (const listener of listeners) listener()
}

export function requestFileReveal(
  machineId: string,
  cwd: string,
  path: string,
  lines: { line: number; endLine?: number }
) {
  reveals.set(revealKey(machineId, cwd, path), {
    line: lines.line,
    ...(lines.endLine && lines.endLine > lines.line
      ? { endLine: lines.endLine }
      : {}),
    nonce: nextNonce++,
  })
  notify()
}

export function takeFileReveal(
  machineId: string,
  cwd: string,
  path: string,
  nonce: number
) {
  const key = revealKey(machineId, cwd, path)
  if (reveals.get(key)?.nonce !== nonce) return
  reveals.delete(key)
  notify()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function useFileReveal(machineId: string, cwd: string, path: string) {
  const key = revealKey(machineId, cwd, path)
  return React.useSyncExternalStore(
    subscribe,
    () => reveals.get(key),
    () => undefined
  )
}
