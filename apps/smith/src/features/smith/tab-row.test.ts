import { describe, expect, test } from "vite-plus/test"

import {
  applyTabRowChange,
  commitDiffKeyOfTabRowItem,
  commitDiffTabRowItem,
  filePathOfTabRowItem,
  fileTabRowItem,
  mobileSidebarTab,
  selectedSidebarItem,
  selectedTabRowItem,
  selectTabRowItem,
  sidebarItemChange,
  tabRowItemChange,
  type MobileView,
  type TabRowItem,
} from "@/features/smith/tab-row"
import type { RightSidebarTabValue } from "@/features/smith/right-sidebar-types"

const sidebar = {
  sidebarTab: "review" as RightSidebarTabValue,
  activeFilePath: "",
  activeCommitDiffKey: "",
}

/** The two states of the mobile layout, with the actions that write them. */
function stores(initial: Partial<typeof sidebar & { view: MobileView }> = {}) {
  const state = { view: "conversation" as MobileView, ...sidebar, ...initial }
  return {
    state,
    actions: {
      setView: (view: MobileView) => {
        state.view = view
      },
      setSidebarTab: (tab: RightSidebarTabValue) => {
        state.sidebarTab = tab
      },
      setActiveFile: (path: string) => {
        state.activeFilePath = path
      },
      setActiveCommitDiff: (key: string) => {
        state.activeCommitDiffKey = key
      },
    },
  }
}

describe("tab row items", () => {
  test("a file item keeps its path", () => {
    expect(filePathOfTabRowItem(fileTabRowItem("src/a:b.ts"))).toBe(
      "src/a:b.ts"
    )
    expect(filePathOfTabRowItem("files")).toBe("")
    expect(filePathOfTabRowItem(commitDiffTabRowItem("k"))).toBe("")
  })

  test("a commit diff item keeps its key", () => {
    const key = "commit-diff:head:abc:src/a.ts"
    expect(commitDiffKeyOfTabRowItem(commitDiffTabRowItem(key))).toBe(key)
    expect(commitDiffKeyOfTabRowItem(fileTabRowItem("a"))).toBe("")
  })
})

describe("selectedSidebarItem", () => {
  test("a pane is its own item", () => {
    for (const tab of ["review", "agent", "browser", "issues", "history"]) {
      expect(
        selectedSidebarItem({
          ...sidebar,
          sidebarTab: tab as RightSidebarTabValue,
        })
      ).toBe(tab)
    }
  })

  test("the files tab is the tree, or the active file", () => {
    expect(selectedSidebarItem({ ...sidebar, sidebarTab: "files" })).toBe(
      "files"
    )
    expect(
      selectedSidebarItem({
        ...sidebar,
        sidebarTab: "files",
        activeFilePath: "src/a.ts",
      })
    ).toBe("file:src/a.ts")
  })

  test("an active file does not select a file tab under another pane", () => {
    expect(
      selectedSidebarItem({ ...sidebar, activeFilePath: "src/a.ts" })
    ).toBe("review")
  })

  test("the commit diff tab is the active commit diff", () => {
    expect(
      selectedSidebarItem({
        ...sidebar,
        sidebarTab: "commit-diff",
        activeCommitDiffKey: "k1",
      })
    ).toBe("commit-diff:k1")
  })
})

describe("selectedTabRowItem", () => {
  test("a view that is not the sidebar is its own item", () => {
    for (const view of ["conversation", "agent", "browser", "terminal"]) {
      expect(
        selectedTabRowItem({
          ...sidebar,
          view,
          sidebarTab: "files",
          activeFilePath: "src/a.ts",
        })
      ).toBe(view)
    }
  })

  test("the git view shows the item of the sidebar", () => {
    expect(selectedTabRowItem({ ...sidebar, view: "git" })).toBe("review")
    expect(
      selectedTabRowItem({ ...sidebar, view: "git", sidebarTab: "issues" })
    ).toBe("issues")
    expect(
      selectedTabRowItem({
        ...sidebar,
        view: "git",
        sidebarTab: "files",
        activeFilePath: "README.md",
      })
    ).toBe("file:README.md")
    expect(
      selectedTabRowItem({
        ...sidebar,
        view: "git",
        sidebarTab: "commit-diff",
        activeCommitDiffKey: "k1",
      })
    ).toBe("commit-diff:k1")
  })

  test("a stored Agent or Browser sidebar tab shows Changes", () => {
    expect(mobileSidebarTab("agent")).toBe("review")
    expect(mobileSidebarTab("browser")).toBe("review")
    expect(mobileSidebarTab("issues")).toBe("issues")
    expect(
      selectedTabRowItem({ ...sidebar, view: "git", sidebarTab: "agent" })
    ).toBe("review")
    expect(
      selectedTabRowItem({ ...sidebar, view: "git", sidebarTab: "browser" })
    ).toBe("review")
  })

  test("an unknown view is the conversation", () => {
    expect(selectedTabRowItem({ ...sidebar, view: "" })).toBe("conversation")
  })
})

