import * as React from "react"

import { useMessageScroller } from "@/components/ui/message-scroller"
import { traceHeadersAbove } from "@/components/ui/trace"
import {
  stopScrollMomentum,
  trackScrollMomentum,
} from "@/features/smith/scroll-momentum"

export type MessageJumpStateSnapshot = {
  hasPreviousMessageJumpTarget: boolean
  hasNextMessageJumpTarget: boolean
}

export type MessageJumpStateStore = {
  getSnapshot: () => MessageJumpStateSnapshot
  subscribe: (listener: () => void) => () => void
}

const JUMP_OFFSET_PX = 8

function createMessageJumpStateStore() {
  let snapshot: MessageJumpStateSnapshot = {
    hasPreviousMessageJumpTarget: false,
    hasNextMessageJumpTarget: false,
  }
  const listeners = new Set<() => void>()

  return {
    getSnapshot: () => snapshot,
    setSnapshot: (nextSnapshot: MessageJumpStateSnapshot) => {
      if (
        snapshot.hasPreviousMessageJumpTarget ===
          nextSnapshot.hasPreviousMessageJumpTarget &&
        snapshot.hasNextMessageJumpTarget ===
          nextSnapshot.hasNextMessageJumpTarget
      ) {
        return
      }
      snapshot = nextSnapshot
      for (const listener of listeners) listener()
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

export function useMessageJumpValue<T>(
  store: MessageJumpStateStore,
  selector: (snapshot: MessageJumpStateSnapshot) => T
) {
  return React.useSyncExternalStore(
    store.subscribe,
    () => selector(store.getSnapshot()),
    () => selector(store.getSnapshot())
  )
}

function anchorScrollTop(anchor: HTMLElement, viewport: HTMLElement) {
  return (
    anchor.getBoundingClientRect().top -
    viewport.getBoundingClientRect().top +
    viewport.scrollTop
  )
}

function messageAnchors(viewport: HTMLElement) {
  return [
    ...viewport.querySelectorAll<HTMLElement>(
      "[data-user-message-anchor='true']"
    ),
  ]
}

function messageAnchorTops(viewport: HTMLElement) {
  return messageAnchors(viewport).map((anchor) =>
    anchorScrollTop(anchor, viewport)
  )
}

function previousMessageJumpTop(viewport: HTMLElement) {
  const viewportTop = viewport.scrollTop + JUMP_OFFSET_PX - 1
  let target: number | null = null
  for (const top of messageAnchorTops(viewport)) {
    if (top >= viewportTop) break
    target = top
  }
  return target
}

function nextMessageJumpTop(viewport: HTMLElement) {
  const viewportTop = viewport.scrollTop + JUMP_OFFSET_PX + 1
  const maxScrollTop = viewport.scrollHeight - viewport.clientHeight
  if (viewport.scrollTop >= maxScrollTop - 1) return null
  for (const top of messageAnchorTops(viewport)) {
    if (top > viewportTop) return top
  }
  return null
}

function releaseFollowOutput(viewport: HTMLElement) {
  viewport.dispatchEvent(new WheelEvent("wheel", { bubbles: true }))
}

export function newTurnHoldsTop(viewport: HTMLElement) {
  const spacer = viewport.querySelector<HTMLElement>(
    "[data-message-scroller-spacer]"
  )
  return Boolean(spacer && !spacer.hidden)
}

function releaseFollowOutputForReader(viewport: HTMLElement) {
  if (newTurnHoldsTop(viewport)) return
  releaseFollowOutput(viewport)
}

function isOpeningToolCollapsibleTrigger(
  target: EventTarget | null,
  viewport: HTMLElement
) {
  if (!(target instanceof Element)) return false
  const selector = "[data-conversation-tool-collapsible-trigger='true']"
  const trigger =
    target.closest<HTMLElement>(selector) ??
    (target.closest("button")
      ? null
      : target
          .closest("[data-agent-notice-header]")
          ?.querySelector<HTMLElement>(selector))
  if (!trigger || !viewport.contains(trigger)) return false
  return trigger.getAttribute("aria-expanded") !== "true"
}

export function useAppShellMessageScroll() {
  const { scrollToEnd, scrollToStart } = useMessageScroller()
  const [viewport, setViewport] = React.useState<HTMLDivElement | null>(null)
  const [jumpStateStore] = React.useState(createMessageJumpStateStore)

  React.useEffect(() => {
    if (!viewport) return

    let frame = 0
    const syncJumpState = () => {
      if (frame) return
      frame = window.requestAnimationFrame(() => {
        frame = 0
        if (!viewport.isConnected) return
        jumpStateStore.setSnapshot({
          hasPreviousMessageJumpTarget:
            previousMessageJumpTop(viewport) !== null,
          hasNextMessageJumpTarget: nextMessageJumpTop(viewport) !== null,
        })
      })
    }

    const handlePointerDown = (event: PointerEvent) => {
      if (isOpeningToolCollapsibleTrigger(event.target, viewport)) {
        releaseFollowOutputForReader(viewport)
      }
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        (event.key === "Enter" || event.key === " ") &&
        isOpeningToolCollapsibleTrigger(event.target, viewport)
      ) {
        releaseFollowOutputForReader(viewport)
      }
    }

    const handleDownwardWheel = (event: WheelEvent) => {
      if (event.deltaY <= 0 || !event.isTrusted) return
      const maxScrollTop = viewport.scrollHeight - viewport.clientHeight
      if (viewport.scrollTop < maxScrollTop - 1) return
      if (newTurnHoldsTop(viewport)) return
      event.stopPropagation()
    }

    const handleSelectionChange = () => {
      const selection = document.getSelection()
      if (!selection || selection.isCollapsed) return
      if (viewport.contains(selection.anchorNode)) {
        releaseFollowOutputForReader(viewport)
      }
    }

    const untrackMomentum = trackScrollMomentum(viewport)
    syncJumpState()
    const resizeObserver =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(syncJumpState)
    resizeObserver?.observe(viewport)
    if (viewport.firstElementChild) {
      resizeObserver?.observe(viewport.firstElementChild)
    }
    viewport.addEventListener("scroll", syncJumpState, { passive: true })
    viewport.addEventListener("pointerdown", handlePointerDown, {
      capture: true,
      passive: true,
    })
    viewport.addEventListener("keydown", handleKeyDown, { capture: true })
    viewport.addEventListener("wheel", handleDownwardWheel, {
      capture: true,
      passive: true,
    })
    document.addEventListener("selectionchange", handleSelectionChange)

    return () => {
      untrackMomentum()
      window.cancelAnimationFrame(frame)
      resizeObserver?.disconnect()
      viewport.removeEventListener("scroll", syncJumpState)
      viewport.removeEventListener("pointerdown", handlePointerDown, {
        capture: true,
      })
      viewport.removeEventListener("keydown", handleKeyDown, { capture: true })
      viewport.removeEventListener("wheel", handleDownwardWheel, {
        capture: true,
      })
      document.removeEventListener("selectionchange", handleSelectionChange)
    }
  }, [jumpStateStore, viewport])

  const jumpTo = (getTop: (viewport: HTMLElement) => number | null) => {
    if (!viewport) return
    const top = getTop(viewport)
    if (top === null) return
    releaseFollowOutput(viewport)
    stopScrollMomentum(viewport)
    viewport.scrollTo({
      top: Math.max(0, top - JUMP_OFFSET_PX),
      behavior: "auto",
    })
  }

  const messageInView = () => {
    if (!viewport) return null
    const viewportTop = viewport.scrollTop + JUMP_OFFSET_PX - 1
    return (
      messageAnchors(viewport).find(
        (anchor) => anchorScrollTop(anchor, viewport) >= viewportTop
      ) ?? null
    )
  }
  const jumpToMessageBefore = (
    from: HTMLElement | null,
    olderAtStart: boolean
  ) => {
    if (!viewport) return true
    const anchors = messageAnchors(viewport)
    const index = from ? anchors.indexOf(from) : anchors.length
    const target = anchors[(index < 0 ? anchors.length : index) - 1]
    const gap = viewport.querySelector("[data-conversation-history-gap]")
    const isAfter = (node: Element, other: Element) =>
      Boolean(
        other.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING
      )
    if (gap) {
      const startsAfterGap = from
        ? isAfter(from, gap)
        : anchorScrollTop(gap as HTMLElement, viewport) < viewport.scrollTop
      if (startsAfterGap && !(target && isAfter(target, gap))) return false
    } else if (!target && olderAtStart) {
      return false
    }
    if (target) jumpTo((view) => anchorScrollTop(target, view))
    return true
  }
  const jumpToNextMessage = () => jumpTo(nextMessageJumpTop)
  const scrollConversationToBottom = () => {
    if (viewport) stopScrollMomentum(viewport)
    scrollToEnd({ behavior: "auto" })
  }
  const scrollConversationToTop = () => {
    if (viewport) stopScrollMomentum(viewport)
    scrollToStart({ behavior: "auto" })
  }

  const takeOverScroll = () => {
    if (viewport) stopScrollMomentum(viewport)
  }

  return {
    jumpStateStore: jumpStateStore as MessageJumpStateStore,
    jumpToElement: (element: HTMLElement) =>
      jumpTo(
        (view) => anchorScrollTop(element, view) - traceHeadersAbove(element)
      ),
    jumpToNextMessage,
    jumpToMessageBefore,
    messageInView,
    scrollConversationToBottom,
    scrollConversationToTop,
    setViewport,
    takeOverScroll,
    viewport,
  }
}
