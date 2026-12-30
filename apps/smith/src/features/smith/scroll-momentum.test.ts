import { describe, expect, it } from "vite-plus/test"

import { createFlingFilter } from "@/features/smith/scroll-momentum"

/** Runs events of `[delta, at]`; the index of the first new gesture, or -1. */
function firstNew(events: Array<[delta: number, at: number]>) {
  const isFling = createFlingFilter()
  return events.findIndex(([delta, at]) => !isFling(delta, at))
}

/** The momentum of a trackpad: `count` events at 120 Hz that get slower. */
function fling(count: number, start = 60): Array<[number, number]> {
  return Array.from({ length: count }, (_, index) => [
    -Math.round(start * 0.97 ** index),
    Math.round(index * 8.33),
  ])
}

/** What a busy page gets: each `size` events as one, with the last time. */
function merged(events: Array<[number, number]>, size: number) {
  const result: Array<[number, number]> = []
  for (let index = 0; index < events.length; index += size) {
    const group = events.slice(index, index + size)
    result.push([
      group.reduce((sum, [delta]) => sum + delta, 0),
      group.at(-1)![1],
    ])
  }
  return result
}

describe("createFlingFilter", () => {
  it("knows a fling to its end, also its slow last events", () => {
    expect(firstNew(fling(260))).toBe(-1)
  })

  it("knows a fling whose events a busy page gets as one", () => {
    const events = fling(260)
    expect(firstNew(merged(events, 5))).toBe(-1)
    expect(
      firstNew([
        ...events.slice(0, 20),
        ...merged(events.slice(20, 60), 13),
        ...events.slice(60),
      ])
    ).toBe(-1)
  })

  it("sees a new gesture in the other direction at once", () => {
    const events = fling(40)
    expect(firstNew([...events, [3, 340]])).toBe(40)
  })

  it("sees a new gesture in the same direction after a few events", () => {
    const events = fling(80)
    const at = events.at(-1)![1]
    const swipe = [2, 6, 12, 20, 30, 40].map(
      (delta, index): [number, number] => [-delta, at + 40 + index * 8]
    )
    const found = firstNew([...events, ...swipe])
    expect(found).toBeGreaterThan(80)
    expect(found).toBeLessThan(86)
  })
})