describe("tabRowItemChange", () => {
  test("the views of the page do not change the sidebar", () => {
    for (const item of ["conversation", "agent", "browser", "terminal"]) {
      expect(tabRowItemChange(item as TabRowItem)).toEqual({ view: item })
    }
  })

  test("a pane of the sidebar shows the git view", () => {
    expect(tabRowItemChange("review")).toEqual({
      view: "git",
      sidebarTab: "review",
    })
    expect(tabRowItemChange("issues")).toEqual({
      view: "git",
      sidebarTab: "issues",
    })
  })

  test("the Files tab shows the tree: no file is active", () => {
    expect(tabRowItemChange("files")).toEqual({
      view: "git",
      sidebarTab: "files",
      activeFilePath: "",
    })
  })

  test("a file tab and a commit diff tab", () => {
    expect(tabRowItemChange(fileTabRowItem("src/a.ts"))).toEqual({
      view: "git",
      sidebarTab: "files",
      activeFilePath: "src/a.ts",
    })
    expect(tabRowItemChange(commitDiffTabRowItem("k1"))).toEqual({
      view: "git",
      sidebarTab: "commit-diff",
      activeCommitDiffKey: "k1",
    })
  })
})

describe("sidebarItemChange", () => {
  test("the desktop strip never changes the view", () => {
    const items: Array<TabRowItem> = [
      "agent",
      "browser",
      "review",
      "files",
      fileTabRowItem("a"),
      commitDiffTabRowItem("k"),
    ]
    for (const item of items) {
      expect(sidebarItemChange(item).view).toBeUndefined()
    }
    expect(sidebarItemChange("agent")).toEqual({ sidebarTab: "agent" })
    expect(sidebarItemChange("browser")).toEqual({ sidebarTab: "browser" })
  })
})

describe("selectTabRowItem", () => {
  test("a tap on each item selects that item", () => {
    const items: Array<TabRowItem> = [
      "conversation",
      "review",
      "agent",
      "browser",
      "terminal",
      "files",
      "issues",
      "history",
      fileTabRowItem("src/a.ts"),
      commitDiffTabRowItem("k1"),
    ]
    const { state, actions } = stores()
    for (const item of items) {
      selectTabRowItem(item, actions)
      expect(selectedTabRowItem(state)).toBe(item)
    }
  })

  test("Agent, Browser and Terminal keep the tab of the sidebar", () => {
    const { state, actions } = stores({
      sidebarTab: "files",
      activeFilePath: "src/a.ts",
    })
    selectTabRowItem("agent", actions)
    selectTabRowItem("terminal", actions)
    expect(state.sidebarTab).toBe("files")
    expect(state.activeFilePath).toBe("src/a.ts")
    // Back in the git view, the file is still the selected tab.
    actions.setView("git")
    expect(selectedTabRowItem(state)).toBe("file:src/a.ts")
  })

  test("Files after a file tab shows the tree", () => {
    const { state, actions } = stores()
    selectTabRowItem(fileTabRowItem("src/a.ts"), actions)
    selectTabRowItem("files", actions)
    expect(state).toMatchObject({
      view: "git",
      sidebarTab: "files",
      activeFilePath: "",
    })
  })

  test("a change writes only the fields that it has", () => {
    const calls: Array<string> = []
    applyTabRowChange(
      { view: "terminal" },
      {
        setView: (view) => calls.push(`view:${view}`),
        setSidebarTab: (tab) => calls.push(`tab:${tab}`),
        setActiveFile: (path) => calls.push(`file:${path}`),
        setActiveCommitDiff: (key) => calls.push(`diff:${key}`),
      }
    )
    expect(calls).toEqual(["view:terminal"])
  })

  test("the row has no commit diff action: the other fields still apply", () => {
    const { state, actions } = stores()
    selectTabRowItem(commitDiffTabRowItem("k1"), {
      setView: actions.setView,
      setSidebarTab: actions.setSidebarTab,
    })
    expect(state).toMatchObject({ view: "git", sidebarTab: "commit-diff" })
  })
})
