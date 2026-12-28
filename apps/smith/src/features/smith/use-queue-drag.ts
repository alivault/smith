import * as React from "react"

import { queueDropPlace, type QueueLane } from "@/features/smith/pending-queue"

/** How far a pointer moves before a press is a drag. */
const DRAG_DISTANCE_PX = 5
/** The part of the view, at its top and bottom, that scrolls in a drag. */
const EDGE_PX = 56
const EDGE_SPEED_PX = 9

type Slot = { element: HTMLElement; top: number; height: number }

function slotOf(element: HTMLElement) {
  const lane = element.dataset.queueLine as QueueLane | undefined
  return lane ? { lane } : { key: element.dataset.queueRow! }
}

/** The parts of a row that a mouse can take: not a field, link, or button. */
function takesRow(target: Element, pointerType: string) {
  if (target.closest("[data-queue-grip]")) return true
  if (pointerType !== "mouse" || !target.closest("[data-queue-handle]"))
    return false
  if (
    target.closest("textarea, input, a, [data-slot=trace-collapsible-content]")
  )
    return false
  const button = target.closest("button")
  return (
    !button || button.hasAttribute("data-conversation-tool-collapsible-trigger")
  )
}

/**
 * Drag a waiting message to another place. The mouse takes the message
 * itself. A finger takes the grip, so that it can scroll on the message.
 *
 * The rows keep their places in the page until the drop; only transforms
 * move them. All places are measured from the top of the list, in each
 * frame, so the row stays under the pointer while the conversation scrolls
 * or the answer above it grows.
 */
