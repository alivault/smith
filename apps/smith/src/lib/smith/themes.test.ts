import { afterEach, describe, expect, it, test } from "vite-plus/test"

import { faintThemeColors } from "./theme-colors"
import { THEME_PALETTES } from "./theme-palettes"
import {
  APPLIED_THEME_CLASSES,
  appliedThemeClass,
  appliedThemeClassColorMode,
  customThemeFamily,
  customThemeFamilyCss,
  normalizeThemeFamily,
  setCustomThemes,
  themeColorScheme,
  themeFamilyFixedMode,
  themeFamilyLabel,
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
  const themes = Object.entries(THEME_PALETTES).flatMap(([id, palette]) =>
    Object.entries(palette).map(
      ([mode, colors]) => [`theme-${id}-${mode}`, colors] as const
    )
  )

  test("each theme of the list has colors", () => {
    expect(themes.map(([name]) => name).sort()).toEqual(
      APPLIED_THEME_CLASSES.filter((name) => name.startsWith("theme-")).sort()
    )
  })

  /** 0 is red, 120 green, 240 blue (HSL). */
  function hue(hex: string) {
    const [red, green, blue] = [1, 3, 5].map((at) =>
      Number.parseInt(hex.slice(at, at + 2), 16)
    ) as [number, number, number]
    const least = Math.min(red, green, blue)
    expect(green).toBe(Math.max(red, green, blue))
    return 120 + (60 * (blue - red)) / (green - least)
  }

  for (const [name, colors] of themes) {
    test(`the dot of what runs is green in ${name}`, () => {
      expect(hue(colors.success)).toBeGreaterThan(85)
      expect(hue(colors.success)).toBeLessThan(155)
    })

    test(`${name} is readable`, () => {
      expect(faintThemeColors(colors)).toEqual([])
    })
  }
})

describe("the themes of the user", () => {
  afterEach(() => setCustomThemes({ themes: [], broken: [] }))

  const ocean = {
    id: "deep-dark-ocean",
    name: "Ocean",
    dark: { background: "#0b1a24", foreground: "#d5e3ea", accent: "#4fb3d9" },
  }

  it("shows a theme of the hub in its only mode", () => {
    setCustomThemes({ themes: [ocean], broken: [] })
    const family = customThemeFamily("deep-dark-ocean")
    expect(themeFamilyLabel(family)).toBe("Ocean")
    expect(themeFamilyFixedMode(family)).toBe("dark")
    const themeClass = appliedThemeClass(family, "light", "light")
    expect(themeClass).toBe("theme-custom-deep_dark_ocean-dark")
    expect(appliedThemeClassColorMode(themeClass)).toBe("dark")
    expect(customThemeFamilyCss(family)).toContain("--background:#0b1a24")
  })

  it("keeps the choice of a theme that is gone, and shows Default", () => {
    expect(normalizeThemeFamily("custom:gone")).toBe("custom:gone")
    expect(appliedThemeClass("custom:gone", "auto", "dark")).toBe("dark")
    expect(normalizeThemeFamily("custom:</style>")).toBe("default")
  })
})
