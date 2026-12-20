import { describe, expect, it, vi } from "vite-plus/test"
import {
  DESK_IDLE_MS,
  recentInputAge,
  startDeskPresence,
} from "./desk-presence"

describe("desktop input", () => {
  it("never counts a page that opened without input", () => {
    expect(recentInputAge(0, 1000)).toBeUndefined()
  })
  it("keeps counting from input, not from the last heartbeat", () => {
    expect(DESK_IDLE_MS).toBe(600_000)
    expect(recentInputAge(1000, 31_000)).toBe(30_000)
    expect(recentInputAge(1000, 600_999)).toBe(599_999)
    expect(recentInputAge(1000, 601_000)).toBeUndefined()
  })
  it("does not register a reporter on touch-only devices", () => {
    const stop = startDeskPresence({ desktop: false })
    expect(stop()).toBeUndefined()
  })
  it("flushes the latest input on blur and close without sending inactive", () => {
    vi.useFakeTimers()
    const handlers = new Map<string, EventListener>()
    const win = {
      location: { origin: "https://smith.example" },
      addEventListener: (name: string, fn: EventListener) =>
        handlers.set(name, fn),
      removeEventListener: (name: string) => handlers.delete(name),
    }
    const reports: Array<{ active: boolean; inputAgeMs: number }> = []
    vi.stubGlobal("window", win)
    vi.stubGlobal("document", { ...win, hasFocus: () => false })
    vi.stubGlobal("fetch", async (_url: URL, init: { body: string }) => {
      reports.push(JSON.parse(init.body))
    })
    const send = (type: string) =>
      handlers.get(type)!({ type, isTrusted: true } as Event)
    try {
      const stop = startDeskPresence({ desktop: true })
      send("pageshow")
      send("pointermove")
      expect(reports).toHaveLength(0)
      send("keydown")
      vi.advanceTimersByTime(5000)
      send("keydown")
      vi.advanceTimersByTime(1000)
      send("blur")
      send("visibilitychange")
      vi.advanceTimersByTime(24_000)
      send("pagehide")
      expect(reports.map((r) => r.inputAgeMs)).toEqual([
        0, 1000, 1000, 25_000, 25_000,
      ])
      expect(reports.every((r) => r.active)).toBe(true)
      vi.advanceTimersByTime(DESK_IDLE_MS)
      send("pageshow")
      stop()
      expect(reports).toHaveLength(5)
    } finally {
      vi.useRealTimers()
      vi.unstubAllGlobals()
    }
  })
})
