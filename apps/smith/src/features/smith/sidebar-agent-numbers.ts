import * as React from "react"

import { isInShownMachineShell } from "@/lib/smith/machine-context"

import { agentNumberModifier } from "./keyboard-shortcuts"

export const SIDEBAR_AGENT_NUMBER_COUNT = 9

export function getShownSidebarAgentItems() {
  return Array.from(
    document.querySelectorAll<HTMLElement>("[data-sidebar-agent-item]")
  ).filter(
    (element) =>
      isInShownMachineShell(element) && element.getClientRects().length > 0
  )
}

const SHOW_NUMBERS_DELAY_MS = 400

let numberedItems: Array<HTMLElement> = []
let numbersShown = false
let showNumbersTimer: ReturnType<typeof setTimeout> | undefined
const numberedItemsListeners = new Set<() => void>()

function isAgentNumberModifierHeld(event: KeyboardEvent) {
  return event.altKey
}

function clearShowNumbersTimer() {
  if (showNumbersTimer === undefined) return
  clearTimeout(showNumbersTimer)
  showNumbersTimer = undefined
}

function updateNumberedItems() {
  setNumberedItems(
    getShownSidebarAgentItems().slice(0, SIDEBAR_AGENT_NUMBER_COUNT)
  )
}

function setNumberedItems(next: Array<HTMLElement>) {
  if (
    next.length === numberedItems.length &&
    next.every((item, index) => item === numberedItems[index])
  ) {
    return
  }
  numberedItems = next
  for (const listener of numberedItemsListeners) listener()
}

function handleModifierKeyEvent(event: KeyboardEvent) {
  if (!isAgentNumberModifierHeld(event)) {
    handleModifierReset()
    return
  }

  if (numbersShown) {
    updateNumberedItems()
    return
  }

  if (event.type !== "keydown") return

  if (event.key !== agentNumberModifier) {
    clearShowNumbersTimer()
    return
  }

  if (event.repeat || showNumbersTimer !== undefined) return
  showNumbersTimer = setTimeout(() => {
    showNumbersTimer = undefined
    numbersShown = true
    updateNumberedItems()
  }, SHOW_NUMBERS_DELAY_MS)
}

function handleModifierReset() {
  clearShowNumbersTimer()
  numbersShown = false
  setNumberedItems([])
}

function subscribeNumberedItems(listener: () => void) {
  if (numberedItemsListeners.size === 0) {
    window.addEventListener("keydown", handleModifierKeyEvent)
    window.addEventListener("keyup", handleModifierKeyEvent)
    window.addEventListener("blur", handleModifierReset)
  }
  numberedItemsListeners.add(listener)
  return () => {
    numberedItemsListeners.delete(listener)
    if (numberedItemsListeners.size === 0) {
      window.removeEventListener("keydown", handleModifierKeyEvent)
      window.removeEventListener("keyup", handleModifierKeyEvent)
      window.removeEventListener("blur", handleModifierReset)
      clearShowNumbersTimer()
      numbersShown = false
      numberedItems = []
    }
  }
}

export function useSidebarAgentNumber(
  rowRef: React.RefObject<HTMLElement | null>
) {
  return React.useSyncExternalStore(
    subscribeNumberedItems,
    () => {
      const row = rowRef.current
      if (!row) return 0
      return numberedItems.findIndex((item) => row.contains(item)) + 1
    },
    () => 0
  )
}
