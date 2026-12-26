import type { SessionId } from "@earendil-works/pi-roam/v1"
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness"
import {
  componentOf,
  plugin,
  useAction,
  useHeld,
} from "@earendil-works/pi-roam/v1/web"
import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { GripVerticalIcon } from "../ui/icons.ts"
import { Queue } from "./contract.ts"
import { placed, type Waiting } from "./order.ts"
import "./queue.css"

type Shown = {
  readonly session: SessionId
  readonly conversation: ConversationKey
  readonly item: number
  /** All that wait, as they are drawn: "12:steer 14:followUp". */
  readonly order: string
  /** Says above the message box why it did not work. */
  readonly failed: (error: string) => void
}
// lib/queue-patch.mjs draws it in each waiting message of the reader's own,
// beside a "move" button.
const Token = plugin("alivault.smith").component<Shown>("queue-move")
const grip = '[data-transcript-action="move"]'
const rowOf = (item: number) => `[data-row-key="q:${item}"]`
const read = (order: string): Waiting[] =>
  order.split(" ").map((each) => {
    const [id, mode] = each.split(":")
    return { id: Number(id), mode: mode as Waiting["mode"] }
  })

function Move({ session, conversation, item, order, failed }: Shown) {
  const hold = useHeld(Queue, { session, conversation }, [])
  const held = hold.kind === "ready" ? hold.held : undefined
  const { run } = useAction(held)
  const move = held?.can.send?.move
  const anchor = useRef<HTMLSpanElement>(null)
  const [said, say] = useState("")
  const now = useRef({ order, move, run, failed })
  // Ends a drag, and what holds the rows where they were dropped.
  const clear = useRef<() => void>(undefined)
  useLayoutEffect(() => {
    now.current = { order, move, run, failed }
  })
  // The agent's own order has arrived, or a message has left. The rows stand
  // in their new places in this same frame.
  // oxlint-disable-next-line react/exhaustive-deps
  useLayoutEffect(() => () => clear.current?.(), [order])

  useEffect(() => {
    const row = anchor.current?.closest<HTMLElement>(rowOf(item))
    const list = row?.parentElement
    if (!row || !list) return
    async function put(to: number) {
      const { order, move, run, failed } = now.current
      const rows = read(order)
      const from = rows.findIndex(({ id }) => id === item)
      const args = placed(rows, from, to)
      if (!args || !move) return false
      const result = await run((ctx) => move(args, ctx))
      if (result.kind === "failed") failed(result.error)
      const moved = result.kind === "done" && result.value === "moved"
      if (moved)
        say(
          `${args.mode === "steer" ? "Steer" : "Follow-up"}, ${to + 1} of ${rows.length}`
        )
      return moved
    }
    function keys(event: KeyboardEvent) {
      if (!(event.target as Element).closest(grip)) return
      const step = { ArrowUp: -1, ArrowDown: 1 }[event.key]
      if (!step || event.metaKey || event.ctrlKey || event.shiftKey) return
      event.preventDefault()
      event.stopPropagation()
      const rows = read(now.current.order)
      const button = event.target as HTMLElement
      void put(rows.findIndex(({ id }) => id === item) + step).then(() =>
        // The row moved in the page, which can take the focus from it.
        requestAnimationFrame(() => button.isConnected && button.focus())
      )
    }
    function press(event: PointerEvent) {
      const target = event.target as Element
      const byGrip = !!target.closest(grip)
      if (event.button !== 0 || !event.isPrimary || clear.current) return
      // A finger on the message scrolls. The mouse can take all of it.
      if (
        !byGrip &&
        (event.pointerType !== "mouse" ||
          target.closest("button, a, [role=button]") ||
          !target.closest("[data-transcript-user] > :first-child"))
      )
        return
      if (now.current.move) start(event)
    }
    function start(event: PointerEvent) {
      const scroller = list!.closest<HTMLElement>("[data-transcript-scroller]")
      const all = read(now.current.order).flatMap(({ id }) => {
        const each = list!.querySelector<HTMLElement>(rowOf(id))
        return each ? [each] : []
      })
      const from = all.indexOf(row!)
      if (from < 0 || all.length !== read(now.current.order).length) return
      const boxes = all.map((each) => each.getBoundingClientRect())
      const own = boxes[from]!
      const scrolled = () => scroller?.scrollTop ?? 0
      const top = scrolled()
      let y = event.clientY
      let to = from
      let dragging = false
      let dropped = false
      let frame = 0
      let timer: ReturnType<typeof setTimeout> | undefined
      const { pointerId } = event
      function draw() {
        const by = y - event.clientY + scrolled() - top
        // Never past the other messages that wait.
        const offset = Math.min(
          boxes.at(-1)!.bottom - own.bottom,
          Math.max(boxes[0]!.top - own.top, by)
        )
        row!.style.transform = `translateY(${offset}px)`
        const middle = (box: DOMRect) => box.top + box.height / 2
        // It changes place with one when its edge passes that one's middle.
        to = from
        for (let i = from + 1; i < all.length; i++)
          if (own.bottom + offset > middle(boxes[i]!)) to = i
        for (let i = from - 1; i >= 0; i--)
          if (own.top + offset < middle(boxes[i]!)) to = i
        all.forEach((each, i) => {
          if (i === from) return
          const shift =
            i > from && i <= to
              ? -own.height
              : i < from && i >= to
                ? own.height
                : 0
          each.style.transform = shift ? `translateY(${shift}px)` : ""
        })
      }
      function edge() {
        frame = requestAnimationFrame(edge)
        const view = scroller?.getBoundingClientRect()
        if (!view) return
        const near = 48
        const speed = y < view.top + near ? -8 : y > view.bottom - near ? 8 : 0
        // Only as far as there are messages to pass.
        if (speed < 0 && all[0]!.getBoundingClientRect().top > view.top) return
        if (speed) {
          scroller!.scrollTop += speed
          draw()
        }
      }
      function begin() {
        dragging = true
        list!.dataset.smithSorting = ""
        row!.dataset.smithDragged = ""
        getSelection()?.removeAllRanges()
        frame = requestAnimationFrame(edge)
      }
      function moved(next: PointerEvent) {
        if (next.pointerId !== pointerId || dropped) return
        y = next.clientY
        if (!dragging && Math.abs(y - event.clientY) < 4) return
        if (!dragging) begin()
        next.preventDefault()
        draw()
      }
      function up(next: PointerEvent) {
        if (next.pointerId !== pointerId || dropped) return
        if (!dragging || to === from) return end()
        // It rests in its new place until the agent's order says the same.
        dropped = true
        cancelAnimationFrame(frame)
        delete row!.dataset.smithDragged
        const past = boxes[to]!
        row!.style.transform = `translateY(${to > from ? past.bottom - own.bottom : past.top - own.top}px)`
        void put(to).then((moved) => {
          if (clear.current !== end) return
          if (moved) timer = setTimeout(end, 3000)
          else end()
        })
      }
      function cancel(next: PointerEvent) {
        if (next.pointerId === pointerId && !dropped) end()
      }
      function escape(next: KeyboardEvent) {
        if (next.key !== "Escape" || !dragging || dropped) return
        next.preventDefault()
        next.stopPropagation()
        end()
      }
      function end() {
        if (clear.current === end) clear.current = undefined
        cancelAnimationFrame(frame)
        clearTimeout(timer)
        stop.abort()
        delete list!.dataset.smithSorting
        delete row!.dataset.smithDragged
        for (const each of all) each.style.transform = ""
      }
      const stop = new AbortController()
      const { signal } = stop
      window.addEventListener("pointermove", moved, { signal, passive: false })
      window.addEventListener("pointerup", up, { signal })
      window.addEventListener("pointercancel", cancel, { signal })
      window.addEventListener("keydown", escape, { signal, capture: true })
      clear.current = end
      // The mouse would select text, and the button take the focus.
      event.preventDefault()
    }
    const focus = (event: MouseEvent) => {
      if ((event.target as Element).closest(grip)) event.preventDefault()
    }
    row.addEventListener("pointerdown", press)
    row.addEventListener("mousedown", focus)
    row.addEventListener("keydown", keys)
    return () => {
      row.removeEventListener("pointerdown", press)
      row.removeEventListener("mousedown", focus)
      row.removeEventListener("keydown", keys)
      clear.current?.()
    }
  }, [item])
  return (
    <span
      ref={anchor}
      className="sr-only"
      data-smith-ui=""
      data-smith-queue-move={move ? "ready" : ""}
      role="status"
    >
      {said}
    </span>
  )
}
const Grip = plugin("alivault.smith").component<object>("queue-grip")
export const queueComponents = [
  componentOf(Token, Move),
  componentOf(Grip, () => <GripVerticalIcon />),
]
