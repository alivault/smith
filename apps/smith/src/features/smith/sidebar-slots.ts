import * as React from "react"

export type SidebarSlotKind =
  | "top"
  | "overview"
  | "overview-composer"
  | "projects"
  | "inbox"
  | "bottom"
  | "portals"
  | "strip-top"
  | "strip-overview"
  | "strip-projects"
  | "strip-inbox"
  | "strip-bottom"

function slotKey(kind: SidebarSlotKind, machineId: string) {
  return `${kind}:${machineId}`
}

const slots = new Map<string, HTMLElement>()
const listeners = new Set<() => void>()
const refCallbacks = new Map<string, (element: HTMLElement | null) => void>()

function setSlot(key: string, element: HTMLElement | null) {
  if (element) {
    if (slots.get(key) === element) return
    slots.set(key, element)
  } else {
    if (!slots.has(key)) return
    slots.delete(key)
  }
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function sidebarSlotRef(kind: SidebarSlotKind, machineId: string) {
  const key = slotKey(kind, machineId)
  let callback = refCallbacks.get(key)
  if (!callback) {
    callback = (element) => setSlot(key, element)
    refCallbacks.set(key, callback)
  }
  return callback
}

export function useSidebarSlot(kind: SidebarSlotKind, machineId: string) {
  const key = slotKey(kind, machineId)
  return React.useSyncExternalStore(
    subscribe,
    () => slots.get(key) ?? null,
    () => null
  )
}
