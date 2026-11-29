/**
 * Settings of this device, like the web's local storage: the list view,
 * the state filter, and display options. They are small, so the keychain
 * (`expo-secure-store`) keeps them; the app has no other store.
 */
import * as SecureStore from "expo-secure-store"
import { useSyncExternalStore } from "react"

import type { StatusFilter } from "./agent-list"

export type ListView = "project" | "status" | "split"
export type Theme = "auto" | "light" | "dark"

export type Prefs = {
  /** By project, by state, or projects and agents (the web's "split"). */
  view: ListView
  /** The states to show, or null for all agents. */
  statusFilter: StatusFilter[] | null
  /** The last message under each agent. On by default on iOS. */
  showPreviews: boolean
  /** Hide the tool call rows in conversations. */
  hideToolCalls: boolean
  /** Scroll to new messages while the user is at the end. */
  autoScroll: boolean
  /** The color scheme: the system's, or always light or dark. */
  theme: Theme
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
  /**
   * The machines in the order of the user, and the machines hidden from
   * the machine menu, like the web's sidebar prefs (one copy per device;
   * the web keeps one per browser).
   */
  machineOrder: string[]
  hiddenMachines: string[]
}

const KEY = "smith.prefs"

const DEFAULTS: Prefs = {
  view: "project",
  statusFilter: null,
  showPreviews: true,
  hideToolCalls: false,
  autoScroll: true,
  theme: "auto",
  haptics: true,
  notifyDone: true,
  notifyQuestion: true,
  terminalFontSize: 12,
  terminalTabs: {},
  machineOrder: [],
  hiddenMachines: [],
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
