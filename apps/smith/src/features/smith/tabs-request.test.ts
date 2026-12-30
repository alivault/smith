import { describe, expect, test } from "vite-plus/test"

import {
  closeTabs,
  createLayout,
  shownPanes,
  type SidebarLayout,
} from "@/features/smith/right-sidebar-layout"
import {
  GIT_CHANGES_TAB,
  GIT_HISTORY_TAB,
} from "@/features/smith/plugins/git-tabs"
import {
  applyTabsChanges,
  describeTabs,
  type TabsChange,
  type TabsWindow,
} from "@/features/smith/tabs-request"

const WINDOW: TabsWindow = {
  area: { width: 1400, height: 900 },
  openable: [
    { item: GIT_CHANGES_TAB, label: "Changes" },
    { item: GIT_HISTORY_TAB, label: "History" },
    { item: "issues", label: "GitHub", keywords: ["pull requests"] },
    { item: "browser", label: "Browser", keywords: ["preview"] },
    { item: "terminal", label: "Terminal" },
    { item: "files", label: "Files" },
  ],
  isVisible: () => true,
  hasUnsavedEdits: (path) => path === "src/dirty.ts",
  defaults: ["files"],
}

/** The panes of the text, without the lines around them. */
function panes(layout: SidebarLayout) {
  return describeTabs(layout, WINDOW, shownPanes(layout, true))
    .split("\n")
    .filter((line) => line.trimStart().startsWith("- "))
    .map((line) =>
      line
        .replace("side by side, from the left:", "row")
        .replace("one above the other, from the top:", "column")
    )
}
const apply = (layout: SidebarLayout, ...changes: Array<TabsChange>) =>
  applyTabsChanges(layout, changes, WINDOW)
const open = (tab: string, place: Partial<TabsChange> = {}): TabsChange => ({
  action: "open",
  tab,
  ...place,
})

const start = createLayout(
  [GIT_CHANGES_TAB, GIT_HISTORY_TAB],
  GIT_CHANGES_TAB,
  500
)

