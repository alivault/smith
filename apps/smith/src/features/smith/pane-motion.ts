import * as React from "react"

import type {
  Rect,
  SidebarLayout,
  Size,
} from "@/features/smith/right-sidebar-layout"

const TIMING = {
  duration: 300,
  easing: "cubic-bezier(0.32, 0.72, 0, 1)",
  composite: "add",
} satisfies KeyframeAnimationOptions

export interface ScenePart {
  split: Rect
  onScreen: boolean
}

export interface Scene {
  parts: ReadonlyMap<string, ScenePart>
  alone: string | undefined
  area: Size
}

export interface PartMotion {
  key: string
  type: "move" | "leave"
  by: Rect
}

function wayOut(part: Rect, base: Rect, area: Size): Rect {
  const along = (start: number, length: number, from: number, to: number) =>
    start >= to - 0.5 ? 1 : start + length <= from + 0.5 ? -1 : 0
  const x = along(part.x, part.width, base.x, base.x + base.width)
  const y = along(part.y, part.height, base.y, base.y + base.height)
  return {
    x: x > 0 ? area.width - base.x - base.width : x < 0 ? -base.x : 0,
    y: y > 0 ? area.height - base.y - base.height : y < 0 ? -base.y : 0,
    width: 0,
    height: 0,
  }
}

const EDGES = ["x", "y", "width", "height"] as const

export function motionsBetween(from: Scene, to: Scene): Array<PartMotion> {
  const placeIn = (scene: Scene, key: string, part: ScenePart) =>
    scene.alone === key ? { x: 0, y: 0, ...scene.area } : part.split
  const opened = to.alone ? undefined : from.alone
  const base = to.parts.get(to.alone ?? opened ?? "")?.split
  return [...to.parts].flatMap(([key, part]): Array<PartMotion> => {
    const before = from.parts.get(key)
    let by: Rect | undefined
    if (part.onScreen && before?.onScreen) {
      const old = placeIn(from, key, before)
      const next = placeIn(to, key, part)
      by = {
        x: old.x - next.x,
        y: old.y - next.y,
        width: old.width - next.width,
        height: old.height - next.height,
      }
    } else if (base && (part.onScreen ? opened : before?.onScreen)) {
      by = wayOut(part.split, base, to.area)
    }
    return by && EDGES.some((edge) => Math.abs(by[edge]) >= 1)
      ? [{ key, type: part.onScreen ? "move" : "leave", by }]
      : []
  })
}

const leaving = new WeakMap<Element, { animation: Animation; by: Rect }>()

function edges({ x, y, width, height }: Rect): Keyframe {
  return {
    left: `${x}px`,
    right: `${-x - width}px`,
    top: `${y}px`,
    bottom: `${-y - height}px`,
  }
}

const HOME = edges({ x: 0, y: 0, width: 0, height: 0 })

function play(area: HTMLElement, { key, type, by }: PartMotion) {
  for (const element of area.querySelectorAll<HTMLElement>(
    `[data-pane-strip="${key}"], [data-pane-body="${key}"], [data-pane-divider="${key}"]`
  )) {
    if (type === "leave") {
      const visible = { visibility: "visible" }
      const animation = element.animate(
        [
          { ...HOME, ...visible },
          { ...edges(by), ...visible },
        ],
        TIMING
      )
      leaving.set(element, { animation, by })
      continue
    }
    let start = by
    const out = leaving.get(element)
    const progress = out?.animation.effect?.getComputedTiming().progress
    if (out && typeof progress === "number") {
      start = { ...by, x: out.by.x * progress, y: out.by.y * progress }
      out.animation.cancel()
    }
    element.animate([edges(start), HOME], TIMING)
  }
}

export function usePaneMotion(
  areaRef: React.RefObject<HTMLElement | null>,
  now: {
    agentId: string | undefined
    layout: SidebarLayout
    resizing: boolean
    scene: Scene
  }
) {
  const last = React.useRef<typeof now>(undefined)
  const change = React.useRef<"moves" | "jumps">(undefined)
  React.useLayoutEffect(() => {
    const before = last.current
    last.current = now
    if (change.current) return
    if (before?.agentId === now.agentId && before?.layout === now.layout) return
    change.current =
      before && before.agentId === now.agentId && !before.resizing
        ? "moves"
        : "jumps"
    queueMicrotask(() => {
      const moves = change.current === "moves"
      change.current = undefined
      const area = areaRef.current
      if (!moves || !before || !last.current || !area) return
      if (last.current.agentId !== before.agentId) return
      if (matchMedia("(prefers-reduced-motion: reduce)").matches) return
      for (const motion of motionsBetween(before.scene, last.current.scene))
        play(area, motion)
    })
  })
}
