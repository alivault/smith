/**
 * Settings of this device, like the web's local storage: the list view,
 * the state filter, and display options. They are small, so the keychain
 * (`expo-secure-store`) keeps them; the app has no other store.
 */
import * as SecureStore from "expo-secure-store"
import { useSyncExternalStore } from "react"

import type { StatusFilter } from "./agent-list"

export type ListView = "project" | "status" | "split"

export type Prefs = {
  /** By project, by state, or projects and agents (the web's "split"). */
  view: ListView
  /** The states to show, or null for all agents. */
  statusFilter: StatusFilter[] | null
  /** The last message under each agent. On by default on iOS. */
  showPreviews: boolean
  /** Hide the tool call rows in conversations. */
  hideToolCalls: boolean
  /** Haptic feedback on actions. */
  haptics: boolean
  /** Local notifications when an agent finishes or asks. */
  notifyDone: boolean
  notifyQuestion: boolean
  /** The font size of terminals. */
  terminalFontSize: number
  /**
   * The shell tabs of each agent (by agent path): a key for the server
   * (`clientKey`) and a title. The terminals stay on the server; the app
   * keeps the keys to attach to them again.
   */
  terminalTabs: Record<string, Array<{ key: string; title: string }>>
}

const KEY = "smith.prefs"

const DEFAULTS: Prefs = {
  view: "project",
  statusFilter: null,
  showPreviews: true,
  hideToolCalls: false,
  haptics: true,
  notifyDone: true,
  notifyQuestion: true,
  terminalFontSize: 12,
  terminalTabs: {},
}

let prefs: Prefs = DEFAULTS
const listeners = new Set<() => void>()

void SecureStore.getItemAsync(KEY)
  .then((stored) => {
    if (!stored) return
    prefs = { ...DEFAULTS, ...(JSON.parse(stored) as Partial<Prefs>) }
    for (const listener of listeners) listener()
  })
  .catch(() => undefined)

export function getPrefs() {
  return prefs
}

export function setPrefs(change: Partial<Prefs>) {
  prefs = { ...prefs, ...change }
  for (const listener of listeners) listener()
  void SecureStore.setItemAsync(KEY, JSON.stringify(prefs)).catch(
    () => undefined
  )
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function usePrefs() {
  return useSyncExternalStore(subscribe, getPrefs, getPrefs)
}
