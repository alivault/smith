import { describe, expect, test } from "vite-plus/test"

import { formatShortcutText } from "./kbd-format"

describe("formatShortcutText", () => {
  test("words off macOS, joined with +", () => {
    expect(formatShortcutText("Alt+Shift+1", false)).toBe("Alt+Shift+1")
    expect(formatShortcutText("⌥ ⇧ 1", false)).toBe("Alt+Shift+1")
    expect(formatShortcutText("Alt+1", false)).toBe("Alt+1")
    expect(formatShortcutText("⌃ B", false)).toBe("Ctrl+B")
    expect(formatShortcutText("Control+Shift+F", false)).toBe("Ctrl+Shift+F")
    expect(formatShortcutText("⇧ Enter", false)).toBe("Shift+Enter")
    expect(formatShortcutText("Alt+↑", false)).toBe("Alt+↑")
  })

  test("Command is Control off macOS", () => {
    expect(formatShortcutText("⌘", false)).toBe("Ctrl")
    expect(formatShortcutText("Meta+K", false)).toBe("Ctrl+K")
  })

  test("symbols on macOS", () => {
    expect(formatShortcutText("Alt+Shift+1", true)).toBe("⌥⇧1")
    expect(formatShortcutText("⌥ ⇧ 1", true)).toBe("⌥⇧1")
    expect(formatShortcutText("Control+B", true)).toBe("⌃B")
    expect(formatShortcutText("Meta+K", true)).toBe("⌘K")
  })

  test("keys without a modifier stay apart", () => {
    expect(formatShortcutText("Esc Esc", false)).toBe("Esc Esc")
    expect(formatShortcutText("Esc Esc", true)).toBe("Esc Esc")
    expect(formatShortcutText("Enter", false)).toBe("Enter")
    expect(formatShortcutText("", false)).toBe("")
  })
})
