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
const MAX_GROUP_ZOOM = 1.3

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
  minZoom = MIN_ZOOM,
  maxZoom = 1
): Camera {
  const width = Math.max(1, view.width - insets.left - insets.right)
  const height = Math.max(1, view.height - insets.top - insets.bottom)
  const fit = Math.min(
    width / Math.max(1, bounds.width),
    height / Math.max(1, bounds.height),
    maxZoom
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

export type Box = Point & OverviewBounds

export function boxAround(boxes: ReadonlyArray<Box>): Box {
  const x = Math.min(...boxes.map((box) => box.x))
  const y = Math.min(...boxes.map((box) => box.y))
  return {
    x,
    y,
    width: Math.max(...boxes.map((box) => box.x + box.width)) - x,
    height: Math.max(...boxes.map((box) => box.y + box.height)) - y,
  }
}

export function fitBox(box: Box, view: OverviewBounds, insets: Insets): Camera {
  const camera = fitCamera(box, view, insets, MIN_ZOOM, MAX_GROUP_ZOOM)
  return {
    zoom: camera.zoom,
    x: camera.x - box.x * camera.zoom,
    y: camera.y - box.y * camera.zoom,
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
