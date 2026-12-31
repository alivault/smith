#!/usr/bin/env node
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const SITE_ORIGIN = "http://smith.invalid"
const CARD_STYLE = `
  .nav nav, .actions, .bar, .chapters { display: none; }
  .nav { max-width: none; padding-inline: 56px; }
  .intro { max-width: 1000px; margin-top: 22px; padding-block: 18px 34px; }
  h1 { font-size: 76px; }
  .intro p { font-size: 23px; margin-top: 22px; }
  .workspace { max-width: 1140px; margin-top: 66px; }
`

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), "../..")
const siteDir = resolve(appDir, "../website/site")
const require = createRequire(join(appDir, "server/package.json"))
const { chromium } = require("playwright-core")

function findChromium() {
  if (process.env.CHROME_BIN) return process.env.CHROME_BIN
  for (const name of ["chromium", "chromium-browser", "google-chrome"]) {
    const found = spawnSync("sh", ["-c", `command -v ${name}`], {
      encoding: "utf8",
    })
    if (found.status === 0) return found.stdout.trim()
  }
  return "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
}

const browser = await chromium.launch({ executablePath: findChromium() })
try {
  const page = await browser.newPage({
    viewport: { width: 1200, height: 630 },
    deviceScaleFactor: 2,
    colorScheme: "dark",
    reducedMotion: "reduce",
  })
  await page.route(`${SITE_ORIGIN}/**`, (route) => {
    const { pathname } = new URL(route.request().url())
    const file = pathname === "/" ? "index.html" : pathname.slice(1)
    return route.fulfill({ path: join(siteDir, file) })
  })
  await page.goto(SITE_ORIGIN)
  await page.addStyleTag({ content: CARD_STYLE })
  await page.evaluate(async () => {
    await document.fonts.ready
    const picture = document.createElement("img")
    picture.className = "tour"
    picture.src = "/screenshots/smith-workspace.webp"
    document.querySelector(".tour").replaceWith(picture)
    await picture.decode()
    await new Promise((done) =>
      requestAnimationFrame(() => requestAnimationFrame(done))
    )
  })
  const file = join(siteDir, "og.png")
  await page.screenshot({ path: file })
  console.log(`Wrote ${file}`)
} finally {
  await browser.close()
}
