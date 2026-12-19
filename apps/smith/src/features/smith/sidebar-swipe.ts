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
const MOBILE_SIDEBAR_SELECTOR = '[data-sidebar="sidebar"][data-mobile="true"]'
const OVERLAY_OF_SHEET_SELECTOR = '[data-slot="sheet-overlay"]'

type SidebarDrag = {
  opening: boolean
  // The finger's x when the drag started, and now.
  originX: number
  x: number
  // The sidebar and its backdrop, and the sidebar's width. Set when the
  // sidebar is first seen in the page.
  popup: HTMLElement | null
  overlay: HTMLElement | null
  width: number
  // The pending animation frame, or 0.
  frame: number
  // The last finger positions, for the speed at the end.
  samples: Array<{ time: number; x: number }>
}

/**
 * How far the sidebar is out, in pixels: 0 to `width` while it opens, and
 * 0 down to minus `width` while it closes. `progress` is the open part, 0
 * to 1.
 */
export function sidebarDragPosition(
  opening: boolean,
  travel: number,
  width: number
) {
  const offset = opening
    ? Math.min(Math.max(travel, 0), width)
    : Math.max(Math.min(travel, 0), -width)
  return { offset, progress: opening ? offset / width : 1 + offset / width }
}

/**
 * On a touch screen with the compact layout, a swipe to the right on the page
 * opens the sidebar, and a swipe to the left closes it. The sidebar follows
 * the finger, and goes to the nearer end (or where a flick sends it) when the
 * finger lifts. The swipe can start anywhere, not only at the screen edge
 * (Safari uses the edge for Back).
 *
 * A move must cost almost nothing, or the sidebar falls behind the finger:
 * - One write for each frame, to the inline style of the sidebar and of its
 *   backdrop only. A CSS variable on the root element makes the browser
 *   compute the style of the whole page again on each move (40 ms).
 * - No layout read on a move: the width is read one time.
 * - No React state change on a move.
 * - The sidebar stays in the page while it is closed (`keepMounted`), so the
 *   drag does not wait for React to build it.
 * `styles.css` stops the sheet's transition during the drag.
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

    const position = (current: SidebarDrag) =>
      sidebarDragPosition(
        current.opening,
        current.x - current.originX,
        current.width || Math.min(window.innerWidth * 0.75, 384)
      )

    // Put the sidebar and its backdrop at the place of the finger.
    const place = () => {
      if (!drag) return
      drag.frame = 0
      if (!drag.popup) {
        drag.popup = document.querySelector<HTMLElement>(
          MOBILE_SIDEBAR_SELECTOR
        )
        drag.overlay =
          drag.popup?.parentElement?.querySelector<HTMLElement>(
            OVERLAY_OF_SHEET_SELECTOR
          ) ?? null
      }
      const { popup, overlay } = drag
      if (!popup) {
        // Not in the page yet. Look again in the next frame.
        drag.frame = requestAnimationFrame(place)
        return
      }
      // The one layout read of the drag. It is 0 while the sheet is hidden.
      if (!drag.width) drag.width = popup.offsetWidth
      const { offset, progress } = position(drag)
      popup.style.setProperty(
        "translate",
        drag.opening
          ? `min(0px, calc(-100% + ${offset}px)) 0`
          : `${offset}px 0`,
        "important"
      )
      overlay?.style.setProperty("opacity", String(progress), "important")
      // The sheet was hidden at the first frame: read its width in the next.
      if (!drag.width) drag.frame = requestAnimationFrame(place)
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
          !target.closest(OVERLAY_OF_SHEET_SELECTOR)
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
      const current = drag
      drag = null
      cancelAnimationFrame(current.frame)
      const { samples } = current
      const last = samples[samples.length - 1]
      // The speed over about the last 80 ms.
      const earlier =
        samples.find((sample) => last && last.time - sample.time <= 80) ?? last
      const velocity =
        last && earlier && last.time > earlier.time
          ? (last.x - earlier.x) / (last.time - earlier.time)
          : 0
      const open = sidebarSettlesOpen(position(current).progress, velocity)
      // Give the sidebar back to its CSS transition. It starts at the place
      // of the finger and ends at the open or the closed position.
      root.removeAttribute(DRAG_ATTRIBUTE)
      current.popup?.style.removeProperty("translate")
      current.overlay?.style.removeProperty("opacity")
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
        drag.x = touch.clientX
        drag.samples.push({ time: event.timeStamp, x: touch.clientX })
        if (drag.samples.length > 8) drag.samples.shift()
        if (!drag.frame) drag.frame = requestAnimationFrame(place)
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
        x: touch.clientX,
        popup: null,
        overlay: null,
        width: 0,
        frame: 0,
        samples: [{ time: event.timeStamp, x: touch.clientX }],
      }
      root.setAttribute(DRAG_ATTRIBUTE, opening ? "opening" : "closing")
      place()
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
