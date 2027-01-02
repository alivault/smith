import type { OverviewBounds } from "@/features/smith/overview/overview-layout"

export type Camera = { x: number; y: number; zoom: number }
export type Point = { x: number; y: number }
export type Insets = {
  top: number
  right: number
  bottom: number
  left: number
}

export const MIN_ZOOM = 0.12
export const MAX_ZOOM = 1.6

export function zoomAt(camera: Camera, at: Point, zoom: number): Camera {
  const next = Math.min(Math.max(zoom, MIN_ZOOM), MAX_ZOOM)
  const scale = next / camera.zoom
  return {
    x: at.x - (at.x - camera.x) * scale,
    y: at.y - (at.y - camera.y) * scale,
    zoom: next,
  }
}

export function fitCamera(
  bounds: OverviewBounds,
  view: OverviewBounds,
  insets: Insets,
  minZoom = MIN_ZOOM
): Camera {
  const width = Math.max(1, view.width - insets.left - insets.right)
  const height = Math.max(1, view.height - insets.top - insets.bottom)
  const fit = Math.min(
    width / Math.max(1, bounds.width),
    height / Math.max(1, bounds.height),
    1
  )
  const zoom = Math.max(fit, minZoom)
  const centered = (room: number, size: number) =>
    Math.max(0, (room - size * zoom) / 2)
  return {
    x: insets.left + centered(width, bounds.width),
    y: insets.top + centered(height, bounds.height),
    zoom,
  }
}

export function easeInOut(progress: number) {
  return progress < 0.5 ? 4 * progress ** 3 : 1 - (-2 * progress + 2) ** 3 / 2
}

export function easeOut(progress: number) {
  return 1 - (1 - progress) ** 3
}

export type Curve = readonly [Point, Point, Point, Point]

const mix = (from: Point, to: Point, at: number): Point => ({
  x: from.x + (to.x - from.x) * at,
  y: from.y + (to.y - from.y) * at,
})

export function curvePoint([a, b, c, d]: Curve, at: number): Point {
  const ab = mix(a, b, at)
  const bc = mix(b, c, at)
  const cd = mix(c, d, at)
  return mix(mix(ab, bc, at), mix(bc, cd, at), at)
}

export function curveStart([a, b, c, d]: Curve, at: number): Curve {
  const ab = mix(a, b, at)
  const bc = mix(b, c, at)
  const cd = mix(c, d, at)
  const abc = mix(ab, bc, at)
  const bcd = mix(bc, cd, at)
  return [a, ab, abc, mix(abc, bcd, at)]
}
