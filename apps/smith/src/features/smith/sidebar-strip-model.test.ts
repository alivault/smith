import { expect, test } from "vite-plus/test"

import { initials, PROJECT_HUES, projectHue } from "./sidebar-strip-model"

test("initials are the first letters of two words, or two of one", () => {
  expect(initials("movie-agent")).toBe("MA")
  expect(initials("tiny_ios.app")).toBe("TI")
  expect(initials("work")).toBe("Wo")
  expect(initials(".config")).toBe("Co")
  expect(initials("🎉")).toBe("?")
})

test("projectHue uses each color about as often", () => {
  const uses = new Map<number, number>()
  for (let index = 0; index < 700; index += 1) {
    const hue = projectHue("local", `/Users/me/code/project-${index}`)
    uses.set(hue, (uses.get(hue) ?? 0) + 1)
  }
  for (const hue of PROJECT_HUES) {
    expect(uses.get(hue)).toBeGreaterThan(60)
    expect(uses.get(hue)).toBeLessThan(140)
  }
  expect(projectHue("local", "/work")).toBe(projectHue("local", "/work"))
})
