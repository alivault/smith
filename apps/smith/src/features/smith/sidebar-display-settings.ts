import * as React from "react"
import {
  safeLocalStorageGetItem,
  safeLocalStorageSetItem,
} from "@/lib/smith/storage"

// Stored name: do not change.
export const SHOW_AGENT_PREVIEWS_STORAGE_KEY = "smith-sidebar-session-previews"

const listeners = new Set<() => void>()

function readShowAgentPreviews() {
  return safeLocalStorageGetItem(SHOW_AGENT_PREVIEWS_STORAGE_KEY) === "1"
}

let showAgentPreviews: boolean | undefined

function getShowAgentPreviews() {
  if (showAgentPreviews === undefined) {
    showAgentPreviews = readShowAgentPreviews()
  }
  return showAgentPreviews
}

function notify() {
  for (const listener of listeners) listener()
}

function onStorage(event: StorageEvent) {
  if (event.key !== SHOW_AGENT_PREVIEWS_STORAGE_KEY) return
  showAgentPreviews = readShowAgentPreviews()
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

/** Show the last message preview line under each sidebar agent. Off by default. */
export function useShowAgentPreviews() {
  return React.useSyncExternalStore(
    subscribe,
    getShowAgentPreviews,
    () => false
  )
}

export function setShowAgentPreviews(enabled: boolean) {
  showAgentPreviews = enabled
  safeLocalStorageSetItem(SHOW_AGENT_PREVIEWS_STORAGE_KEY, enabled ? "1" : "0")
  notify()
}

/**
 * What stays of the collapsed sidebar on the desktop: a strip with an icon
 * for each project, or nothing. It is window state: one value for the
 * browser.
 */
export type CollapsedSidebar = "icons" | "hidden"

const COLLAPSED_SIDEBAR_STORAGE_KEY = "smith-sidebar-collapsed"

const collapsedSidebarListeners = new Set<() => void>()
let collapsedSidebar: CollapsedSidebar | undefined

function readCollapsedSidebar(): CollapsedSidebar {
  return safeLocalStorageGetItem(COLLAPSED_SIDEBAR_STORAGE_KEY) === "hidden"
    ? "hidden"
    : "icons"
}

function getCollapsedSidebar() {
  collapsedSidebar ??= readCollapsedSidebar()
  return collapsedSidebar
}

function notifyCollapsedSidebar() {
  for (const listener of collapsedSidebarListeners) listener()
}

function onCollapsedSidebarStorage(event: StorageEvent) {
  if (event.key !== COLLAPSED_SIDEBAR_STORAGE_KEY) return
  collapsedSidebar = readCollapsedSidebar()
  notifyCollapsedSidebar()
}

function subscribeCollapsedSidebar(listener: () => void) {
  if (collapsedSidebarListeners.size === 0)
    window.addEventListener("storage", onCollapsedSidebarStorage)
  collapsedSidebarListeners.add(listener)
  return () => {
    collapsedSidebarListeners.delete(listener)
    if (collapsedSidebarListeners.size === 0)
      window.removeEventListener("storage", onCollapsedSidebarStorage)
  }
}

export function useCollapsedSidebar() {
  return React.useSyncExternalStore(
    subscribeCollapsedSidebar,
    getCollapsedSidebar,
    () => "icons" as const
  )
}

export function setCollapsedSidebar(value: CollapsedSidebar) {
  if (getCollapsedSidebar() === value) return
  collapsedSidebar = value
  safeLocalStorageSetItem(COLLAPSED_SIDEBAR_STORAGE_KEY, value)
  notifyCollapsedSidebar()
}
