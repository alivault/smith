import { mkdirSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"

import { startDemo } from "./demo.mjs"
import { createDriver, pageScript } from "./driver.mjs"
import { stillsOf, themeStills } from "./stills.mjs"
import { prepare, tell } from "./story.mjs"

const VIEW = { width: 1440, height: 900 }
const SCALE = 3
const FPS = 60
const PHONE = {
  viewport: { width: 402, height: 784 },
  deviceScaleFactor: SCALE,
  isMobile: true,
  hasTouch: true,
}
const START = { x: 800, y: 600 }

async function startCapture(context, page, dir, timeOf) {
  const frames = []
  const cdp = await context.newCDPSession(page)
  let wanted = 0
  cdp.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
    const at = timeOf(metadata.timestamp * 1000)
    if (at >= wanted) {
      const name = join(dir, `${String(frames.length).padStart(6, "0")}.jpg`)
      writeFileSync(name, Buffer.from(data, "base64"))
      frames.push({ name, at })
      wanted = Math.max(wanted + 1000 / FPS, at - 1000 / FPS)
    }
    cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {})
  })
  await cdp.send("Page.startScreencast", {
    format: "jpeg",
    quality: 96,
    maxWidth: VIEW.width * SCALE,
    maxHeight: VIEW.height * SCALE,
  })
  return {
    frames,
    stop: () => cdp.send("Page.stopScreencast").catch(() => {}),
  }
}

export const BROWSER_ARGS = [
  "--hide-scrollbars",
  `--force-device-scale-factor=${SCALE}`,
]

async function phoneShot(browser, url, scheme, path) {
  const context = await browser.newContext({ ...PHONE, colorScheme: scheme })
  const page = await context.newPage()
  await page.goto(url)
  const question = page.getByText("Which sky do you want?")
  await question.waitFor({ state: "attached" })
  await page.waitForTimeout(1500)
  await question.evaluate((element) =>
    element.closest("[data-slot=message-scroller-item]").scrollIntoView()
  )
  await page.waitForTimeout(1500)
  await page.screenshot({ path })
  await context.close()
}

export async function recordTour({
  browser,
  dir,
  scheme,
  slow,
  looksDir,
  still,
  stills,
}) {
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  const demo = await startDemo({ root: join(dir, "demo"), slow, looksDir })
  const context = await browser.newContext({
    viewport: VIEW,
    deviceScaleFactor: SCALE,
    colorScheme: scheme,
  })
  await context.addInitScript(pageScript(demo.clock, true))
  const page = await context.newPage()
  page.setDefaultTimeout(30_000 * slow)
  page.on("pageerror", (error) => console.log(`Page: ${error.message}`))
  const animations = await context.newCDPSession(page)
  await animations.send("Animation.enable")
  await animations.send("Animation.setPlaybackRate", { playbackRate: 1 / slow })
  let capture
  try {
    await page.goto(demo.url)
    await page.waitForSelector("textarea")
    await prepare(page)
    await new Promise((done) => setTimeout(done, 1500))
    const began = performance.now()
    const now = () => (performance.now() - began) / slow
    const beganAt = Date.now()
    const timeOf = (stamp) => (stamp - beganAt) / slow
    const tour = createDriver(page, { slow, now })
    tour.demo = demo.model
    if (stills) tour.still = stillsOf(page, stills)
    await tour.put(START.x, START.y)
    if (!still) capture = await startCapture(context, page, dir, timeOf)
    await tell(tour, async (scene) => {
      console.log(`${scheme} ${(now() / 1000).toFixed(1)} s: ${scene}`)
      if (still) await page.screenshot({ path: join(dir, `${scene}.png`) })
      if (stills && scene === "context") await themeStills(tour)
    })
    await capture?.stop()
    const phone = join(dir, "phone.png")
    await phoneShot(browser, `${demo.url}/?agent=${tour.agent}`, scheme, phone)
    return {
      frames: capture?.frames ?? [],
      length: now(),
      camera: tour.camera,
      chapters: tour.chapters,
      marks: tour.marks,
      phone,
    }
  } catch (error) {
    await page.screenshot({ path: join(dir, "error.png") }).catch(() => {})
    console.log(demo.log().slice(-1200))
    throw error
  } finally {
    await context.close()
    await demo.stop()
  }
}
