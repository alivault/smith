/**
 * Where open files show on a desktop window: in the file column between the
 * conversation and the right sidebar (the default), or in the right sidebar.
 * Each machine keeps its own choice (`smith-file-placement`, a machine
 * storage key).
 */
import * as React from "react"

import type { FilePlacement } from "@/hooks/use-shell-layout"
import {
  FILE_PLACEMENT_STORAGE_KEY,
  machineLocalStorageGetItem,
  machineLocalStorageSetItem,
} from "@/lib/smith/storage"

const listeners = new Set<() => void>()

export function readFilePlacement(machineId: string): FilePlacement {
  return machineLocalStorageGetItem(machineId, FILE_PLACEMENT_STORAGE_KEY) ===
    "sidebar"
    ? "sidebar"
    : "column"
}

export function setFilePlacement(machineId: string, placement: FilePlacement) {
  machineLocalStorageSetItem(machineId, FILE_PLACEMENT_STORAGE_KEY, placement)
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  const onStorage = (event: StorageEvent) => {
    if (event.key?.startsWith(FILE_PLACEMENT_STORAGE_KEY)) listener()
  }
  window.addEventListener("storage", onStorage)
  return () => {
    listeners.delete(listener)
    window.removeEventListener("storage", onStorage)
  }
}

/** The file placement of a machine. Changes when the user moves the files. */
export function useFilePlacement(machineId: string): FilePlacement {
  return React.useSyncExternalStore(
    subscribe,
    () => readFilePlacement(machineId),
    () => "column"
  )
}
