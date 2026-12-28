import * as React from "react"

import { useMessageScroller } from "@/components/ui/message-scroller"

const END_THRESHOLD_PX = 8
/** The space that a row keeps to the edge of the view. */
const ROW_MARGIN_PX = 12

const SCROLL_KEYS = new Set([
  "ArrowDown",
  "ArrowUp",
  "End",
  "Home",
  "PageDown",
  "PageUp",
  " ",
])

function viewportOf(element: Element | null) {
  return element?.closest<HTMLElement>("[data-conversation-viewport]") ?? null
}

function maxScrollTop(viewport: HTMLElement) {
  return viewport.scrollHeight - viewport.clientHeight
}

function hasSpacer(viewport: HTMLElement) {
  const spacer = viewport.querySelector<HTMLElement>(
    "[data-message-scroller-spacer]"
  )
  return Boolean(spacer && !spacer.hidden)
}

export type QueueScroll = {
  /**
   * Keep the view still over a change of the queue that `commit` makes: at
   * the end of the conversation, the view stays at the end.
   */
  settle: () => void
  /** Keep this still from now on, not from the next scroll or new line. */
  hold: (element: HTMLElement | null) => void
  /** Bring a row into view, with the least movement. */
  reveal: (row: HTMLElement) => void
  /** Bring a message that the user queued just now into view. */
  revealQueued: (row: HTMLElement) => void
}

/**
 * The scroller follows the end of the conversation, but one frame late: it
 * scrolls in the frame after the one that shows a new line of the answer.
 * Below the end there was nothing to see. The waiting messages are there
 * now, and each new line would push them down and pull them back. So follow
 * the end before the paint, with the same rules as the scroller: a reader
 * who scrolled up stays where he is, and a new turn at the top of the view
 * stays there too.
 *
 * `pinned` gives what must not move while the view does not follow the end,
 * below an answer that grows: the message that the user edits, or the list
 * while he drags in it.
 */
export function useQueueScroll({
  autoScroll,
  listRef,
  pinned,
  shown,
}: {
  autoScroll: boolean
  listRef: React.RefObject<HTMLElement | null>
  pinned: () => HTMLElement | null
  /** Whether the queue has rows. */
  shown: boolean
}): QueueScroll {
  const { scrollToEnd } = useMessageScroller()
  const followsRef = React.useRef(false)
  const pinRef = React.useRef<{ row: HTMLElement; top: number } | null>(null)
  const getPinned = React.useEffectEvent(pinned)

  React.useLayoutEffect(() => {
    const viewport = viewportOf(listRef.current)
    const content = viewport?.querySelector<HTMLElement>(
      '[data-slot="message-scroller-content"]'
    )
    if (!shown || !viewport || !content) return

    let last = viewport.scrollTop
    const atEnd = () =>
      viewport.scrollTop >= maxScrollTop(viewport) - END_THRESHOLD_PX
    const measurePin = () => {
      const row = getPinned()
      pinRef.current = row
        ? { row, top: row.getBoundingClientRect().top }
        : null
    }
    // The rows of this commit can already be below the view: the scroller
    // knows best whether it was at the end before them.
    followsRef.current =
      autoScroll &&
      !viewport.getAttribute("data-scrollable")?.split(" ").includes("end")

    const onScroll = () => {
      const top = viewport.scrollTop
      if (atEnd()) followsRef.current = autoScroll
      else if (top < last - 0.5) followsRef.current = false
      last = top
      measurePin()
    }
    const release = () => {
      followsRef.current = false
    }
    const onWheel = (event: WheelEvent) => {
      // A downward wheel at the end moves nothing (see
      // `handleDownwardWheel` in `use-app-shell-message-scroll.ts`).
      if (event.deltaY > 0 && viewport.scrollTop >= maxScrollTop(viewport) - 1)
        return
      release()
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.target === viewport && SCROLL_KEYS.has(event.key)) release()
    }
    const observer = new ResizeObserver(() => {
      const pin = pinRef.current
      if (followsRef.current && !hasSpacer(viewport)) {
        const max = maxScrollTop(viewport)
        if (Math.abs(viewport.scrollTop - max) > 0.5) viewport.scrollTop = max
      } else if (pin?.row.isConnected && getPinned() === pin.row) {
        const moved = pin.row.getBoundingClientRect().top - pin.top
        const view = viewport.getBoundingClientRect()
        if (Math.abs(moved) > 0.5 && pin.top < view.bottom)
          viewport.scrollTop += moved
      }
      last = viewport.scrollTop
      measurePin()
    })
    observer.observe(content)
    viewport.addEventListener("scroll", onScroll, { passive: true })
    viewport.addEventListener("wheel", onWheel, { passive: true })
    viewport.addEventListener("touchmove", release, { passive: true })
    viewport.addEventListener("keydown", onKeyDown)
    return () => {
      observer.disconnect()
      viewport.removeEventListener("scroll", onScroll)
      viewport.removeEventListener("wheel", onWheel)
      viewport.removeEventListener("touchmove", release)
      viewport.removeEventListener("keydown", onKeyDown)
    }
  }, [autoScroll, listRef, shown])

  const settle = () => {
    const viewport = viewportOf(listRef.current)
    if (!viewport || !followsRef.current || hasSpacer(viewport)) return
    viewport.scrollTop = maxScrollTop(viewport)
  }

  const hold = (element: HTMLElement | null) => {
    pinRef.current = element
      ? { row: element, top: element.getBoundingClientRect().top }
      : null
  }

  const reveal = (row: HTMLElement) => {
    const viewport = viewportOf(row)
    if (!viewport) return
    const view = viewport.getBoundingClientRect()
    const rect = row.getBoundingClientRect()
    const below = rect.bottom + ROW_MARGIN_PX - view.bottom
    const above = view.top + ROW_MARGIN_PX - rect.top
    // The top wins for a row that is higher than the view.
    if (above > 0) viewport.scrollTop -= above
    else if (below > 0) viewport.scrollTop += Math.min(below, -above)
  }

  const revealQueued = (row: HTMLElement) => {
    const viewport = viewportOf(row)
    if (!viewport) return
    const view = viewport.getBoundingClientRect()
    const rect = row.getBoundingClientRect()
    if (rect.top >= view.top && rect.bottom <= view.bottom) return
    // At the end, the view follows the answer again, as after a send.
    scrollToEnd({ behavior: "auto" })
    reveal(row)
  }

  return { hold, reveal, revealQueued, settle }
}

/**
 * Move the rows to their new places after `commit`, not at once. A row that
 * the user drags starts where he let it go.
 */
export function animateQueueRows(list: HTMLElement | null, commit: () => void) {
  const places = () =>
    new Map(
      [...(list?.querySelectorAll<HTMLElement>("[data-queue-slot]") ?? [])].map(
        (row) => [row.dataset.queueSlot!, row.getBoundingClientRect().top]
      )
    )
  const before = places()
  commit()
  if (!list || window.matchMedia("(prefers-reduced-motion: reduce)").matches)
    return
  for (const row of list.querySelectorAll<HTMLElement>("[data-queue-slot]")) {
    const old = before.get(row.dataset.queueSlot!)
    if (old === undefined) continue
    const moved = old - row.getBoundingClientRect().top
    if (Math.abs(moved) < 1) continue
    row.animate(
      [{ transform: `translateY(${moved}px)` }, { transform: "none" }],
      { duration: 160, easing: "cubic-bezier(0.2, 0, 0, 1)" }
    )
  }
}
