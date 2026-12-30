import * as React from "react"

import {
  safeLocalStorageGetItem,
  safeLocalStorageSetItem,
} from "@/lib/smith/storage"

export const OPEN_AGENT_FILES_STORAGE_KEY = "smith-open-agent-files"

const listeners = new Set<() => void>()
let openAgentFiles: boolean | undefined

function read() {
  return safeLocalStorageGetItem(OPEN_AGENT_FILES_STORAGE_KEY) !== "ask"
}

export function getOpenAgentFiles() {
  openAgentFiles ??= read()
  return openAgentFiles
}

function notify() {
  for (const listener of listeners) listener()
}

function onStorage(event: StorageEvent) {
  if (event.key !== OPEN_AGENT_FILES_STORAGE_KEY) return
  openAgentFiles = read()
  notify()
}

function subscribe(listener: () => void) {
  if (listeners.size === 0) window.addEventListener("storage", onStorage)
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) window.removeEventListener("storage", onStorage)
  }
}

export function useOpenAgentFiles() {
  return React.useSyncExternalStore(subscribe, getOpenAgentFiles, () => true)
}

export function setOpenAgentFiles(open: boolean) {
  openAgentFiles = open
  safeLocalStorageSetItem(OPEN_AGENT_FILES_STORAGE_KEY, open ? "open" : "ask")
  notify()
}
