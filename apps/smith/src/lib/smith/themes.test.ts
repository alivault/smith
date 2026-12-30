import { readFileSync } from "node:fs"
import { describe, expect, it, test } from "vite-plus/test"

import {
  APPLIED_THEME_CLASSES,
  normalizeThemeFamily,
  themeColorScheme,
} from "./themes"

describe("themeColorScheme", () => {
  it("uses the chosen light or dark mode", () => {
    expect(themeColorScheme("default", "light", "dark")).toBe("light")
    expect(themeColorScheme("default", "dark", "light")).toBe("dark")
  })

  it("follows the system in auto mode", () => {
    expect(themeColorScheme("flexoki", "auto", "dark")).toBe("dark")
    expect(themeColorScheme("flexoki", "auto", "light")).toBe("light")
    // next-themes has no system theme before it reads matchMedia.
    expect(themeColorScheme("flexoki", "auto", undefined)).toBe("light")
  })

  it("uses the mode of a theme that has only one", () => {
    expect(themeColorScheme("vesper", "light", "light")).toBe("dark")
  })
})

test("an old theme becomes the closest one of today", () => {
  const now = {
    "shiki-catppuccin-mocha": "catppuccin",
    "shiki-pair-rose-pine-moon": "rose-pine",
    "shiki-gruvbox-light-soft": "gruvbox",
    "shiki-kanagawa-dragon": "kanagawa",
    "shiki-dracula-soft": "dracula",
    "shiki-one-dark-pro": "one",
    "shiki-pair-one": "one",
    "shiki-one-light": "default",
    "shiki-red": "default",
    "shiki-night-owl": "default",
    flexoki: "flexoki",
  }
  for (const [old, theme] of Object.entries(now))
    expect(normalizeThemeFamily(old)).toBe(theme)
})

describe("the colors of each theme", () => {
  const css = ["default", "palettes"]
    .map((name) =>
      readFileSync(
        new URL(`../../styles/themes/${name}.css`, import.meta.url),
        "utf8"
      )
    )
    .join("\n")

  function colorsOf(themeClass: string) {
    const start = css.indexOf(`\n.${themeClass} {`)
    const block = css.slice(start, css.indexOf("\n}", start))
    return new Map(
      [...block.matchAll(/--([\w-]+): (#[0-9a-f]{6});/g)].map((match) => [
        match[1]!,
        match[2]!,
      ])
    )
  }

  function luminance(hex: string) {
    const [red, green, blue] = [1, 3, 5].map((at) => {
      const value = Number.parseInt(hex.slice(at, at + 2), 16) / 255
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * red! + 0.7152 * green! + 0.0722 * blue!
  }

  function contrast(left: string, right: string) {
    const [light, dark] = [luminance(left), luminance(right)].sort(
      (a, b) => b - a
    )
    return (light! + 0.05) / (dark! + 0.05)
  }

  const themes = APPLIED_THEME_CLASSES.filter((name) =>
    name.startsWith("theme-")
  )

  test("all themes are here", () => {
    expect(themes).toHaveLength(17)
  })

  // The text, what it is on, and the least contrast.
  const rules: Array<[text: string, on: string, least: number]> = [
    ["foreground", "background", 7],
    ["foreground", "sidebar-accent", 5.5],
    ["muted-foreground", "background", 4.5],
    ["muted-foreground", "sidebar-accent", 4],
    ["primary-text", "background", 4.5],
    ["danger", "background", 4.5],
    ["success", "background", 3],
    ["inline-code-foreground", "muted", 4.5],
    ["code-comment", "muted", 3.5],
    ["code-keyword", "muted", 4.5],
    ["code-string", "muted", 4.5],
    ["code-number", "muted", 4.5],
    ["code-title", "muted", 4.5],
    ["code-variable", "muted", 4.5],
  ]

  /** 0 is red, 120 green, 240 blue (HSL). */
  function hue(hex: string) {
    const [red, green, blue] = [1, 3, 5].map((at) =>
      Number.parseInt(hex.slice(at, at + 2), 16)
    ) as [number, number, number]
    const least = Math.min(red, green, blue)
    expect(green).toBe(Math.max(red, green, blue))
    return 120 + (60 * (blue - red)) / (green - least)
  }

  for (const theme of themes)
    test(`the dot of what runs is green in ${theme}`, () => {
      const green = hue(colorsOf(theme).get("success")!)
      expect(green).toBeGreaterThan(85)
      expect(green).toBeLessThan(155)
    })

  for (const theme of themes)
    test(`${theme} is readable`, () => {
      const colors = colorsOf(theme)
      // The user's messages and the buttons have white text.
      expect(contrast("#ffffff", colors.get("primary")!)).toBeGreaterThan(4.49)
      for (const [text, on, least] of rules)
        expect(
          contrast(colors.get(text)!, colors.get(on)!),
          `${text} on ${on}`
        ).toBeGreaterThan(least - 0.01)
    })
})
