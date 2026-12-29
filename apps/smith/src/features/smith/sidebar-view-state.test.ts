import { afterEach, beforeEach, describe, expect, test } from "vite-plus/test"

import { createCollapsedSectionStore } from "@/features/smith/sidebar-view-state"

const KEY = "smith-collapsed-directories"

/** A small window with local storage and events, for the stores. */
function installFakeWindow() {
  const items = new Map<string, string>()
  const target = new EventTarget()
  const fake = {
    localStorage: {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => void items.set(key, value),
      removeItem: (key: string) => void items.delete(key),
    },
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
    dispatchEvent: target.dispatchEvent.bind(target),
  }
  Object.assign(globalThis, { window: fake })
  return { items, target }
}

let fake: ReturnType<typeof installFakeWindow>

beforeEach(() => {
  fake = installFakeWindow()
})

afterEach(() => {
  Reflect.deleteProperty(globalThis, "window")
})

describe("closed sections", () => {
  test("a closed section is stored, and the other entries stay", () => {
    fake.items.set(KEY, '{"/project":true}')
    const store = createCollapsedSectionStore()
    store.setCollapsed("pinned", true)
    expect(JSON.parse(fake.items.get(KEY)!)).toEqual({
      "/project": true,
      pinned: true,
    })
    store.setCollapsed("pinned", false)
    expect(JSON.parse(fake.items.get(KEY)!)).toEqual({ "/project": true })
  })

  test("a change from another device shows, but only of the hub", () => {
    const store = createCollapsedSectionStore()
    fake.items.set(KEY, '{"pinned":true}')
    const change = (machineId: string) =>
      window.dispatchEvent(
        new CustomEvent("smith:sidebar-state", {
          detail: { machineId, changed: ["collapsedProjects"] },
        })
      )
    change("m1")
    expect(store.state).toEqual({})
    change("local")
    expect(store.state).toEqual({ pinned: true })
  })
})
