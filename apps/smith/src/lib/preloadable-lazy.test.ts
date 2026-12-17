import { describe, expect, test } from "vite-plus/test"

import { preloadableLazy } from "@/lib/preloadable-lazy"

describe("preloadableLazy", () => {
  test("loads the code one time", async () => {
    let loads = 0
    const Component = () => null
    const lazy = preloadableLazy(async () => {
      loads += 1
      return Component
    })
    const [first, second] = await Promise.all([lazy.preload(), lazy.preload()])
    expect(first).toBe(Component)
    expect(second).toBe(Component)
    expect(loads).toBe(1)
  })

  test("tries again after a failed load", async () => {
    let loads = 0
    const Component = () => null
    const lazy = preloadableLazy(async () => {
      loads += 1
      if (loads === 1) throw new Error("offline")
      return Component
    })
    await expect(lazy.preload()).rejects.toThrow("offline")
    await expect(lazy.preload()).resolves.toBe(Component)
    expect(loads).toBe(2)
  })
})
