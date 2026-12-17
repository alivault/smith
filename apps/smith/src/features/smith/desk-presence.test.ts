import { describe, expect, it } from "vite-plus/test"

import {
  DESK_IDLE_MS,
  deskIdleDeadline,
  isDeskActive,
  type DeskState,
} from "@/features/smith/desk-presence"

const now = 10_000_000
const desk: DeskState = {
  desktop: true,
  visible: true,
  focused: true,
  lastInputAt: now - 1_000,
  now,
  idleMs: DESK_IDLE_MS,
}

describe("isDeskActive", () => {
  it("is active when visible, focused, and with recent input", () => {
    expect(isDeskActive(desk)).toBe(true)
    expect(deskIdleDeadline(desk)).toBe(now - 1_000 + DESK_IDLE_MS)
  })

  it("needs visibility, focus, and input", () => {
    expect(isDeskActive({ ...desk, visible: false })).toBe(false)
    expect(isDeskActive({ ...desk, focused: false })).toBe(false)
    expect(isDeskActive({ ...desk, lastInputAt: 0 })).toBe(false)
    expect(deskIdleDeadline({ ...desk, focused: false })).toBeUndefined()
  })

  it("ends after the idle time without input", () => {
    expect(DESK_IDLE_MS).toBe(3 * 60_000)
    expect(isDeskActive({ ...desk, lastInputAt: now - DESK_IDLE_MS + 1 })).toBe(
      true
    )
    expect(isDeskActive({ ...desk, lastInputAt: now - DESK_IDLE_MS })).toBe(
      false
    )
  })

  it("is never active on a touch-only device or in the compact layout", () => {
    expect(isDeskActive({ ...desk, desktop: false })).toBe(false)
  })
})
