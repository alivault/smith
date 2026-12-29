import { expect, test } from "vite-plus/test"

import { agentMonogram, PROJECT_HUES, projectHue } from "./sidebar-strip-model"

test("agentMonogram has the first letters of two words, or two of one", () => {
  expect(agentMonogram("SMITH ORCHESTRATOR")).toBe("SO")
  expect(agentMonogram("tivo bot")).toBe("TB")
  expect(agentMonogram("Tiny iOS · M6")).toBe("TI")
  expect(agentMonogram("REFACTOR")).toBe("Re")
  expect(agentMonogram("🎉 party")).toBe("Pa")
  expect(agentMonogram("🎉")).toBe("?")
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
