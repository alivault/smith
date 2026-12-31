import * as React from "react"

type ChangedFileReveal = { machineId: string; cwd: string; path: string }

const REQUEST_MS = 8000

let asked: ChangedFileReveal | null = null
const listeners = new Set<() => void>()

function ask(next: ChangedFileReveal | null) {
  asked = next
  for (const listener of listeners) listener()
}

export function requestChangedFileReveal(request: ChangedFileReveal) {
  const next = { ...request }
  ask(next)
  window.setTimeout(() => takeChangedFileReveal(next), REQUEST_MS)
}

export function takeChangedFileReveal(request: ChangedFileReveal) {
  if (asked === request) ask(null)
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function useChangedFileReveal(machineId: string, cwd: string) {
  const reveal = React.useSyncExternalStore(
    subscribe,
    () => asked,
    () => null
  )
  return reveal?.machineId === machineId && reveal.cwd === cwd ? reveal : null
}
