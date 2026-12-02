import * as React from "react"

import type { ConversationItem } from "@/lib/smith"
import {
  runningTerminalWaits,
  type RunningTerminalWait,
} from "@/features/smith/agent/terminal-call"

/** The items of the conversation that a shell shows, and their changes. */
export type ConversationItemsSource = {
  getSnapshot: () => { items: Array<ConversationItem> }
  subscribe: (listener: () => void) => () => void
}

const ConversationItemsContext =
  React.createContext<ConversationItemsSource | null>(null)

/** Gives the parts of a shell the conversation of its shown agent. */
export const ConversationItemsProvider = ConversationItemsContext.Provider

const NO_WAITS: Array<RunningTerminalWait> = []
const noSubscribe = () => () => {}

// One scan for each items array: the store gives a new array on each change.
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

/**
 * The running waits of the terminal tool in the shown conversation: the jobs
 * that the agent waits on now. They come from the streaming tool calls.
 */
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
