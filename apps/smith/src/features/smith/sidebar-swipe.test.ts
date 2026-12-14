import { describe, expect, test } from "vite-plus/test"

import {
  sidebarDragPosition,
  sidebarSettlesOpen,
  swipeAfterMove,
} from "@/features/smith/sidebar-swipe"

describe("swipeAfterMove", () => {
  test("a sideways move is a swipe", () => {
    expect(swipeAfterMove(14, 2)).toBe("right")
    expect(swipeAfterMove(-70, -10)).toBe("left")
  })

  test("a short move is not decided yet", () => {
    expect(swipeAfterMove(8, 3)).toBeUndefined()
    expect(swipeAfterMove(0, 11)).toBeUndefined()
  })

  test("a scroll is not a swipe", () => {
    expect(swipeAfterMove(4, 20)).toBeNull()
    expect(swipeAfterMove(70, 60)).toBeNull()
    expect(swipeAfterMove(-14, 10)).toBeNull()
  })
})

describe("sidebarSettlesOpen", () => {
  test("a slow release goes to the nearer end", () => {
    expect(sidebarSettlesOpen(0.6, 0)).toBe(true)
    expect(sidebarSettlesOpen(0.4, 0.1)).toBe(false)
  })

  test("a flick decides", () => {
    expect(sidebarSettlesOpen(0.1, 0.8)).toBe(true)
    expect(sidebarSettlesOpen(0.9, -0.8)).toBe(false)
  })
})

describe("sidebarDragPosition", () => {
  test("opening follows the finger from closed to open", () => {
    expect(sidebarDragPosition(true, -20, 300)).toEqual({
      offset: 0,
      progress: 0,
    })
    expect(sidebarDragPosition(true, 150, 300)).toEqual({
      offset: 150,
      progress: 0.5,
    })
    expect(sidebarDragPosition(true, 400, 300)).toEqual({
      offset: 300,
      progress: 1,
    })
  })

  test("closing follows the finger from open to closed", () => {
    expect(sidebarDragPosition(false, 30, 300)).toEqual({
      offset: 0,
      progress: 1,
    })
    expect(sidebarDragPosition(false, -75, 300)).toEqual({
      offset: -75,
      progress: 0.75,
    })
    expect(sidebarDragPosition(false, -500, 300)).toEqual({
      offset: -300,
      progress: 0,
    })
  })
})
