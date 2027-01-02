import { describe, expect, test } from "vite-plus/test"

import {
  SHELL_CENTER_MIN_WIDTH,
  solveShellLayout,
  type ShellLayoutInput,
} from "./use-shell-layout"

const input: ShellLayoutInput = {
  compact: false,
  viewportWidth: 1400,
  leftOpen: false,
  leftWidth: 320,
  leftCollapsedWidth: 48,
  rightOpen: true,
  rightWidth: 600,
  rightMinWidth: 240,
  priority: "right",
}

describe("solveShellLayout with the icon strip", () => {
  test("keeps the chosen width while there is room", () => {
    const layout = solveShellLayout(input)
    expect(layout.leftShown).toBe(false)
    expect(layout.rightWidth).toBe(600)
    expect(layout.rightMaxWidth).toBe(1400 - SHELL_CENTER_MIN_WIDTH - 48)
  })
  test("takes the strip from the right sidebar, not the conversation", () => {
    const narrow = { ...input, viewportWidth: 1000 }
    const conversation = (strip: number) =>
      1000 -
      strip -
      solveShellLayout({ ...narrow, leftCollapsedWidth: strip }).rightWidth
    expect(conversation(48)).toBe(SHELL_CENTER_MIN_WIDTH)
    expect(conversation(0)).toBe(SHELL_CENTER_MIN_WIDTH)
  })
  test("counts the strip when the left sidebar hides by itself", () => {
    const layout = solveShellLayout({
      ...input,
      viewportWidth: 800,
      leftOpen: true,
    })
    expect(layout.leftShown).toBe(false)
    expect(layout.rightShown).toBe(true)
    expect(layout.rightWidth).toBe(800 - SHELL_CENTER_MIN_WIDTH - 48)
  })
  test("does not count the strip next to an open left sidebar", () => {
    const open = { ...input, leftOpen: true }
    expect(solveShellLayout(open)).toEqual(
      expect.objectContaining({
        leftShown: true,
        leftWidth: solveShellLayout({ ...open, leftCollapsedWidth: 0 })
          .leftWidth,
        rightWidth: solveShellLayout({ ...open, leftCollapsedWidth: 0 })
          .rightWidth,
      })
    )
  })
})
