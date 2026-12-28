import { describe, expect, test } from "vite-plus/test"

import {
  applyTabRowChange,
  documentIdOfTabRowItem,
  documentTabRowItem,
  filePathOfTabRowItem,
  fileTabRowItem,
  selectedSidebarItem,
  selectedTabRowItem,
  selectTabRowItem,
  sidebarItemChange,
  tabRowItemChange,
  type MobileView,
  type TabRowItem,
} from "@/features/smith/tab-row"
import {
  GIT_CHANGES_TAB,
  GIT_HISTORY_TAB,
} from "@/features/smith/plugins/git-tabs"
import type { RightSidebarTabValue } from "@/features/smith/right-sidebar-types"

const sidebar = {
  sidebarTab: GIT_CHANGES_TAB as RightSidebarTabValue,
  activeFilePath: "",
  activeDocumentId: "",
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
      setActiveDocument: (id: string) => {
        state.activeDocumentId = id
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
    expect(filePathOfTabRowItem(documentTabRowItem("k"))).toBe("")
  })

  test("a document item keeps its ID", () => {
    const id = "commit-diff:head:abc:src/a.ts"
    expect(documentIdOfTabRowItem(documentTabRowItem(id))).toBe(id)
    expect(documentIdOfTabRowItem(fileTabRowItem("a"))).toBe("")
  })
})

describe("selectedSidebarItem", () => {
  test("a pane is its own item", () => {
    for (const tab of [GIT_CHANGES_TAB, "browser", "issues", GIT_HISTORY_TAB]) {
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
    ).toBe(GIT_CHANGES_TAB)
  })

  test("the document tab is the active document", () => {
    expect(
      selectedSidebarItem({
        ...sidebar,
        sidebarTab: "document",
        activeDocumentId: "k1",
      })
    ).toBe("document:k1")
  })
})

describe("selectedTabRowItem", () => {
  test("a view that is not the sidebar is its own item", () => {
    for (const view of ["conversation", "browser", "terminal"]) {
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
    expect(selectedTabRowItem({ ...sidebar, view: "git" })).toBe(
      GIT_CHANGES_TAB
    )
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
        sidebarTab: "document",
        activeDocumentId: "k1",
      })
    ).toBe("document:k1")
  })

  test("an unknown view is the conversation", () => {
    expect(selectedTabRowItem({ ...sidebar, view: "" })).toBe("conversation")
  })
})

describe("tabRowItemChange", () => {
  test("the views of the page do not change the sidebar", () => {
    for (const item of ["conversation", "browser", "terminal"]) {
      expect(tabRowItemChange(item as TabRowItem)).toEqual({ view: item })
    }
  })

  test("a pane of the sidebar shows the git view", () => {
    expect(tabRowItemChange(GIT_CHANGES_TAB)).toEqual({
      view: "git",
      sidebarTab: GIT_CHANGES_TAB,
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

  test("a file tab and a document tab", () => {
    expect(tabRowItemChange(fileTabRowItem("src/a.ts"))).toEqual({
      view: "git",
      sidebarTab: "files",
      activeFilePath: "src/a.ts",
    })
    expect(tabRowItemChange(documentTabRowItem("k1"))).toEqual({
      view: "git",
      sidebarTab: "document",
      activeDocumentId: "k1",
    })
  })
})

describe("sidebarItemChange", () => {
  test("the desktop strip never changes the view", () => {
    const items: Array<TabRowItem> = [
      "browser",
      GIT_CHANGES_TAB,
      "files",
      fileTabRowItem("a"),
      documentTabRowItem("k"),
    ]
    for (const item of items) {
      expect(sidebarItemChange(item).view).toBeUndefined()
    }
    expect(sidebarItemChange("browser")).toEqual({ sidebarTab: "browser" })
  })
})

describe("selectTabRowItem", () => {
  test("a tap on each item selects that item", () => {
    const items: Array<TabRowItem> = [
      "conversation",
      GIT_CHANGES_TAB,
      "browser",
      "terminal",
      "files",
      "issues",
      GIT_HISTORY_TAB,
      fileTabRowItem("src/a.ts"),
      documentTabRowItem("k1"),
    ]
    const { state, actions } = stores()
    for (const item of items) {
      selectTabRowItem(item, actions)
      expect(selectedTabRowItem(state)).toBe(item)
    }
  })

  test("Browser and Terminal keep the tab of the sidebar", () => {
    const { state, actions } = stores({
      sidebarTab: "files",
      activeFilePath: "src/a.ts",
    })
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
        setActiveDocument: (id) => calls.push(`document:${id}`),
      }
    )
    expect(calls).toEqual(["view:terminal"])
  })

  test("the row has no commit diff action: the other fields still apply", () => {
    const { state, actions } = stores()
    selectTabRowItem(documentTabRowItem("k1"), {
      setView: actions.setView,
      setSidebarTab: actions.setSidebarTab,
    })
    expect(state).toMatchObject({ view: "git", sidebarTab: "document" })
  })
})