export function useQueueDrag({
  listRef,
  onDrop,
  onSort,
}: {
  listRef: React.RefObject<HTMLElement | null>
  /** Commit the new place at once, with the transforms still on the rows. */
  onDrop: (
    key: string,
    place: { lane: QueueLane; index: number },
    clear: () => void
  ) => void
  /** The drag starts or ends: the lane without messages shows its line. */
  onSort: (sorting: boolean) => void
}) {
  const dragRef = React.useRef<{
    stop: () => void
    refresh: () => void
  } | null>(null)
  React.useEffect(() => () => dragRef.current?.stop(), [])

  const start = (event: PointerEvent, row: HTMLElement) => {
    const list = listRef.current
    const key = row.dataset.queueRow
    const viewport = list?.closest<HTMLElement>("[data-conversation-viewport]")
    if (!list || !key || !viewport || dragRef.current) return

    const { pointerId } = event
    const startY = event.clientY
    const grab = startY - row.getBoundingClientRect().top
    let y = startY
    let dragging = false
    let frame = 0
    let slots: Array<Slot> = []
    let from = -1
    let to = -1

    const clear = () => {
      for (const { element } of slots) element.style.transform = ""
    }
    const measure = () => {
      clear()
      const top = list.getBoundingClientRect().top
      slots = [
        ...list.querySelectorAll<HTMLElement>(
          "[data-queue-line], [data-queue-row]"
        ),
      ].map((element) => {
        const rect = element.getBoundingClientRect()
        return { element, top: rect.top - top, height: rect.height }
      })
      from = slots.findIndex(({ element }) => element === row)
      if (to === -1) to = from
    }
    const draw = () => {
      const own = slots[from]
      const last = slots.at(-1)
      if (!own || !last) return
      const wanted = y - grab - list.getBoundingClientRect().top - own.top
      // Below the first line, and not past the last message.
      const offset = Math.min(
        last.top + last.height - own.top - own.height,
        Math.max(slots[0]!.top + slots[0]!.height - own.top, wanted)
      )
      const middle = (slot: Slot) => slot.top + slot.height / 2
      // It changes place with a neighbor when its edge passes the middle.
      to = from
      for (let index = from + 1; index < slots.length; index += 1) {
        if (own.top + own.height + offset > middle(slots[index]!)) to = index
      }
      for (let index = from - 1; index >= 1; index -= 1) {
        if (own.top + offset < middle(slots[index]!)) to = index
      }
      const next = slots[from + 1]
      const previous = slots[from - 1]
      const space = next
        ? next.top - own.top
        : previous
          ? own.top + own.height - previous.top - previous.height
          : own.height
      slots.forEach(({ element }, index) => {
        const shift =
          index === from
            ? offset
            : index > from && index <= to
              ? -space
              : index < from && index >= to
                ? space
                : 0
        element.style.transform = shift ? `translateY(${shift}px)` : ""
      })
    }
    const step = () => {
      frame = window.requestAnimationFrame(step)
      const view = viewport.getBoundingClientRect()
      const rect = list.getBoundingClientRect()
      // Only as far as there are messages to pass.
      if (y < view.top + EDGE_PX && rect.top < view.top + EDGE_PX) {
        viewport.scrollTop -= EDGE_SPEED_PX
      } else if (y > view.bottom - EDGE_PX && rect.bottom > view.bottom) {
        viewport.scrollTop += EDGE_SPEED_PX
      }
      draw()
    }
    const begin = () => {
      dragging = true
      const top = row.getBoundingClientRect().top
      onSort(true)
      // The line of an empty lane came above the row: the view follows it.
      const moved = row.getBoundingClientRect().top - top
      if (moved) viewport.scrollTop += moved
      row.dataset.queueDragged = ""
      document.documentElement.dataset.queueDrag = ""
      window.getSelection()?.removeAllRanges()
      measure()
      frame = window.requestAnimationFrame(step)
    }
    const stop = () => {
      window.cancelAnimationFrame(frame)
      controller.abort()
      dragRef.current = null
      delete document.documentElement.dataset.queueDrag
      delete row.dataset.queueDragged
      if (!dragging) return
      clear()
      const top = row.getBoundingClientRect().top
      onSort(false)
      const moved = row.isConnected ? row.getBoundingClientRect().top - top : 0
      if (moved) viewport.scrollTop += moved
    }
    const controller = new AbortController()
    const { signal } = controller
    const move = (next: PointerEvent) => {
      if (next.pointerId !== pointerId) return
      y = next.clientY
      if (!dragging && Math.abs(y - startY) < DRAG_DISTANCE_PX) return
      if (!dragging) begin()
      next.preventDefault()
      draw()
    }
    const up = (next: PointerEvent) => {
      if (next.pointerId !== pointerId) return
      if (!dragging) {
        stop()
        return
      }
      // The press ends on the message, which would open a notice.
      const swallow = (click: MouseEvent) => {
        click.preventDefault()
        click.stopPropagation()
      }
      window.addEventListener("click", swallow, { capture: true, once: true })
      window.setTimeout(
        () => window.removeEventListener("click", swallow, { capture: true }),
        0
      )
      const place =
        to === from
          ? null
          : queueDropPlace(
              slots.map(({ element }) => slotOf(element)),
              from,
              to
            )
      if (!place) {
        stop()
        return
      }
      window.cancelAnimationFrame(frame)
      onDrop(key, place, stop)
    }
    const cancel = (next: PointerEvent) => {
      if (next.pointerId === pointerId) stop()
    }
    const escape = (next: KeyboardEvent) => {
      if (next.key !== "Escape" || !dragging) return
      next.preventDefault()
      next.stopPropagation()
      stop()
    }
    window.addEventListener("pointermove", move, { signal, passive: false })
    window.addEventListener("pointerup", up, { signal })
    window.addEventListener("pointercancel", cancel, { signal })
    window.addEventListener("keydown", escape, { signal, capture: true })
    dragRef.current = {
      stop,
      // Messages came or went during the drag.
      refresh: () => {
        if (!dragging) return
        if (!row.isConnected) {
          stop()
          return
        }
        to = -1
        measure()
        draw()
      },
    }
  }

  return {
    onPointerDown: (event: React.PointerEvent) => {
      const target = event.target as Element
      const row = target.closest<HTMLElement>("[data-queue-row]")
      if (!row || event.button !== 0 || !event.isPrimary) return
      if (row.hasAttribute("data-queue-fixed")) return
      if (!takesRow(target, event.pointerType)) return
      start(event.nativeEvent, row)
    },
    refresh: () => dragRef.current?.refresh(),
  }
}
