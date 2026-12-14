import { describe, expect, test } from "vite-plus/test"

import { swipeAfterMove } from "@/features/smith/sidebar-swipe"

describe("swipeAfterMove", () => {
  test("a long sideways move is a swipe", () => {
    expect(swipeAfterMove(70, 5)).toBe("right")
    expect(swipeAfterMove(-70, -10)).toBe("left")
  })

  test("a short move is not decided yet", () => {
    expect(swipeAfterMove(8, 3)).toBeUndefined()
    expect(swipeAfterMove(40, 10)).toBeUndefined()
  })

  test("a scroll is not a swipe", () => {
    expect(swipeAfterMove(4, 20)).toBeNull()
    expect(swipeAfterMove(70, 60)).toBeNull()
    expect(swipeAfterMove(-30, 40)).toBeNull()
  })
})
