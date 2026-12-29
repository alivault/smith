/**
 * Drag an agent of the sidebar into Pinned to pin it at that place, inside
 * Pinned to move it, or from Pinned to Recent to unpin it. While a drag runs,
 * Pinned is open and shows also without rows. `pinDrop` has the rules.
 */
import * as React from "react"
import { createPortal } from "react-dom"
import { DndContext, useDraggable } from "@dnd-kit/core"

import { pinDrop, samePlace, type AgentRow } from "@/features/smith/agent-rows"
import { useDragSensors } from "@/features/smith/drag-sensors"
import type { SidebarAgentSource } from "@/features/smith/sidebar"
import { pinOrderStore } from "@/features/smith/sidebar-view-state"

/** `gap` is the row of Pinned above which the agent goes. */
type PinDrop = { type: "pin"; gap: number } | { type: "unpin" }
type Point = { x: number; y: number }

type PinDragState = {
  /** The agent that the user drags. */
  row: AgentRow | null
  drop: PinDrop | null
}

const PinDragContext = React.createContext<PinDragState>({
  row: null,
  drop: null,
})

const NO_LISTENERS = {}

/** How far above Pinned a drop still counts: at the top, a drag overshoots. */
const ABOVE_PX = 24

function pointOf(event: Event): Point {
  const at = "touches" in event ? (event as TouchEvent).touches[0] : event
  const { clientX = 0, clientY = 0 } = (at ?? {}) as Partial<PointerEvent>
  return { x: clientX, y: clientY }
}

/** Where the pointer is: between which rows of Pinned, or in Recent. */
function placeAt({ x, y }: Point) {
  const section = (name: string) =>
    document.querySelector<HTMLElement>(`[data-sidebar-section=${name}]`)
  const pinned = section("pinned")
  const recent = section("recent")
  const box = (pinned ?? recent)?.getBoundingClientRect()
  if (!box || x < box.left || x > box.right) return null
  if (pinned && y >= box.top - ABOVE_PX && y <= box.bottom) {
    const rows = [...pinned.querySelectorAll("[data-pin-row]")]
    return rows.filter((row) => {
      const { top, bottom } = row.getBoundingClientRect()
      return y > (top + bottom) / 2
    }).length
  }
  return recent && y > box.bottom ? ("recent" as const) : null
}

export function PinDragArea({
  children,
  onPin,
  pinned,
  sources,
}: {
  children: React.ReactNode
  /** An agent goes into Pinned: the user wants to see it there. */
  onPin: () => void
  pinned: Array<AgentRow>
  sources: Array<SidebarAgentSource>
}) {
  const sensors = useDragSensors()
  const [row, setRow] = React.useState<AgentRow | null>(null)
  const [drop, setDrop] = React.useState<PinDrop | null>(null)
  const pointRef = React.useRef<Point>({ x: 0, y: 0 })
  const ghostRef = React.useRef<HTMLDivElement>(null)
  // Below the arrow of the mouse, and above a finger.
  const ghostYRef = React.useRef(6)
  const isPinned = pinned.some((item) => samePlace(item, row))

  const track = React.useEffectEvent((point?: Point) => {
    if (point) pointRef.current = point
    const { x, y } = pointRef.current
    if (ghostRef.current)
      ghostRef.current.style.transform = `translate(${x + 10}px, ${y + ghostYRef.current}px)`
    const place = row && placeAt(pointRef.current)
    const next: PinDrop | null =
      place === null
        ? null
        : place === "recent"
          ? isPinned
            ? { type: "unpin" }
            : null
          : {
              type: "pin",
              gap: place,
            }
    setDrop((current) =>
      JSON.stringify(current) === JSON.stringify(next) ? current : next
    )
  })

  React.useLayoutEffect(() => {
    if (!row) return
    track()
    const listeners = new AbortController()
    const options = {
      capture: true,
      passive: true,
      signal: listeners.signal,
    }
    const onMove = (event: Event) => track(pointOf(event))
    window.addEventListener("pointermove", onMove, options)
    window.addEventListener("touchmove", onMove, options)
    // The list scrolls below a pointer that rests at its edge.
    window.addEventListener("scroll", () => track(), options)
    // Escape cancels the drag (dnd-kit), and does not also stop the agent.
    window.addEventListener(
      "keydown",
      (event) => {
        if (event.key === "Escape") event.preventDefault()
      },
      { capture: true, signal: listeners.signal }
    )
    return () => listeners.abort()
  }, [row])

  const end = () => {
    setRow(null)
    setDrop(null)
  }
  const finish = () => {
    end()
    if (!row || !drop) return
    const source = sources.find((item) => item.machineId === row.machineId)
    const entry = source?.store.state.entriesByKey.get(row.key)
    if (!source || !entry) return
    if (drop.type === "unpin") source.agentActions.onTogglePinnedAgent?.(entry)
    else {
      onPin()
      const places = pinOrderStore()
      const { order, before } = pinDrop(pinned, places.state, row, drop.gap)
      source.agentActions.onPinAgentBefore?.(entry, before)
      places.change(() => order)
    }
  }
  const title =
    row &&
    sources
      .find((source) => source.machineId === row.machineId)
      ?.store.state.entriesByKey.get(row.key)?.title

  return (
    <DndContext
      sensors={sensors}
      // Pinned appears above the row that the user drags: do not scroll the
      // list to keep that row in its place.
      autoScroll={{ layoutShiftCompensation: false }}
      onDragStart={({ active, activatorEvent }) => {
        pointRef.current = pointOf(activatorEvent)
        ghostYRef.current = "touches" in activatorEvent ? -52 : 6
        setRow(active.data.current as AgentRow)
      }}
      onDragCancel={end}
      onDragEnd={finish}
    >
      <PinDragContext value={{ row, drop }}>{children}</PinDragContext>
      {row
        ? createPortal(
            <div
              ref={ghostRef}
              data-pin-drag-ghost=""
              className="pointer-events-none fixed top-0 left-0 z-1000 max-w-64 truncate rounded-md border bg-popover px-3 py-1.5 text-sm font-medium text-popover-foreground shadow-lg"
            >
              {title || "Agent"}
            </div>,
            document.body
          )
        : null}
    </DndContext>
  )
}

/**
 * What a row of the sidebar puts on its element, so that it can be dragged.
 * The element is inside the context menu of the row: the trigger of the menu
 * keeps the touches for itself.
 */
export function usePinDragRow(row: AgentRow, enabled: boolean) {
  const { listeners, setNodeRef, isDragging } = useDraggable({
    id: `${row.machineId}\n${row.key}`,
    data: row,
    disabled: !enabled,
  })
  return {
    ref: setNodeRef,
    className: isDragging ? "opacity-40" : undefined,
    ...(listeners ?? NO_LISTENERS),
  }
}

/** For Pinned: whether a drag runs, and the place of the line (-1: none). */
export function usePinDrop(rows: Array<AgentRow>) {
  const { row, drop } = React.useContext(PinDragContext)
  const from = rows.findIndex((item) => samePlace(item, row))
  const line = drop?.type === "pin" ? drop.gap : -1
  return {
    dragging: row !== null,
    over: drop?.type === "pin",
    // No line where the agent is already.
    line: from >= 0 && (line === from || line === from + 1) ? -1 : line,
  }
}

/** The line where the agent goes. It takes no space. */
export function PinDropLine() {
  return (
    <li
      aria-hidden="true"
      data-pin-drop-line=""
      className="pointer-events-none relative h-0"
    >
      <span className="absolute inset-x-1 -top-px h-0.5 rounded-full bg-primary" />
    </li>
  )
}
