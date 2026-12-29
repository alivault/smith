import {
  PointerSensor,
  useSensor,
  useSensors,
  type PointerSensorOptions,
  type SensorInstance,
  type SensorProps,
} from "@dnd-kit/core"

import type * as React from "react"

import { closeContextMenu } from "@/components/ui/context-menu"

/** A drag with the mouse starts after this distance; a shorter move clicks. */
const MOUSE_DISTANCE_PX = 6
/** How long a finger rests to drag. Less than the 500 ms of a context menu. */
const HOLD_MS = 400
/** A finger that moves more than this before that scrolls. */
const HOLD_SLOP_PX = 8
/** How far a finger moves after the hold to drag a row with a menu. */
const TOUCH_DISTANCE_PX = 6

/**
 * Whether the element itself was pressed. The events of its open menu, which
 * is elsewhere in the page, also bubble to it in React.
 */
function startsInside(event: React.SyntheticEvent) {
  return event.currentTarget.contains(event.target as Node)
}

/** The pointer sensor of dnd-kit, without touch: a finger has its own. */
class MouseDragSensor extends PointerSensor {
  static activators = PointerSensor.activators.map((activator) => ({
    ...activator,
    handler: (
      event: Parameters<typeof activator.handler>[0],
      options: PointerSensorOptions
    ) =>
      startsInside(event) &&
      event.nativeEvent.pointerType !== "touch" &&
      activator.handler(event, options),
  }))
}

/**
 * Drags with a finger that rests first; else the finger scrolls the list. The
 * row lifts after the hold. A row with a context menu lifts with the next
 * move: a finger that stays still opens the menu, and a move closes it and
 * drags, as on the home screen of a phone.
 */
class HoldDragSensor implements SensorInstance {
  autoScrollEnabled = true

  private readonly props: SensorProps<object>
  private readonly start: { x: number; y: number }
  private readonly listeners = new AbortController()
  private readonly timer: number
  private held = false
  private dragging = false

  static activators = [
    {
      eventName: "onTouchStart" as const,
      handler: (event: React.TouchEvent) =>
        startsInside(event) && event.nativeEvent.touches.length === 1,
    },
  ]

  /** Safari lets a later listener stop a scroll only when one is there. */
  static setup() {
    const noop = () => {}
    window.addEventListener("touchmove", noop, { passive: false })
    return () => window.removeEventListener("touchmove", noop)
  }

  constructor(props: SensorProps<object>) {
    this.props = props
    const touch = (props.event as TouchEvent).touches[0]!
    this.start = { x: touch.clientX, y: touch.clientY }
    const { signal } = this.listeners
    // The events of a finger go to the element where it went down.
    const target = props.event.target as Element
    const hasMenu = target.closest("[data-slot=context-menu-trigger]") !== null
    this.timer = window.setTimeout(() => {
      this.held = true
      if (!hasMenu) this.lift()
    }, HOLD_MS)
    target.addEventListener("touchmove", this.move as EventListener, {
      passive: false,
      signal,
    })
    target.addEventListener("touchend", this.end, { signal })
    target.addEventListener("touchcancel", this.cancel, { signal })
    window.addEventListener("resize", this.cancel, { signal })
    document.addEventListener("visibilitychange", this.cancel, { signal })
    document.addEventListener("keydown", this.keydown, { signal })
  }

  private readonly move = (event: TouchEvent) => {
    const touch = event.touches[0]
    if (event.touches.length !== 1 || !touch) return this.cancel()
    const point = { x: touch.clientX, y: touch.clientY }
    const distance = Math.hypot(point.x - this.start.x, point.y - this.start.y)
    if (!this.held) {
      if (distance > HOLD_SLOP_PX) this.cancel()
      return
    }
    // From here the finger does not scroll.
    if (event.cancelable) event.preventDefault()
    if (!this.dragging) {
      if (distance <= TOUCH_DISTANCE_PX) return
      closeContextMenu()
      this.lift()
    }
    this.props.onMove(point)
  }

  private lift() {
    this.dragging = true
    this.props.onStart(this.start)
  }

  private readonly end = (event: Event) => {
    // Without this, the row also gets a click.
    if (this.dragging && event.cancelable) event.preventDefault()
    this.stop()
    this.props.onEnd()
  }

  private readonly cancel = () => {
    this.stop()
    this.props.onCancel()
  }

  private readonly keydown = (event: KeyboardEvent) => {
    if (event.code === "Escape") this.cancel()
  }

  private stop() {
    window.clearTimeout(this.timer)
    this.listeners.abort()
    if (!this.dragging) this.props.onAbort(this.props.active)
  }
}

/** The sensors of each list or strip that a drag reorders. */
export function useDragSensors() {
  return useSensors(
    useSensor(MouseDragSensor, {
      activationConstraint: { distance: MOUSE_DISTANCE_PX },
    }),
    useSensor(HoldDragSensor)
  )
}
