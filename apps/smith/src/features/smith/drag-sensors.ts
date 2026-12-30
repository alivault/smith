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

const MOUSE_DISTANCE_PX = 6
const HOLD_MS = 400
const HOLD_SLOP_PX = 8
const TOUCH_DISTANCE_PX = 6

function startsInside(event: React.SyntheticEvent) {
  return event.currentTarget.contains(event.target as Node)
}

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

export function useDragSensors() {
  return useSensors(
    useSensor(MouseDragSensor, {
      activationConstraint: { distance: MOUSE_DISTANCE_PX },
    }),
    useSensor(HoldDragSensor)
  )
}
