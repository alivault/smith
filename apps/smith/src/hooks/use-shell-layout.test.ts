import { describe, expect, test } from "vite-plus/test"

import {
  SHELL_CENTER_WITH_COLUMN_MIN_WIDTH,
  SHELL_COLUMN_MIN_WIDTH,
  SHELL_LEFT_MIN_WIDTH,
  SHELL_RIGHT_MIN_WIDTH,
  solveShellLayout,
  type ShellLayoutInput,
} from "@/hooks/use-shell-layout"

/** A desktop window with both sidebars open and a file open. */
function input(patch: Partial<ShellLayoutInput> = {}): ShellLayoutInput {
  return {
    compact: false,
    viewportWidth: 1920,
    leftOpen: true,
    leftWidth: 320,
    rightOpen: true,
    rightWidth: 320,
    rightMinWidth: SHELL_RIGHT_MIN_WIDTH,
    filesOpen: true,
    filePlacement: "column",
    rightFilesWidth: 840,
    rightFilesMinWidth: SHELL_RIGHT_MIN_WIDTH * 2,
    columnWidth: 480,
    priority: "left",
    ...patch,
  }
}

/** The width of the conversation. */
function centerWidth(
  layoutInput: ShellLayoutInput,
  layout: ReturnType<typeof solveShellLayout>
) {
  return (
    layoutInput.viewportWidth -
    (layout.leftShown ? layout.leftWidth : 0) -
    (layout.files === "column" ? layout.columnWidth : 0) -
    (layout.rightShown ? layout.rightWidth : 0)
  )
}

describe("solveShellLayout with the file column", () => {
  test("a wide window shows all four columns at their widths", () => {
    const layout = solveShellLayout(input())
    expect(layout).toMatchObject({
      files: "column",
      columnFits: true,
      leftShown: true,
      leftWidth: 320,
      rightShown: true,
      rightWidth: 320,
      columnWidth: 480,
      rightFolded: false,
    })
  })

  test("at 1512 px the sidebars become narrower before the column", () => {
    const layoutInput = input({ viewportWidth: 1512 })
    const layout = solveShellLayout(layoutInput)
    expect(layout.files).toBe("column")
    expect(layout.rightShown).toBe(true)
    expect(layout.columnWidth).toBe(480)
    expect(layout.rightWidth).toBe(SHELL_RIGHT_MIN_WIDTH)
    expect(layout.leftWidth).toBe(312)
    expect(centerWidth(layoutInput, layout)).toBeGreaterThanOrEqual(
      SHELL_CENTER_WITH_COLUMN_MIN_WIDTH
    )
  })

  test("the four minimums are the breakpoint for the right sidebar", () => {
    const breakpoint =
      SHELL_LEFT_MIN_WIDTH +
      SHELL_CENTER_WITH_COLUMN_MIN_WIDTH +
      SHELL_COLUMN_MIN_WIDTH +
      SHELL_RIGHT_MIN_WIDTH
    expect(breakpoint).toBe(1320)

    const at = solveShellLayout(input({ viewportWidth: breakpoint }))
    expect(at).toMatchObject({
      files: "column",
      rightShown: true,
      rightFolded: false,
      columnWidth: SHELL_COLUMN_MIN_WIDTH,
    })

    const below = solveShellLayout(input({ viewportWidth: breakpoint - 1 }))
    expect(below).toMatchObject({
      files: "column",
      leftShown: true,
      rightShown: false,
      rightFolded: true,
    })
  })

  test("at 1200 px the right sidebar hides while a file is open", () => {
    const layoutInput = input({ viewportWidth: 1200 })
    const layout = solveShellLayout(layoutInput)
    expect(layout).toMatchObject({
      files: "column",
      leftShown: true,
      rightShown: false,
      rightFolded: true,
    })
    expect(centerWidth(layoutInput, layout)).toBeGreaterThanOrEqual(
      SHELL_CENTER_WITH_COLUMN_MIN_WIDTH
    )
  })

  test("the right sidebar comes back when the last file closes", () => {
    const layout = solveShellLayout(
      input({ viewportWidth: 1200, filesOpen: false })
    )
    expect(layout).toMatchObject({
      files: "none",
      leftShown: true,
      rightShown: true,
      rightFolded: false,
    })
  })

  test("a file that opened gives the column priority over the right sidebar", () => {
    const layout = solveShellLayout(
      input({ viewportWidth: 1200, priority: "column" })
    )
    expect(layout).toMatchObject({
      files: "column",
      leftShown: true,
      rightShown: false,
      rightFolded: true,
    })
  })

  test("when the user opens the right sidebar after the file, the left one hides", () => {
    const layout = solveShellLayout(
      input({ viewportWidth: 1200, priority: "right" })
    )
    expect(layout).toMatchObject({
      files: "column",
      leftShown: false,
      rightShown: true,
      rightFolded: false,
    })
  })

  test("below the column breakpoint the files go to the sidebar", () => {
    const breakpoint =
      SHELL_LEFT_MIN_WIDTH +
      SHELL_CENTER_WITH_COLUMN_MIN_WIDTH +
      SHELL_COLUMN_MIN_WIDTH
    expect(breakpoint).toBe(1080)

    expect(solveShellLayout(input({ viewportWidth: breakpoint })).files).toBe(
      "column"
    )
    const below = solveShellLayout(input({ viewportWidth: breakpoint - 1 }))
    expect(below.files).toBe("sidebar")
    expect(below.columnFits).toBe(false)
    expect(below.rightFolded).toBe(false)
  })

  test("without the left sidebar the column fits in a narrower window", () => {
    const layout = solveShellLayout(
      input({ viewportWidth: 900, leftOpen: false })
    )
    expect(layout.files).toBe("column")
    expect(layout.rightShown).toBe(false)
  })

  test("the user's choice of the sidebar keeps the files there", () => {
    const layout = solveShellLayout(input({ filePlacement: "sidebar" }))
    expect(layout).toMatchObject({
      files: "sidebar",
      columnFits: true,
      rightShown: true,
      rightWidth: 840,
    })
  })

  test("a compact window never shows the column", () => {
    const layout = solveShellLayout(
      input({ compact: true, viewportWidth: 600 })
    )
    expect(layout.files).toBe("sidebar")
    expect(layout.columnFits).toBe(false)
  })

  test("the column width stays between its minimum and the free space", () => {
    const wide = solveShellLayout(input({ columnWidth: 5000 }))
    expect(wide.columnWidth).toBe(wide.columnMaxWidth)
    expect(wide.columnMaxWidth).toBe(
      1920 -
        SHELL_CENTER_WITH_COLUMN_MIN_WIDTH -
        SHELL_LEFT_MIN_WIDTH -
        SHELL_RIGHT_MIN_WIDTH
    )
    const narrow = solveShellLayout(input({ columnWidth: 100 }))
    expect(narrow.columnWidth).toBe(SHELL_COLUMN_MIN_WIDTH)
  })

  test("without open files the layout is the three-column one", () => {
    const layout = solveShellLayout(input({ filesOpen: false }))
    expect(layout).toMatchObject({
      files: "none",
      leftWidth: 320,
      rightWidth: 320,
      rightShown: true,
    })
  })
})
