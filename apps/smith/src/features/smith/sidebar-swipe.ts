import * as React from "react"

import { useSidebar } from "@/components/ui/sidebar"

// The finger must travel this far sideways, in pixels.
const SWIPE_DISTANCE = 64
// The swipe is sideways when it is this many times longer than it is high.
const SWIPE_RATIO = 2
// A move of this size decides if the gesture is a swipe or a scroll.
const SWIPE_SLOP = 12

export type SwipeDirection = "left" | "right"

/**
 * What a touch gesture is after a move of (dx, dy) pixels: a swipe to one
 * side, not a swipe (`null`, for example a scroll), or not yet known
 * (`undefined`).
 */
export function swipeAfterMove(
  dx: number,
  dy: number
): SwipeDirection | null | undefined {
  const width = Math.abs(dx)
  const height = Math.abs(dy)
  if (height > SWIPE_SLOP && height * SWIPE_RATIO > width) return null
  if (width < SWIPE_DISTANCE) return undefined
  return dx > 0 ? "right" : "left"
}

// Elements that use a sideways drag themselves.
const OWN_DRAG_SELECTOR =
  'input, textarea, select, [contenteditable="true"], [role="slider"], canvas, iframe, video, .xterm, [data-no-sidebar-swipe]'

// Floating UI over the page.
const OVERLAY_SELECTOR =
  '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]'

/**
 * True when a swipe that starts on `target` must stay with the page: the
 * element handles a sideways drag, or a list under the finger can scroll in
 * that direction.
 */
function elementTakesSwipe(target: Element, direction: SwipeDirection) {
  if (target.closest(OWN_DRAG_SELECTOR)) return true
  for (
    let element: Element | null = target;
    element && element !== document.documentElement;
    element = element.parentElement
  ) {
    const style = getComputedStyle(element)
    // The element handles horizontal touches in script (swipe rows, the
    // browser view, drag handles).
    if (style.touchAction === "none" || style.touchAction === "pan-y") {
      return true
    }
    if (
      (style.overflowX === "auto" || style.overflowX === "scroll") &&
      element.scrollWidth > element.clientWidth + 1
    ) {
      const canScrollBack = element.scrollLeft > 1
      const canScrollOn =
        element.scrollLeft + element.clientWidth < element.scrollWidth - 1
      if (direction === "right" ? canScrollBack : canScrollOn) return true
    }
  }
  return false
}

/**
 * On a touch screen with the compact layout, a swipe to the right on the page
 * opens the sidebar, and a swipe to the left closes it. The swipe can start
 * anywhere, not only at the screen edge (Safari uses the edge for Back).
 */
export function useSidebarSwipe() {
  const { isMobile, openMobile, setOpenMobile } = useSidebar()
  const openRef = React.useRef(openMobile)
  openRef.current = openMobile
  const setOpenRef = React.useRef(setOpenMobile)
  setOpenRef.current = setOpenMobile

  React.useEffect(() => {
    if (!isMobile) return
    let start: { x: number; y: number; target: Element } | null = null

    const onStart = (event: TouchEvent) => {
      const touch = event.touches[0]
      start =
        event.touches.length === 1 && touch && event.target instanceof Element
          ? { x: touch.clientX, y: touch.clientY, target: event.target }
          : null
    }
    const onMove = (event: TouchEvent) => {
      const touch = event.touches[0]
      if (!start || !touch || event.touches.length !== 1) {
        start = null
        return
      }
      const swipe = swipeAfterMove(
        touch.clientX - start.x,
        touch.clientY - start.y
      )
      if (swipe === undefined) return
      const { target } = start
      start = null
      if (!swipe) return

      const open = openRef.current
      // Right opens, left closes. The other direction does nothing.
      if (open ? swipe !== "left" : swipe !== "right") return
      // Not during a text selection: the drag moves its handles.
      if (!document.getSelection()?.isCollapsed) return
      const sidebar = target.closest('[data-sidebar="sidebar"]')
      if (open) {
        // On the sidebar or on the dimmed page behind it.
        const backdrop = target.closest('[data-slot="sheet-overlay"]')
        if (!sidebar && !backdrop) return
      } else if (
        !target.closest('[data-slot="sidebar-inset"]') ||
        target.closest(OVERLAY_SELECTOR)
      ) {
        // Only on the page, not on a dialog, a drawer or a menu over it.
        return
      }
      if (elementTakesSwipe(target, swipe)) return
      setOpenRef.current(!open)
    }
    const onEnd = () => {
      start = null
    }

    // Capture: some controls stop touch events before they reach the document.
    const options = { capture: true, passive: true } as const
    document.addEventListener("touchstart", onStart, options)
    document.addEventListener("touchmove", onMove, options)
    document.addEventListener("touchend", onEnd, options)
    document.addEventListener("touchcancel", onEnd, options)
    return () => {
      document.removeEventListener("touchstart", onStart, options)
      document.removeEventListener("touchmove", onMove, options)
      document.removeEventListener("touchend", onEnd, options)
      document.removeEventListener("touchcancel", onEnd, options)
    }
  }, [isMobile])
}
