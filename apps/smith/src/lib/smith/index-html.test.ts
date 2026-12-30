// @vitest-environment jsdom
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { beforeEach, expect, test } from "vite-plus/test"

import {
  APPLIED_THEME_COLOR_STORAGE_KEY,
  APPLIED_THEME_STORAGE_KEY,
  THEME_COLOR_MODE_STORAGE_KEY,
} from "./storage"

// `vp test` runs in apps/smith.
const html = readFileSync(join(process.cwd(), "index.html"), "utf8")
const script = /<script>([^]*?)<\/script>/.exec(html)![1]!
const root = document.documentElement

/** Runs the script of index.html as the browser does before the first paint. */
function visit(systemDark: boolean, stored: Record<string, string>) {
  for (const [key, value] of Object.entries(stored))
    localStorage.setItem(key, value)
  window.matchMedia = () => ({ matches: systemDark }) as MediaQueryList
  // eslint-disable-next-line no-new-func
  new Function(script)()
  return [root.className, root.style.colorScheme, root.style.backgroundColor]
}

beforeEach(() => {
  localStorage.clear()
  root.removeAttribute("class")
  root.removeAttribute("style")
})

test("a dark theme shows at once on a light system", () => {
  expect(
    visit(false, {
      [APPLIED_THEME_STORAGE_KEY]: "theme-one-dark",
      [THEME_COLOR_MODE_STORAGE_KEY]: "dark",
      [APPLIED_THEME_COLOR_STORAGE_KEY]: "theme-one-dark #282c34",
    })
  ).toEqual(["theme-one-dark", "dark", "rgb(40, 44, 52)"])
})

test("Auto follows the system, also when it changed since the last visit", () => {
  expect(
    visit(true, {
      [APPLIED_THEME_STORAGE_KEY]: "theme-nord-light",
      [THEME_COLOR_MODE_STORAGE_KEY]: "auto",
      [APPLIED_THEME_COLOR_STORAGE_KEY]: "theme-nord-light #ffffff",
    })
  ).toEqual(["theme-nord-dark", "dark", ""])
})

test("the first visit takes the scheme of the system", () => {
  expect(visit(true, {})).toEqual(["dark", "dark", ""])
  root.removeAttribute("class")
  expect(visit(false, {})[0]).toBe("light")
})
