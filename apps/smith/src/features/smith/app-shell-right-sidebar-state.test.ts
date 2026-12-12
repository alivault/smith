import { describe, expect, test } from "vite-plus/test"

import {
  closeRightSidebarCommitDiffs,
  closeRightSidebarFile,
  createInitialRightSidebarState,
  openRightSidebarCommitDiff,
  openRightSidebarFile,
  selectRightSidebarHasViewerTabs,
  selectRightSidebarViewerKind,
  selectRightSidebarVisibleFileTabs,
} from "@/features/smith/app-shell-right-sidebar-state"
import { createSmithStore } from "@/features/smith/tanstack-store-utils"
import type { GitCommitDiffTab } from "@/features/smith/right-sidebar-types"

function store() {
  return createSmithStore({
    ...createInitialRightSidebarState(),
    activeTab: "review" as const,
  })
}

function diff(key: string): GitCommitDiffTab {
  return { key, commit: key, shortHash: key, title: key, mode: "commit" }
}

describe("file tabs", () => {
  test("a single click opens a preview tab; a pin keeps it", () => {
    const tabs = store()
    openRightSidebarFile(tabs, "a.ts")
    expect(tabs.state.filePreviewPath).toBe("a.ts")
    expect(tabs.state.fileTabs).toEqual([])
    openRightSidebarFile(tabs, "b.ts")
    expect(selectRightSidebarVisibleFileTabs(tabs.state)).toEqual(["b.ts"])
    openRightSidebarFile(tabs, "b.ts", { pin: true })
    expect(tabs.state.fileTabs).toEqual(["b.ts"])
    expect(tabs.state.filePreviewPath).toBe("")
  })

  test("in the sidebar a file shows the Files tab; in the column it does not", () => {
    const tabs = store()
    openRightSidebarFile(tabs, "a.ts", { keepTab: true })
    expect(tabs.state.activeTab).toBe("review")
    expect(tabs.state.fileActivePath).toBe("a.ts")
    openRightSidebarFile(tabs, "b.ts")
    expect(tabs.state.activeTab).toBe("files")
  })

  test("closing the last tab leaves no viewer tab", () => {
    const tabs = store()
    openRightSidebarFile(tabs, "a.ts", { pin: true })
    expect(selectRightSidebarHasViewerTabs(tabs.state)).toBe(true)
    closeRightSidebarFile(tabs, "a.ts")
    expect(selectRightSidebarHasViewerTabs(tabs.state)).toBe(false)
    expect(tabs.state.fileActivePath).toBe("")
  })
})

describe("commit diff tabs", () => {
  test("the viewer shows the kind that the user opened last", () => {
    const tabs = store()
    openRightSidebarFile(tabs, "a.ts", { pin: true, keepTab: true })
    expect(selectRightSidebarViewerKind(tabs.state)).toBe("file")
    openRightSidebarCommitDiff(tabs, diff("c1"), { keepTab: true })
    expect(selectRightSidebarViewerKind(tabs.state)).toBe("commit-diff")
    expect(tabs.state.activeTab).toBe("review")
    closeRightSidebarCommitDiffs(tabs, ["c1"])
    expect(selectRightSidebarViewerKind(tabs.state)).toBe("file")
  })

  test("a closed commit diff does not stay the sidebar's tab", () => {
    const tabs = store()
    openRightSidebarCommitDiff(tabs, diff("c1"))
    openRightSidebarCommitDiff(tabs, diff("c2"))
    expect(tabs.state.activeTab).toBe("commit-diff")
    closeRightSidebarCommitDiffs(tabs, ["c2"])
    expect(tabs.state.activeCommitDiffKey).toBe("c1")
    closeRightSidebarCommitDiffs(tabs, ["c1"])
    expect(tabs.state.activeTab).toBe("review")
    expect(selectRightSidebarHasViewerTabs(tabs.state)).toBe(false)
  })
})
