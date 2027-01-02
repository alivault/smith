import * as React from "react"
import { MessageCircleQuestionIcon, SquareTerminalIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { FLOATING_BUTTON_CLASS } from "@/features/smith/agent/shared"
import { cn } from "@/lib/utils"

export type WaitingCardKind = "question" | "terminal"

type WaitingCard = {
  element: HTMLElement
  inView: boolean
  kind: WaitingCardKind
}

const waitingCards = new Map<string, WaitingCard>()
const waitingCardListeners = new Set<() => void>()

function notifyWaitingCards() {
  for (const listener of waitingCardListeners) listener()
}

function subscribeWaitingCards(listener: () => void) {
  waitingCardListeners.add(listener)
  return () => {
    waitingCardListeners.delete(listener)
  }
}

export function waitingCardKey(
  viewerContextId: string,
  agentId: string | undefined,
  id: string
) {
  return `${waitingCardPrefix(viewerContextId, agentId)}${id}`
}

function waitingCardPrefix(viewerContextId: string, agentId?: string) {
  return `${viewerContextId}\n${agentId ?? ""}\n`
}

export function hasWaitingCard(key: string) {
  return waitingCards.has(key)
}

export function useTrackWaitingCard(
  key: string | undefined,
  kind: WaitingCardKind
) {
  const [element, setElement] = React.useState<HTMLElement | null>(null)
  React.useEffect(() => {
    if (!key || !element) return
    const entry: WaitingCard = { element, inView: true, kind }
    waitingCards.set(key, entry)
    notifyWaitingCards()
    const observer = new IntersectionObserver(([record]) => {
      if (!record) return
      entry.inView = record.isIntersecting
      notifyWaitingCards()
    })
    observer.observe(element)
    return () => {
      observer.disconnect()
      if (waitingCards.get(key) === entry) waitingCards.delete(key)
      notifyWaitingCards()
    }
  }, [key, element, kind])
  return setElement
}

function offscreenWaitingCard(prefix: string) {
  for (const [key, card] of waitingCards) {
    if (key.startsWith(prefix) && !card.inView) return card
  }
  return null
}

const CHIP_TEXT: Record<WaitingCardKind, string> = {
  question: "The agent waits for your answer",
  terminal: "A terminal waits for you",
}

export function WaitingCardChip({
  agentId,
  viewerContextId,
}: {
  agentId?: string
  viewerContextId: string
}) {
  const prefix = waitingCardPrefix(viewerContextId, agentId)
  const card = React.useSyncExternalStore(subscribeWaitingCards, () =>
    offscreenWaitingCard(prefix)
  )
  if (!card) return null
  const { element } = card
  const show = () => {
    const reduceMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)"
    ).matches
    element
      .closest("[data-slot='message-scroller-viewport']")
      ?.dispatchEvent(new WheelEvent("wheel", { bubbles: true }))
    element.scrollIntoView({
      block: "center",
      behavior: reduceMotion ? "auto" : "smooth",
    })
    element
      .querySelector<HTMLElement>("input, textarea, button:not([disabled])")
      ?.focus({ preventScroll: true })
  }
  const Icon =
    card.kind === "terminal" ? SquareTerminalIcon : MessageCircleQuestionIcon
  return (
    <Button
      type="button"
      variant="outline"
      className={cn(
        FLOATING_BUTTON_CLASS,
        "max-w-full shadow-md dark:shadow-black/40"
      )}
      onClick={show}
    >
      <Icon className="text-amber-500" />
      <span className="truncate">{CHIP_TEXT[card.kind]}</span>
    </Button>
  )
}
