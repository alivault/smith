import * as React from "react"

import { useSidebar } from "@/components/ui/sidebar"

// A sideways move of this size, in pixels, starts the drag.
export const SWIPE_SLOP = 12
// The move is sideways when it is this many times longer than it is high.
const SWIPE_RATIO = 2
// A finger faster than this, in pixels per millisecond, decides where the
// sidebar goes when it lifts.
const FLICK_SPEED = 0.4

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
  if (height >= SWIPE_SLOP && height * SWIPE_RATIO > width) return null
  if (width < SWIPE_SLOP) return undefined
  if (height * SWIPE_RATIO > width) return null
  return dx > 0 ? "right" : "left"
}

/**
 * Where the sidebar goes when the finger lifts. `progress` is how far the
 * sidebar is open (0 to 1). `velocity` is the finger's speed in pixels per
 * millisecond; it is positive to the right.
 */
export function sidebarSettlesOpen(progress: number, velocity: number) {
  if (velocity > FLICK_SPEED) return true
  if (velocity < -FLICK_SPEED) return false
  return progress > 0.5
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

const DRAG_ATTRIBUTE = "data-sidebar-drag"
const DRAG_OFFSET_PROPERTY = "--sidebar-drag-x"
const DRAG_PROGRESS_PROPERTY = "--sidebar-drag-progress"
const MOBILE_SIDEBAR_SELECTOR = '[data-sidebar="sidebar"][data-mobile="true"]'

type SidebarDrag = {
  opening: boolean
  // The finger's x when the drag started.
  originX: number
  progress: number
  // The last finger positions, for the speed at the end.
  samples: Array<{ time: number; x: number }>
}

/** The width of the mobile sidebar. Before it is in the page: its CSS width. */
function mobileSidebarWidth() {
  const width = document
    .querySelector(MOBILE_SIDEBAR_SELECTOR)
    ?.getBoundingClientRect().width
  return width || Math.min(window.innerWidth * 0.75, 384)
}

/**
 * On a touch screen with the compact layout, a swipe to the right on the page
 * opens the sidebar, and a swipe to the left closes it. The sidebar follows
 * the finger, and goes to the nearer end (or where a flick sends it) when the
 * finger lifts. The swipe can start anywhere, not only at the screen edge
 * (Safari uses the edge for Back).
 *
 * During the drag, `styles.css` places the sidebar and its backdrop from two
 * CSS variables on the root element. No React state changes on a move.
 */
export function useSidebarSwipe() {
  const { isMobile, openMobile, setOpenMobile } = useSidebar()
  const openRef = React.useRef(openMobile)
  openRef.current = openMobile
  const setOpenRef = React.useRef(setOpenMobile)
  setOpenRef.current = setOpenMobile

  React.useEffect(() => {
    if (!isMobile) return
    const root = document.documentElement
    let start: { x: number; y: number; target: Element } | null = null
    let drag: SidebarDrag | null = null

    const place = (x: number) => {
      if (!drag) return
      const width = mobileSidebarWidth()
      const travel = x - drag.originX
      // Opening: 0 to the width. Closing: 0 down to minus the width.
      const offset = drag.opening
        ? Math.min(Math.max(travel, 0), width)
        : Math.max(Math.min(travel, 0), -width)
      drag.progress = drag.opening ? offset / width : 1 + offset / width
      root.style.setProperty(DRAG_OFFSET_PROPERTY, `${offset}px`)
      root.style.setProperty(DRAG_PROGRESS_PROPERTY, String(drag.progress))
    }

    // True when a swipe from `target` in `direction` moves the sidebar.
    const startsDrag = (target: Element, direction: SwipeDirection) => {
      const open = openRef.current
      // Right opens, left closes. The other direction does nothing.
      if (open ? direction !== "left" : direction !== "right") return false
      // Not during a text selection: the drag moves its handles.
      if (!document.getSelection()?.isCollapsed) return false
      if (open) {
        // On the sidebar or on the dimmed page behind it.
        if (
          !target.closest(MOBILE_SIDEBAR_SELECTOR) &&
          !target.closest('[data-slot="sheet-overlay"]')
        ) {
          return false
        }
      } else if (
        !target.closest('[data-slot="sidebar-inset"]') ||
        target.closest(OVERLAY_SELECTOR)
      ) {
        // Only on the page, not on a dialog, a drawer or a menu over it.
        return false
      }
      return !elementTakesSwipe(target, direction)
    }

    const end = () => {
      start = null
      if (!drag) return
      const { progress, samples } = drag
      drag = null
      const last = samples[samples.length - 1]
      // The speed over about the last 80 ms.
      const earlier =
        samples.find((sample) => last && last.time - sample.time <= 80) ?? last
      const velocity =
        last && earlier && last.time > earlier.time
          ? (last.x - earlier.x) / (last.time - earlier.time)
          : 0
      const open = sidebarSettlesOpen(progress, velocity)
      // Give the sidebar back to its CSS transition. It starts at the place
      // of the finger and ends at the open or the closed position.
      root.removeAttribute(DRAG_ATTRIBUTE)
      root.style.removeProperty(DRAG_OFFSET_PROPERTY)
      root.style.removeProperty(DRAG_PROGRESS_PROPERTY)
      if (open !== openRef.current) setOpenRef.current(open)
    }

    const onStart = (event: TouchEvent) => {
      if (drag) end()
      const touch = event.touches[0]
      start =
        event.touches.length === 1 && touch && event.target instanceof Element
          ? { x: touch.clientX, y: touch.clientY, target: event.target }
          : null
    }
    const onMove = (event: TouchEvent) => {
      const touch = event.touches[0]
      if (!touch || event.touches.length !== 1) {
        end()
        return
      }
      if (drag) {
        // The drag owns this touch: the page must not scroll with it.
        if (event.cancelable) event.preventDefault()
        drag.samples.push({ time: event.timeStamp, x: touch.clientX })
        if (drag.samples.length > 8) drag.samples.shift()
        place(touch.clientX)
        return
      }
      if (!start) return
      const swipe = swipeAfterMove(
        touch.clientX - start.x,
        touch.clientY - start.y
      )
      if (swipe === undefined) return
      const { target } = start
      start = null
      if (!swipe || !startsDrag(target, swipe)) return

      const opening = !openRef.current
      drag = {
        opening,
        originX: touch.clientX,
        progress: opening ? 0 : 1,
        samples: [{ time: event.timeStamp, x: touch.clientX }],
      }
      place(touch.clientX)
      root.setAttribute(DRAG_ATTRIBUTE, opening ? "opening" : "closing")
      // The sidebar must be in the page to follow the finger.
      if (opening) setOpenRef.current(true)
      if (event.cancelable) event.preventDefault()
    }

    // Capture: some controls stop touch events before they reach the document.
    const passive = { capture: true, passive: true } as const
    // Not passive: a move that drags the sidebar stops the page scroll.
    const active = { capture: true, passive: false } as const
    document.addEventListener("touchstart", onStart, passive)
    document.addEventListener("touchmove", onMove, active)
    document.addEventListener("touchend", end, passive)
    document.addEventListener("touchcancel", end, passive)
    return () => {
      end()
      document.removeEventListener("touchstart", onStart, passive)
      document.removeEventListener("touchmove", onMove, active)
      document.removeEventListener("touchend", end, passive)
      document.removeEventListener("touchcancel", end, passive)
    }
  }, [isMobile])
}
