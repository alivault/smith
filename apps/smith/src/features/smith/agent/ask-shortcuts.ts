import * as React from "react"

import { askShortcutModifiers } from "@/features/smith/keyboard-shortcuts"
import { isInShownMachineShell } from "@/lib/smith/machine-context"

export type AskShortcutAction =
  | { type: "option"; index: number }
  | { type: "yes" }
  | { type: "no" }
  | { type: "send" }
  | { type: "focus" }

export type AskShortcutKeys = Pick<
  KeyboardEvent,
  "code" | "altKey" | "ctrlKey" | "metaKey" | "shiftKey"
>

export function askShortcutAction(
  event: AskShortcutKeys,
  modifiers: { alt: boolean; shift: boolean } = askShortcutModifiers
): AskShortcutAction | null {
  if (
    event.altKey !== modifiers.alt ||
    event.shiftKey !== modifiers.shift ||
    event.metaKey ||
    event.ctrlKey
  )
    return null
  const digit = /^Digit([1-9])$/.exec(event.code)
  if (digit) return { type: "option", index: Number(digit[1]) - 1 }
  switch (event.code) {
    case "KeyY":
      return { type: "yes" }
    case "KeyN":
      return { type: "no" }
    case "Enter":
    case "NumpadEnter":
      return { type: "send" }
    case "Digit0":
      return { type: "focus" }
    default:
      return null
  }
}

export type AskShortcutTargetLike = {
  tagName?: string
  type?: string
  name?: string
  isContentEditable?: boolean
  closest?: (selector: string) => unknown
}

const NON_TEXT_INPUT_TYPES = new Set([
  "button",
  "checkbox",
  "radio",
  "reset",
  "submit",
  "range",
  "color",
  "file",
  "image",
])

export function askShortcutTarget(
  target: AskShortcutTargetLike | null | undefined
): "composer" | "question" | "editable" | "other" {
  if (!target || typeof target.tagName !== "string") return "other"
  const tag = target.tagName.toLowerCase()
  if (tag === "textarea" && target.name === "prompt") return "composer"
  if (target.closest?.("[data-ask-shortcuts]")) return "question"
  const editable =
    target.isContentEditable === true ||
    tag === "textarea" ||
    tag === "select" ||
    (tag === "input" && !NON_TEXT_INPUT_TYPES.has(target.type ?? "text")) ||
    Boolean(
      target.closest?.(
        '[contenteditable="true"],[data-terminal-panel="true"],.xterm'
      )
    )
  return editable ? "editable" : "other"
}

export function newestAskCard<T>(
  cards: Iterable<T>,
  isBefore: (a: T, b: T) => boolean,
  isShown: (card: T) => boolean = () => true
): T | undefined {
  let newest: T | undefined
  for (const card of cards) {
    if (!isShown(card)) continue
    if (newest === undefined || isBefore(newest, card)) newest = card
  }
  return newest
}

export type AskShortcutHandler = (
  action: AskShortcutAction,
  context: { target: ReturnType<typeof askShortcutTarget> }
) => boolean

const handlers = new Map<HTMLElement, React.RefObject<AskShortcutHandler>>()
const listeners = new Set<() => void>()
let newestCards: ReadonlySet<HTMLElement> = new Set()

function isBeforeInPage(a: HTMLElement, b: HTMLElement) {
  return Boolean(
    a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING
  )
}

function computeNewestCards() {
  const byContent = new Map<Element | null, Array<HTMLElement>>()
  for (const card of handlers.keys()) {
    const content = card.closest("[data-smith-agent-content]")
    const group = byContent.get(content) ?? []
    group.push(card)
    byContent.set(content, group)
  }
  const result = new Set<HTMLElement>()
  for (const group of byContent.values()) {
    const newest = newestAskCard(group, isBeforeInPage)
    if (newest) result.add(newest)
  }
  return result
}

function changed() {
  newestCards = computeNewestCards()
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function isModalOpen() {
  const active = document.activeElement
  if (active?.closest("[role=dialog],[role=alertdialog]")) return true
  return Array.from(
    document.querySelectorAll(
      '[role=dialog][aria-modal="true"],[role=alertdialog]'
    )
  ).some(isInShownMachineShell)
}

function onKeyDown(event: KeyboardEvent) {
  if (event.defaultPrevented || event.isComposing) return
  const action = askShortcutAction(event)
  if (!action) return
  const target = askShortcutTarget(
    event.target instanceof Element ? event.target : null
  )
  if (target === "editable" || isModalOpen()) return
  const card = newestAskCard(
    handlers.keys(),
    isBeforeInPage,
    (element) => element.isConnected && isInShownMachineShell(element)
  )
  const handler = card ? handlers.get(card)?.current : undefined
  if (!handler?.(action, { target })) return
  event.preventDefault()
  event.stopPropagation()
}

export function useAskShortcuts(
  card: HTMLElement | null,
  enabled: boolean,
  handler: AskShortcutHandler
) {
  const handlerRef = React.useRef(handler)
  React.useLayoutEffect(() => {
    handlerRef.current = handler
  })
  React.useEffect(() => {
    if (!enabled || !card) return
    if (handlers.size === 0) {
      window.addEventListener("keydown", onKeyDown, true)
    }
    handlers.set(card, handlerRef)
    changed()
    return () => {
      handlers.delete(card)
      if (handlers.size === 0) {
        window.removeEventListener("keydown", onKeyDown, true)
      }
      changed()
    }
  }, [card, enabled])
  const newest = React.useSyncExternalStore(
    subscribe,
    () => newestCards,
    () => newestCards
  )
  return Boolean(enabled && card && newest.has(card))
}

const FINE_POINTER_QUERY = "(hover: hover) and (pointer: fine)"

function subscribeFinePointer(listener: () => void) {
  const query = window.matchMedia(FINE_POINTER_QUERY)
  query.addEventListener("change", listener)
  return () => query.removeEventListener("change", listener)
}

export function useHasFinePointer() {
  return React.useSyncExternalStore(
    subscribeFinePointer,
    () => window.matchMedia(FINE_POINTER_QUERY).matches,
    () => false
  )
}
