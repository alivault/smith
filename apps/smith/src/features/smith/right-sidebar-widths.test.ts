import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test"
import { resizeSidebarWidth, visitSidebarWidth } from "./right-sidebar-widths"
import { LOCAL_MACHINE_ID } from "@/lib/smith/machine"
import {
  RIGHT_SIDEBAR_AGENT_WIDTHS_STORAGE_KEY,
  RIGHT_SIDEBAR_WIDTHS_STORAGE_KEY,
} from "@/lib/smith/storage"

const local = LOCAL_MACHINE_ID
beforeEach(() => {
  const items = new Map<string, string>()
  vi.stubGlobal("window", {
    localStorage: {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => void items.set(key, value),
    },
  })
})
afterEach(() => {
  vi.unstubAllGlobals()
})

test("a visit pins one width per agent on each machine", () => {
  const initial = visitSidebarWidth(local, "a")
  visitSidebarWidth("remote", "b")
  const other = visitSidebarWidth(local, "b")
  resizeSidebarWidth(local, "b", other, 450)
  expect(visitSidebarWidth(local, "a")).toBe(initial)
  expect(visitSidebarWidth("remote", "b")).toBe(initial)
  expect(visitSidebarWidth(local, "new")).toBe(450)
  expect(visitSidebarWidth(local, "b")).toBe(450)
})

test("keeps regular widths and ignores the old automatic file expansion", () => {
  window.localStorage.setItem(
    RIGHT_SIDEBAR_WIDTHS_STORAGE_KEY,
    JSON.stringify({ gitPanelWidth: 400, fileViewWidth: 840 })
  )
  window.localStorage.setItem(
    RIGHT_SIDEBAR_AGENT_WIDTHS_STORAGE_KEY,
    JSON.stringify([
      {
        agentId: "a",
        widths: {
          gitPanelWidth: 510,
          fileViewWidth: 1260,
          browserPanelWidth: 700,
        },
      },
    ])
  )
  expect(visitSidebarWidth(local, "a")).toBe(510)
  expect(visitSidebarWidth(local, "b")).toBe(400)
  resizeSidebarWidth(local, undefined, 400, 620)
  expect(visitSidebarWidth(local, "a")).toBe(510)
  expect(visitSidebarWidth(local, "new")).toBe(620)
})

test("keeps the 200 most recently visited agents even after broken storage", () => {
  window.localStorage.setItem(RIGHT_SIDEBAR_AGENT_WIDTHS_STORAGE_KEY, "{")
  const first = visitSidebarWidth(local, "a")
  for (let i = 0; i < 199; i++) visitSidebarWidth(local, String(i))
  visitSidebarWidth(local, "a")
  resizeSidebarWidth(local, "new", first, 520)
  expect(visitSidebarWidth(local, "a")).toBe(first)
  expect(visitSidebarWidth(local, "0")).toBe(520)
})
