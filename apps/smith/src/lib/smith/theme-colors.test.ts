import { describe, expect, it } from "vite-plus/test"

import {
  completeThemeColors,
  contrast,
  customThemeClass,
  customThemeCss,
  faintThemeColors,
  faintThemeText,
  parseThemeFile,
  THEME_COLOR_NAMES,
  type ThemeMode,
} from "@/lib/smith/theme-colors"
import { THEME_PALETTES } from "@/lib/smith/theme-palettes"

describe("completeThemeColors", () => {
  // The three colors of each theme of Smith, and some extreme ones.
  const starts = [
    ...Object.values(THEME_PALETTES).flatMap((palette) =>
      Object.entries(palette).map(
        ([mode, colors]) =>
          [
            mode as ThemeMode,
            colors.background,
            colors.foreground,
            colors["primary-text"],
          ] as const
      )
    ),
    ["dark", "#000000", "#ffffff", "#0000ff"],
    ["dark", "#101010", "#e0e0e0", "#ffff00"],
    ["light", "#ffffff", "#000000", "#ffff00"],
    ["light", "#fff0f5", "#3a1020", "#ff69b4"],
  ] as const

  for (const [mode, background, foreground, accent] of starts)
    it(`makes readable colors from ${background} and ${accent}`, () => {
      const colors = completeThemeColors(mode, {
        background,
        foreground,
        accent,
      })
      expect(Object.keys(colors).sort()).toEqual(
        Object.keys(THEME_COLOR_NAMES).sort()
      )
      expect(faintThemeColors(colors)).toEqual([])
      expect(contrast(colors["muted-foreground"], colors.card)).toBeGreaterThan(
        4.4
      )
    })

  it("does not change a color of the file", () => {
    const colors = completeThemeColors("dark", {
      background: "#101010",
      foreground: "#eeeeee",
      accent: "#ff8800",
      "primary-text": "#222222",
    })
    expect(colors["primary-text"]).toBe("#222222")
    expect(faintThemeColors(colors)).toEqual([
      "primary-text on background has a contrast of 1.1, and needs 4.5",
    ])
  })
})

describe("parseThemeFile", () => {
  const dark = { background: "#ABC", foreground: "#ffffff", accent: "#4fb3d9" }

  it("reads short and large hex colors", () => {
    expect(
      parseThemeFile({ name: " Ocean ", dark: { ...dark, background: "#012" } })
    ).toEqual({
      name: "Ocean",
      dark: {
        background: "#001122",
        foreground: "#ffffff",
        accent: "#4fb3d9",
      },
    })
  })

  it("names everything that is wrong at once", () => {
    expect(() =>
      parseThemeFile({
        css: "x",
        dark: {
          background: "red;}body{display:none",
          foreground: "#fff",
          sidebar: "#fff",
        },
      })
    ).toThrow(
      'there is no field "css"; name is missing; dark: background must be a color as #1a2b3c; dark: there is no color "sidebar"; dark: accent is missing'
    )
    expect(() => parseThemeFile({ name: "A" })).toThrow(/light, dark, or both/)
    expect(() => parseThemeFile([])).toThrow(/JSON object/)
    expect(() =>
      parseThemeFile({
        name: "A",
        dark: { background: "#fff", foreground: "#000", accent: "#00f" },
      })
    ).toThrow(/background must be darker/)
  })
})

describe("customThemeCss", () => {
  it("has a class for each mode, where -dark is only at the end", () => {
    expect(customThemeClass("my-dark-one", "light")).toBe(
      "theme-custom-my_dark_one-light"
    )
    const css = customThemeCss({
      id: "a",
      ...parseThemeFile({
        name: "A",
        light: { background: "#fff", foreground: "#000", accent: "#00f" },
        dark: { background: "#000", foreground: "#fff", accent: "#00f" },
      }),
    })
    expect(css).toMatch(/^:root\.theme-custom-a-light\{color-scheme:light;/)
    expect(css).toContain("\n:root.theme-custom-a-dark{color-scheme:dark;")
  })
})

it("names the mode of faint text only when a theme has two", () => {
  const faint = {
    background: "#101010",
    foreground: "#555555",
    accent: "#ff8800",
  }
  expect(faintThemeText({ name: "A", dark: faint })[0]).toMatch(/^foreground/)
})
