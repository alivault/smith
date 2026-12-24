import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test"
import { resizeSidebarWidths, visitSidebarWidths } from "./right-sidebar-widths"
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

test("a visit pins inherited widths before any resize, separately on each machine", () => {
  const initial = visitSidebarWidths(local, "a")
  visitSidebarWidths("remote", "b")
  const other = visitSidebarWidths(local, "b")
  const git = resizeSidebarWidths(local, "b", other, false, 450)
  const files = resizeSidebarWidths(local, "b", git, true, 1260)
  expect(visitSidebarWidths(local, "a")).toEqual(initial)
  expect(visitSidebarWidths("remote", "b")).toEqual(initial)
  expect(visitSidebarWidths(local, "new")).toEqual(files)
  expect(visitSidebarWidths(local, "b")).toMatchObject({
    gitPanelWidth: 450,
    fileViewWidth: 1260,
  })
})

test("legacy file widths include the tree once, not again on restore", () => {
  window.localStorage.setItem(
    RIGHT_SIDEBAR_WIDTHS_STORAGE_KEY,
    JSON.stringify({
      gitPanelWidth: 400,
      fileViewWidth: 600,
      browserPanelWidth: 700,
    })
  )
  const first = visitSidebarWidths(local, "a")
  expect(first).toEqual({
    gitPanelWidth: 400,
    fileViewWidth: 1000,
    browserPanelWidth: 700,
  })
  resizeSidebarWidths(local, undefined, first, false, 510)
  expect(visitSidebarWidths(local, "a")).toEqual(first)
  expect(visitSidebarWidths(local, "new").gitPanelWidth).toBe(510)
})

test("keeps the 200 most recently visited agents even after broken storage", () => {
  window.localStorage.setItem(RIGHT_SIDEBAR_AGENT_WIDTHS_STORAGE_KEY, "{")
  const first = visitSidebarWidths(local, "a")
  for (let i = 0; i < 199; i++) visitSidebarWidths(local, String(i))
  visitSidebarWidths(local, "a")
  resizeSidebarWidths(local, "new", first, false, 520)
  expect(visitSidebarWidths(local, "a")).toEqual(first)
  expect(visitSidebarWidths(local, "0").gitPanelWidth).toBe(520)
})
