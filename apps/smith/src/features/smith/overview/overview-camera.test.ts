import { describe, expect, test } from "vite-plus/test"

import {
  boxAround,
  fitBox,
  curvePoint,
  curveStart,
  fitCamera,
  MAX_ZOOM,
  zoomAt,
  type Curve,
} from "@/features/smith/overview/overview-camera"

const INSETS = { top: 20, right: 20, bottom: 80, left: 20 }
const VIEW = { width: 1040, height: 700 }

describe("the camera", () => {
  test("zooming keeps the point under the pointer", () => {
    const camera = { x: 30, y: -40, zoom: 0.8 }
    const at = { x: 400, y: 300 }
    const world = (view: typeof camera) => ({
      x: (at.x - view.x) / view.zoom,
      y: (at.y - view.y) / view.zoom,
    })
    const next = zoomAt(camera, at, 1.2)
    expect(world(next).x).toBeCloseTo(world(camera).x)
    expect(world(next).y).toBeCloseTo(world(camera).y)
    expect(zoomAt(camera, at, 99).zoom).toBe(MAX_ZOOM)
  })

  test("a small map is in the middle at full size, a large one fits", () => {
    expect(fitCamera({ width: 500, height: 300 }, VIEW, INSETS)).toEqual({
      x: 270,
      y: 170,
      zoom: 1,
    })
    expect(fitCamera({ width: 2000, height: 600 }, VIEW, INSETS).zoom).toBe(0.5)
  })

  test("a map that does not fit at a readable size starts at its top left", () => {
    expect(fitCamera({ width: 4000, height: 4000 }, VIEW, INSETS, 0.5)).toEqual(
      { x: 20, y: 20, zoom: 0.5 }
    )
  })
})

test("a part of a line ends on the line", () => {
  const curve: Curve = [
    { x: 0, y: 0 },
    { x: 50, y: 0 },
    { x: 50, y: 100 },
    { x: 100, y: 100 },
  ]
  expect(curveStart(curve, 0.3)[3]).toEqual(curvePoint(curve, 0.3))
  expect(curvePoint(curve, 1)).toEqual({ x: 100, y: 100 })
})

test("a group fits in the middle of the view, wherever it is on the map", () => {
  const box = boxAround([
    { x: 1000, y: 500, width: 200, height: 80 },
    { x: 1400, y: 300, width: 200, height: 40 },
  ])
  expect(box).toEqual({ x: 1000, y: 300, width: 600, height: 280 })

  const view = { width: 400, height: 400 }
  const camera = fitBox(box, view, { top: 20, right: 50, bottom: 20, left: 50 })
  expect(camera.zoom).toBe(0.5)
  expect((box.x + box.width / 2) * camera.zoom + camera.x).toBe(200)
  expect((box.y + box.height / 2) * camera.zoom + camera.y).toBe(200)
})
