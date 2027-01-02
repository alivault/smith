import { rmSync } from "node:fs"
import { join } from "node:path"

import { webpOf } from "./film.mjs"

const THEMES = ["ocean", "rose-pine", "everforest", "tokyo-night"]
const SETTLE_MS = 300
const LOADED_MS = 2500
const SIZE = ["-vf", "scale='min(iw,2400)':-2:flags=lanczos"]
const NO_CURSOR = "[data-tour-cursor] { display: none !important }"

export const STILLS = [
  "models",
  "inbox",
  "comment",
  "history",
  "images",
  "context",
  "theme-default",
  ...THEMES.map((theme) => `theme-${theme}`),
].map((name) => `feature-${name}.webp`)

async function areaOf(targets) {
  const boxes = await Promise.all(targets.map((target) => target.boundingBox()))
  const x = Math.min(...boxes.map((box) => box.x))
  const y = Math.min(...boxes.map((box) => box.y))
  const right = Math.max(...boxes.map((box) => box.x + box.width))
  const bottom = Math.max(...boxes.map((box) => box.y + box.height))
  return { x, y, width: right - x, height: bottom - y }
}

export function stillsOf(page, dir) {
  return async (name, ...targets) => {
    await page.waitForTimeout(SETTLE_MS)
    const path = join(dir, `feature-${name}.png`)
    const clip = targets.length > 0 ? await areaOf(targets) : undefined
    await page.screenshot({ path, clip, style: NO_CURSOR })
    await webpOf(path, path.replace(/png$/, "webp"), SIZE)
    rmSync(path)
  }
}

async function useTheme(page, theme) {
  await page.evaluate(
    (theme) => localStorage.setItem("smith-theme", theme),
    theme
  )
  await page.reload()
  await page.locator("[data-context-chart]").first().waitFor()
  await page.waitForTimeout(LOADED_MS)
}

export async function themeStills(tour) {
  for (const theme of [...THEMES, "default"]) {
    await useTheme(tour.page, theme)
    await tour.still(`theme-${theme}`)
  }
}
