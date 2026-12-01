import { describe, expect, it } from "vite-plus/test"

import { themeColorScheme } from "./themes"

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
    expect(themeColorScheme("shiki-ayu-dark", "light", "light")).toBe("dark")
    expect(themeColorScheme("shiki-ayu-light", "auto", "dark")).toBe("light")
  })
})
