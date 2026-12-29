import * as React from "react"

/**
 * Answers that the user typed in the composer, by the key of the question's
 * card (`waitingCardKey`). The card shows the answer at once, before the server
 * says that the question is answered. An entry of an answered question has no
 * effect.
 */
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

/** The message did not answer the question: the card waits again. */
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
