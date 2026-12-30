import * as React from "react"

import { useMessageScroller } from "@/components/ui/message-scroller"
import { traceHeadersAbove } from "@/components/ui/trace"
import {
  stopScrollMomentum,
  trackScrollMomentum,
} from "@/features/smith/scroll-momentum"

// Scroll behavior comes from the shadcn MessageScroller primitive. This module
// adds the Smith extras on top of it: jumps to the previous or next user message and extra
// "the reader is busy here" signals that stop follow-output.

export type MessageJumpStateSnapshot = {
  hasPreviousMessageJumpTarget: boolean
  hasNextMessageJumpTarget: boolean
}

export type MessageJumpStateStore = {
  getSnapshot: () => MessageJumpStateSnapshot
  subscribe: (listener: () => void) => () => void
}

/** The space above a message after a jump. */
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

// The primitive stops follow-output on wheel, touch, and scroll keys. A
// synthetic wheel event reuses that path for other reader signals.
function releaseFollowOutput(viewport: HTMLElement) {
  viewport.dispatchEvent(new WheelEvent("wheel", { bubbles: true }))
}

/**
 * Whether a new turn holds the top of the view: the scroller shows its
 * spacer below the reply, so the turn can start at the top.
 */
export function newTurnHoldsTop(viewport: HTMLElement) {
  const spacer = viewport.querySelector<HTMLElement>(
    "[data-message-scroller-spacer]"
  )
  return Boolean(spacer && !spacer.hidden)
}

/**
 * Stop follow-output for a reader signal (opening a tool row, a key, a
 * text selection). While a new turn holds the top, do nothing: the
 * scroller keeps the turn in place as the row opens. Freed there, it sees
 * the end of the reply in view, follows the bottom again, and its next
 * scroll to the end removes the spacer, so the view jumps.
 */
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
    // The whole line of a notice opens it, except the link to the agent.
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

    // The primitive ends follow-output on every wheel event. A trackpad
    // fling sends its rest as wheel events also after the view reached the
    // bottom; the last scroll event turned following on, and those wheel
    // events turned it off again, with no scroll event after them. So a
    // downward wheel that cannot move the view (it is at the bottom) does
    // not reach the primitive. Every other wheel does: a downward wheel
    // above the bottom is how the reader leaves a new turn that the
    // scroller holds at the top.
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

  /** The first message from the top of the view on: a jump starts there. */
  const messageInView = () => {
    if (!viewport) return null
    const viewportTop = viewport.scrollTop + JUMP_OFFSET_PX - 1
    return (
      messageAnchors(viewport).find(
        (anchor) => anchorScrollTop(anchor, viewport) >= viewportTop
      ) ?? null
    )
  }
  /**
   * Jump to the last message before `from`, or to the last one of all. The
   * result is false when older messages must load first. `olderAtStart`:
   * messages before the first row are not loaded. The row of a gap says it for
   * the messages between the head and the tail (see
   * `conversation-history-window.ts`).
   */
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
        // Below the headers of the open lines around it.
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
