import * as React from "react"

import { useMessageScroller } from "@/components/ui/message-scroller"

const END_THRESHOLD_PX = 8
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
  settle: () => void
  hold: (element: HTMLElement | null) => void
  reveal: (row: HTMLElement) => void
  revealQueued: (row: HTMLElement) => void
}

export function useQueueScroll({
  autoScroll,
  listRef,
  pinned,
  shown,
}: {
  autoScroll: boolean
  listRef: React.RefObject<HTMLElement | null>
  pinned: () => HTMLElement | null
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
    if (above > 0) viewport.scrollTop -= above
    else if (below > 0) viewport.scrollTop += Math.min(below, -above)
  }

  const revealQueued = (row: HTMLElement) => {
    const viewport = viewportOf(row)
    if (!viewport) return
    const view = viewport.getBoundingClientRect()
    const rect = row.getBoundingClientRect()
    if (rect.top >= view.top && rect.bottom <= view.bottom) return
    scrollToEnd({ behavior: "auto" })
    reveal(row)
  }

  return { hold, reveal, revealQueued, settle }
}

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
