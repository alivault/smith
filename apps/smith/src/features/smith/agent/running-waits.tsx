import * as React from "react"

import type { ConversationItem } from "@/lib/smith"
import {
  runningTerminalWaits,
  type RunningTerminalWait,
} from "@/features/smith/agent/terminal-call"

export type ConversationItemsSource = {
  getSnapshot: () => { items: Array<ConversationItem> }
  subscribe: (listener: () => void) => () => void
}

const ConversationItemsContext =
  React.createContext<ConversationItemsSource | null>(null)

export const ConversationItemsProvider = ConversationItemsContext.Provider

const NO_WAITS: Array<RunningTerminalWait> = []
const noSubscribe = () => () => {}

const waitsByItems = new WeakMap<object, string>()

function waitsKey(items: Array<ConversationItem>) {
  let key = waitsByItems.get(items)
  if (key === undefined) {
    const waits = runningTerminalWaits(items)
    key = waits.length > 0 ? JSON.stringify(waits) : ""
    waitsByItems.set(items, key)
  }
  return key
}

export function useRunningTerminalWaits() {
  const source = React.useContext(ConversationItemsContext)
  const getKey = () => (source ? waitsKey(source.getSnapshot().items) : "")
  const key = React.useSyncExternalStore(
    source?.subscribe ?? noSubscribe,
    getKey,
    getKey
  )
  return React.useMemo(
    () => (key ? (JSON.parse(key) as Array<RunningTerminalWait>) : NO_WAITS),
    [key]
  )
}