describe("applyTabsChanges", () => {
  test("opens a tab in the usual pane, and by another name", () => {
    expect(panes(apply(start, open("GitHub")))).toEqual([
      "- row",
      "  - conversation* (900 × 900 px)",
      "  - github*, changes, history (500 × 900 px)",
    ])
    expect(apply(start, open("pull requests"))).toEqual(
      apply(start, open("issues"))
    )
  })

  test("puts tabs at the sides of others, also from a lone conversation", () => {
    const next = apply(
      createLayout(),
      open("browser", { side: "right", of: "conversation" }),
      open("terminal", { side: "below", of: "browser" }),
      open("changes", { with: "terminal", before: "terminal" })
    )
    expect(panes(next)).toEqual([
      "- row",
      "  - conversation* (700 × 900 px)",
      "  - column",
      "    - browser* (700 × 450 px)",
      "    - changes*, terminal (700 × 450 px)",
    ])
    // Once more: nothing moves and no size changes.
    expect(
      panes(apply(next, open("browser", { side: "right", of: "conversation" })))
    ).toEqual(panes(next))
  })

  test("does not make the old pane wider for a tab that gets its own", () => {
    expect(
      panes(
        apply(start, open("browser", { side: "right", of: "conversation" }))
      )
    ).toEqual([
      "- row",
      "  - conversation* (450 × 900 px)",
      "  - browser* (450 × 900 px)",
      "  - changes*, history (500 × 900 px)",
    ])
  })

  test("puts a tab along the whole area", () => {
    const next = apply(start, open("terminal", { side: "below", of: "all" }))
    expect(panes(next)).toEqual([
      "- column",
      "  - row",
      "    - conversation* (900 × 450 px)",
      "    - changes*, history (500 × 450 px)",
      "  - terminal* (1400 × 450 px)",
    ])
    // A pane of its own goes from the row to the whole width.
    const alone = apply(
      createLayout(),
      open("terminal"),
      open("terminal", { side: "below", of: "all" })
    )
    expect(panes(alone)).toEqual([
      "- column",
      "  - conversation* (1400 × 450 px)",
      "  - terminal* (1400 × 450 px)",
    ])
  })

  test("moves the conversation", () => {
    expect(
      panes(apply(start, open("conversation", { side: "right", of: "all" })))
    ).toEqual([
      "- row",
      "  - changes*, history (500 × 900 px)",
      "  - conversation* (900 × 900 px)",
    ])
  })

  test("sizes a pane in percent, and keeps the least sizes", () => {
    const sized = (width: number, tab = "changes") =>
      panes(apply(start, { action: "resize", tab, width }))
    expect(sized(50)[2]).toBe("  - changes*, history (700 × 900 px)")
    expect(sized(40, "conversation")[1]).toBe(
      "  - conversation* (560 × 900 px)"
    )
    expect(sized(100)[1]).toBe("  - conversation* (440 × 900 px)")
    expect(sized(1)[2]).toBe("  - changes*, history (220 × 900 px)")
    // The conversation has its least width: the other neighbour gives the rest.
    expect(
      panes(
        apply(start, open("browser", { side: "right", of: "conversation" }), {
          action: "resize",
          tab: "browser",
          width: 45,
        })
      ).slice(1)
    ).toEqual([
      "  - conversation* (440 × 900 px)",
      "  - browser* (630 × 900 px)",
      "  - changes*, history (330 × 900 px)",
    ])
    const split = apply(
      start,
      open("terminal", { side: "below", of: "changes" }),
      { action: "resize", tab: "terminal", width: 50, height: 25 }
    )
    expect(panes(split).slice(-2)).toEqual([
      "    - changes*, history (700 × 675 px)",
      "    - terminal* (700 × 225 px)",
    ])
  })

  test("expands a pane, shows all again, and closes tabs", () => {
    const expanded = apply(start, { action: "expand", tab: "history" })
    expect(
      describeTabs(expanded, WINDOW, shownPanes(expanded, true))
    ).toContain("Now only the pane with history is on the screen")
    expect(apply(expanded, { action: "restore" }).expanded).toBeUndefined()

    const closed = apply(
      start,
      { action: "close", tab: "changes" },
      { action: "close", tab: "history" }
    )
    expect(panes(closed)).toEqual(["- conversation* (1400 × 900 px)"])
    expect(panes(apply(closed, { action: "restore" }))).toHaveLength(3)
  })

  test("opens a file, and finds it by its name", () => {
    const next = apply(start, open("src/app.ts", { file: "src/app.ts" }))
    expect(panes(next)[2]).toContain("changes, history, src/app.ts*")
    expect(apply(next, { action: "close", tab: "app.ts" })).toEqual(
      closeTabs(next, ["file:src/app.ts"])
    )
  })

  test.each<[string, Array<TabsChange>]>([
    ["no tab with this name", [open("nothing")]],
    ['the tab "browser" is not open', [{ action: "close", tab: "browser" }]],
    ["cannot close", [{ action: "close", tab: "conversation" }]],
    [
      "unsaved changes",
      [
        open("src/dirty.ts", { file: "src/dirty.ts" }),
        { action: "close", tab: "src/dirty.ts" },
      ],
    ],
    ["another tab", [open("browser", { side: "left", of: "browser" })]],
    [
      "has the whole height",
      [{ action: "resize", tab: "changes", height: 50 }],
    ],
    [
      "Change 3, open files: there is not enough space",
      [
        open("terminal", { side: "below", of: "conversation" }),
        open("history", { side: "below", of: "conversation" }),
        open("files", { side: "below", of: "conversation" }),
      ],
    ],
  ])("says what is not possible: %s", (message, changes) => {
    expect(() => apply(start, ...changes)).toThrow(message)
  })

  test("says what else can open", () => {
    expect(describeTabs(start, WINDOW, shownPanes(start, true))).toContain(
      "Can also open: github, browser, terminal, files, and files by path."
    )
  })
})
