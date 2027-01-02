import * as React from "react"

const answers = new Map<string, string>()
const listeners = new Set<() => void>()

function notify() {
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function showChatAnswer(cardKey: string, text: string) {
  answers.set(cardKey, text)
  notify()
}

export function dropChatAnswer(cardKey: string) {
  if (answers.delete(cardKey)) notify()
}

export function useChatAnswer(cardKey: string | undefined) {
  return React.useSyncExternalStore(
    subscribe,
    () => (cardKey === undefined ? undefined : answers.get(cardKey)),
    () => undefined
  )
}
