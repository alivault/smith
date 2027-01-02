import * as React from "react"

import { useSidebar } from "@/components/ui/sidebar"

export const SWIPE_SLOP = 12
const SWIPE_RATIO = 2
const FLICK_SPEED = 0.4

export type SwipeDirection = "left" | "right"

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

export function sidebarSettlesOpen(progress: number, velocity: number) {
  if (velocity > FLICK_SPEED) return true
  if (velocity < -FLICK_SPEED) return false
  return progress > 0.5
}

const OWN_DRAG_SELECTOR =
  'input, textarea, select, [contenteditable="true"], [role="slider"], canvas, iframe, video, .xterm, [data-no-sidebar-swipe]'

const OVERLAY_SELECTOR =
  '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]'

function elementTakesSwipe(target: Element, direction: SwipeDirection) {
  if (target.closest(OWN_DRAG_SELECTOR)) return true
  for (
    let element: Element | null = target;
    element && element !== document.documentElement;
    element = element.parentElement
  ) {
    const style = getComputedStyle(element)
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
  originX: number
  x: number
  popup: HTMLElement | null
  overlay: HTMLElement | null
  width: number
  frame: number
  samples: Array<{ time: number; x: number }>
}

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
        drag.frame = requestAnimationFrame(place)
        return
      }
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
      if (!drag.width) drag.frame = requestAnimationFrame(place)
    }

    const startsDrag = (target: Element, direction: SwipeDirection) => {
      const open = openRef.current
      if (open ? direction !== "left" : direction !== "right") return false
      if (!document.getSelection()?.isCollapsed) return false
      if (open) {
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
      const earlier =
        samples.find((sample) => last && last.time - sample.time <= 80) ?? last
      const velocity =
        last && earlier && last.time > earlier.time
          ? (last.x - earlier.x) / (last.time - earlier.time)
          : 0
      const open = sidebarSettlesOpen(position(current).progress, velocity)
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
      if (opening) setOpenRef.current(true)
      if (event.cancelable) event.preventDefault()
    }

    const passive = { capture: true, passive: true } as const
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
