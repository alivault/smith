#!/usr/bin/env node
/**
 * Take the screenshots and the demo video of the website and the README.
 *
 *   pnpm media                  # video and screenshots, into the output folder
 *   pnpm media --install        # and copy them into the website (the README uses its URLs)
 *   pnpm media --screenshots    # only the screenshots (the agent still runs)
 *   pnpm media --video          # only the video
 *   pnpm media --no-build       # use the built web and server as they are
 *   pnpm media --out DIR        # the output folder (default: <tmp>/smith-demo/out)
 *   pnpm media --install-only   # copy the files of the last run; take nothing
 *   pnpm media --dry            # only open the new agent page (dry-dark.png,
 *                               # dry-light.png); no model
 *
 * It makes the demo project (`demo-project.mjs`) and starts its own Smith,
 * with its own data folder and port, so your Smith and its agents are not
 * touched. A real model does the work: Smith uses your Pi credentials and
 * default model, so a run costs one agent task with two subagents, a few
 * minutes. It gets an agent folder of its own, with a link to your
 * `auth.json` and only the model lines of your `settings.json`, so your
 * AGENTS.md, skills, and extensions do not change what the agent does.
 * Chromium draws the pages, and ffmpeg makes the videos (and cwebp the
 * posters, when ffmpeg has no libwebp).
 *
 * The video is recorded two times from one run: a dark page and a light
 * page watch the same agent and do the same steps at the same time. Only
 * the dark page sends the prompt; the light page types it too, and then
 * opens the agent that the dark page made. So the model works one time,
 * and the two videos show the same story.
 *
 * The output folder gets:
 *   smith-workspace.png       desktop, dark (2898×1916)
 *   smith-workspace-alt.png   desktop, light
 *   smith-mobile.png          phone, dark (1170×2532)
 *   smith-mobile-alt.png      phone, light
 *   smith-child-sessions-demo-dark.mp4 and .webp (the poster)
 *   smith-child-sessions-demo-light.mp4 and .webp
 *   review.png               frames of the videos (dark above, light
 *                            below), to look at them fast
 *
 * To change the story, change PROMPT and the steps in `recordRun`. To
 * change what a screenshot shows, change `desktopShot` or `mobileShot`.
 */
import { spawn, spawnSync } from "node:child_process"
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { createRequire } from "node:module"
import { createServer } from "node:net"
import { homedir, tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

import { createDemoProject } from "./demo-project.mjs"

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), "../..")
const repoDir = resolve(appDir, "../..")
const require = createRequire(join(appDir, "server/package.json"))
const { chromium } = require("playwright-core")

const PROMPT =
  "`tasks list --overdue` shows nothing, but I have overdue tasks. Start two subagents, each in its own worktree: one finds and fixes that bug with a test, the other adds a `tasks remove <id>` command with a test. When both are done, merge their branches and run all the tests."

const DESKTOP = { viewport: { width: 1449, height: 958 }, deviceScaleFactor: 2 }
const VIDEO = { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 }
const MOBILE = {
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 3,
  isMobile: true,
  hasTouch: true,
}

/**
 * Where `--install` copies each file. The README uses the screenshots of the
 * website by URL, so they are in one place only.
 */
const INSTALL = {
  "smith-workspace.png": ["apps/website/site/screenshots"],
  "smith-workspace-alt.png": ["apps/website/site/screenshots"],
  "smith-mobile.png": ["apps/website/site/screenshots"],
  "smith-mobile-alt.png": ["apps/website/site/screenshots"],
  "smith-child-sessions-demo-dark.mp4": ["apps/website/site/videos"],
  "smith-child-sessions-demo-dark.webp": ["apps/website/site/videos"],
  "smith-child-sessions-demo-light.mp4": ["apps/website/site/videos"],
  "smith-child-sessions-demo-light.webp": ["apps/website/site/videos"],
}

/** The color schemes of the video; the first one drives the run. */
const VIDEO_SCHEMES = ["dark", "light"]

function parseOptions(argv) {
  const has = (flag) => argv.includes(flag)
  const outIndex = argv.indexOf("--out")
  const onlyVideo = has("--video") && !has("--screenshots")
  const onlyShots = has("--screenshots") && !has("--video")
  return {
    video: !onlyShots,
    screenshots: !onlyVideo,
    install: has("--install") || has("--install-only"),
    installOnly: has("--install-only"),
    build: !has("--no-build"),
    dry: has("--dry"),
    out: resolve(
      outIndex >= 0 ? argv[outIndex + 1] : join(tmpdir(), "smith-demo", "out")
    ),
  }
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { stdio: "inherit", ...options })
  if (result.status !== 0)
    throw new Error(`${command} ${args.join(" ")} failed (${result.status})`)
}

function need(command) {
  if (spawnSync("sh", ["-c", `command -v ${command}`]).status !== 0)
    throw new Error(`${command} is missing. Install it and try again.`)
}

function findChromium() {
  if (process.env.CHROME_BIN) return process.env.CHROME_BIN
  for (const name of ["chromium", "chromium-browser", "google-chrome"]) {
    const found = spawnSync("sh", ["-c", `command -v ${name}`], {
      encoding: "utf8",
    })
    if (found.status === 0) return found.stdout.trim()
  }
  const mac = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
  return mac
}

function freePort() {
  return new Promise((resolvePort, reject) => {
    const server = createServer()
    server.once("error", reject)
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address()
      server.close(() => resolvePort(port))
    })
  })
}

const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

/**
 * A Pi agent folder for the demo: your credentials (a link, so a token
 * refresh reaches your own file) and your default model, nothing more.
 */
function demoAgentDir(dir) {
  const source = process.env.PI_CODING_AGENT_DIR ?? join(homedir(), ".pi/agent")
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  for (const name of ["auth.json", "models.json"])
    if (existsSync(join(source, name)))
      symlinkSync(join(source, name), join(dir, name))
  const settings = existsSync(join(source, "settings.json"))
    ? JSON.parse(readFileSync(join(source, "settings.json"), "utf8"))
    : {}
  const keep = ["defaultProvider", "defaultModel", "defaultThinkingLevel"]
  writeFileSync(
    join(dir, "settings.json"),
    JSON.stringify(
      Object.fromEntries(
        keep.flatMap((key) => (key in settings ? [[key, settings[key]]] : []))
      ),
      null,
      2
    )
  )
  return dir
}

/** Start a Smith of its own; returns its URL and a stop function. */
async function startSmith(dataDir, agentDir) {
  const port = await freePort()
  const child = spawn(
    process.execPath,
    [
      join(appDir, "bin/smith.mjs"),
      "serve",
      "--port",
      String(port),
      "--data-dir",
      dataDir,
      "--no-open",
      "--no-pty-host",
    ],
    {
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, PI_CODING_AGENT_DIR: agentDir },
    }
  )
  let log = ""
  child.stdout.on("data", (chunk) => (log += chunk))
  child.stderr.on("data", (chunk) => (log += chunk))
  const url = `http://127.0.0.1:${port}`
  for (let attempt = 0; attempt < 120; attempt += 1) {
    if (child.exitCode !== null) throw new Error(`Smith stopped:\n${log}`)
    const ok = await fetch(`${url}/api/system/health`)
      .then((response) => response.ok)
      .catch(() => false)
    if (ok) break
    await sleep(500)
  }
  return {
    url,
    async stop() {
      child.kill("SIGTERM")
      await new Promise((done) => child.once("exit", done))
    },
  }
}

/** True while the agent of the page works, or a sidebar agent works. */
function busy(page) {
  return page.evaluate(
    () =>
      Boolean(document.querySelector('button[aria-label="Abort"]')) ||
      [...document.querySelectorAll("[data-slot=sidebar] .animate-spin")].some(
        (element) => element.getClientRects().length > 0
      )
  )
}

/** The ID of the first agent of the demo Smith; waits until it exists. */
async function firstAgent(url) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const { agents } = await fetch(`${url}/api/machine/agents`).then((r) =>
      r.json()
    )
    if (agents?.length) return agents.at(-1).id
    await sleep(500)
  }
  throw new Error("The agent did not start.")
}

/** Waits until the demo Smith has `count` agents. */
async function waitForAgents(url, count) {
  for (let attempt = 0; attempt < 600; attempt += 1) {
    const { agents } = await fetch(`${url}/api/machine/agents`).then((r) =>
      r.json()
    )
    if ((agents?.length ?? 0) >= count) return
    await sleep(500)
  }
  throw new Error(`The demo Smith did not get ${count} agents.`)
}

/**
 * Open the first subagent: with the Open button of its line in the
 * conversation, or, when the turn folded it, from the Agent tab.
 */
async function openSubagent(page) {
  const line = page.getByRole("button", { name: "Open", exact: true })
  const row = page.locator('.group\\/row > button[aria-label^="Open "]')
  const target = (await line.first().isVisible()) ? line : row
  await target.first().click()
}

/** Open the Agent tab beside the conversation (desktop). */
async function openAgentTab(page) {
  const tab = page.locator("button[aria-pressed]:visible", {
    hasText: /^Agent/,
  })
  if (!(await tab.count())) {
    await page
      .locator(
        'button:is([aria-label="Open side pane"], [aria-label="Show other panes"]):visible'
      )
      .first()
      .click()
    await page.waitForTimeout(800)
  }
  await tab.first().click()
}

/** Record the screencast of a page into `framesDir`. */
async function startRecording(view, framesDir, t0) {
  mkdirSync(framesDir, { recursive: true })
  const { page } = view
  const cdp = await view.context.newCDPSession(page)
  cdp.on("Page.screencastFrame", async (frame) => {
    const name = join(
      framesDir,
      `f${String(view.frames.length).padStart(5, "0")}.jpg`
    )
    writeFileSync(name, Buffer.from(frame.data, "base64"))
    view.frames.push({ name, t: frame.metadata.timestamp - t0 })
    await cdp
      .send("Page.screencastFrameAck", { sessionId: frame.sessionId })
      .catch(() => {})
  })
  await cdp.send("Page.startScreencast", {
    format: "jpeg",
    quality: 92,
    maxWidth: 2880,
    maxHeight: 1800,
  })
  // A screencast sends frames only when the page changes; this keeps
  // them coming, so the video has no long gaps.
  const tick = setInterval(() => {
    page
      .evaluate(() => (document.body.dataset.tick = String(Date.now())))
      .catch(() => {})
  }, 100)
  view.stopRecording = async () => {
    clearInterval(tick)
    await cdp.send("Page.stopScreencast").catch(() => {})
  }
}

/**
 * Run the demo in a browser: type the prompt, show the subagents, open one,
 * and wait until all work ends. With `framesDir`, record a dark and a light
 * page that do the same steps (`framesDir/<scheme>`). Only the first page
 * sends the prompt; the others open the agent that it made.
 */
async function recordRun(browser, url, project, framesDir, dryDir, errorShot) {
  const schemes =
    framesDir || dryDir ? VIDEO_SCHEMES : VIDEO_SCHEMES.slice(0, 1)
  const views = []
  for (const scheme of schemes) {
    const context = await browser.newContext({ ...VIDEO, colorScheme: scheme })
    views.push({ scheme, context, page: await context.newPage(), frames: [] })
  }
  const [driver, ...followers] = views
  const all = (step) => Promise.all(views.map((view) => step(view.page, view)))
  try {
    await all(async (page) => {
      await page.goto(url)
      await page.waitForSelector("textarea")
      // A new agent in the demo project (the button shows on hover).
      const create = page.locator(
        `button[aria-label="Create an agent in ${project}"]`
      )
      await create.first().click({ force: true })
      await page.mouse.move(900, 300)
      await page.waitForTimeout(2000)
    })
    if (dryDir) {
      await all((page, view) =>
        page.screenshot({ path: join(dryDir, `dry-${view.scheme}.png`) })
      )
      return undefined
    }

    const t0 = Date.now() / 1000
    const marks = {}
    const mark = (name) => {
      marks[name] = Date.now() / 1000 - t0
      console.log(`  ${name} at ${marks[name].toFixed(1)} s`)
    }
    if (framesDir)
      await Promise.all(
        views.map((view) =>
          startRecording(view, join(framesDir, view.scheme), t0)
        )
      )
    await driver.page.waitForTimeout(1500)
    await all(async (page) => {
      await page.click("textarea")
      await page.keyboard.type(PROMPT, { delay: 25 })
    })
    await driver.page.waitForTimeout(700)
    const prompted = driver.page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === "/api/prompt" &&
        response.request().method() === "POST"
    )
    await driver.page.keyboard.press("Enter")
    mark("sent")
    const agentId =
      (await prompted.then((response) => response.json()).catch(() => ({})))
        .agentId ?? (await firstAgent(url))
    // The other pages leave their draft for the agent, in the app (as the
    // Open button of a subagent does), so the page does not load again.
    await Promise.all(
      followers.map(({ page }) =>
        page.evaluate(
          (id) =>
            window.dispatchEvent(
              new CustomEvent("smith:open-agent", { detail: { agentId: id } })
            ),
          agentId
        )
      )
    )
    const parentUrl = `${url}/?agent=${agentId}`
    // The parent and its two subagents. The page can fold the subagent
    // lines into "Worked for" soon after, so do not wait for them there.
    await waitForAgents(url, 3)
    mark("spawned")
    await driver.page.waitForTimeout(3000)
    await all(openAgentTab)
    mark("agent-tab")
    await driver.page.waitForTimeout(5000)
    await all(openSubagent)
    mark("child-open")
    await driver.page.waitForTimeout(8000)
    await all(async (page) => {
      await page.goBack()
      await page.waitForTimeout(1500)
      if (page.url() !== parentUrl) await page.goto(parentUrl)
    })
    mark("parent-back")
    // Done: nothing worked for 6 s in a row.
    let idleSince
    const start = Date.now()
    while (Date.now() - start < 20 * 60_000) {
      await driver.page.waitForTimeout(1000)
      if (await busy(driver.page)) idleSince = undefined
      else if (idleSince === undefined) idleSince = Date.now()
      else if (Date.now() - idleSince > 6000) break
    }
    mark("done")
    await all(async (page) => {
      const jump = page.locator(
        'button[aria-label="Jump to latest message"]:not([disabled])'
      )
      if (await jump.count()) await jump.first().click({ timeout: 2000 })
    })
    await driver.page.waitForTimeout(5000)
    mark("end")
    return {
      agentUrl: parentUrl,
      marks,
      videos: views.map(({ scheme, frames }) => ({ scheme, frames })),
    }
  } catch (error) {
    if (errorShot)
      await all((page, view) =>
        page.screenshot({
          path: errorShot.replace(/\.png$/, `-${view.scheme}.png`),
        })
      ).catch(() => {})
    throw error
  } finally {
    for (const view of views) {
      await view.stopRecording?.()
      await view.context.close()
    }
  }
}

/**
 * Make a video and its poster from the frames. The parent's planning plays
 * at 2× and the wait for the subagents at 4×. Returns the video path and
 * its length in seconds.
 */
function encodeVideo(frames, marks, out, scheme) {
  const speed = (t) => {
    if (marks.sent + 1 < t && t < marks.spawned) return 2
    if (marks["parent-back"] + 1 < t && t < marks.done - 1) return 4
    return 1
  }
  let time = 0
  let poster = 0
  const lines = []
  for (const [index, frame] of frames.entries()) {
    const next = frames[index + 1]
    const duration = next
      ? Math.max(next.t - frame.t, 0.001) / speed(frame.t)
      : 1.5
    if (!poster && frame.t >= marks["agent-tab"] + 3) poster = time
    lines.push(`file '${frame.name}'`, `duration ${duration.toFixed(4)}`)
    time += duration
  }
  lines.push(`file '${frames.at(-1).name}'`)
  const list = join(dirname(frames[0].name), "list.txt")
  writeFileSync(list, `${lines.join("\n")}\n`)
  const base = `smith-child-sessions-demo-${scheme}`
  const video = join(out, `${base}.mp4`)
  run("ffmpeg", [
    "-loglevel",
    "error",
    "-y",
    "-f",
    "concat",
    "-safe",
    "0",
    "-i",
    list,
    "-vf",
    "fps=30,scale=1920:-2:flags=lanczos:out_range=tv,format=yuv420p",
    "-c:v",
    "libx264",
    "-profile:v",
    "high",
    "-preset",
    "slow",
    "-crf",
    "23",
    "-color_range",
    "tv",
    "-an",
    "-movflags",
    "+faststart",
    video,
  ])
  writePoster(video, poster, join(out, `${base}.webp`))
  console.log(
    `  ${scheme} video: ${Math.round(time)} s, poster at ${poster.toFixed(1)} s`
  )
  return { video, length: time }
}

/**
 * review.png: 16 frames of each video, spread over its length, one 4×4
 * grid per video, the grids one above the other.
 */
function writeReview(videos, target) {
  const inputs = videos.flatMap(({ video }) => ["-i", video])
  const grids = videos.map(
    ({ length }, index) =>
      `[${index}:v]fps=${(16 / length).toFixed(5)},scale=640:-2,tile=4x4[g${index}]`
  )
  const stack =
    videos.length > 1
      ? `;${videos.map((_, index) => `[g${index}]`).join("")}vstack=inputs=${videos.length}[out]`
      : ";[g0]null[out]"
  run("ffmpeg", [
    "-loglevel",
    "error",
    "-y",
    ...inputs,
    "-filter_complex",
    `${grids.join(";")}${stack}`,
    "-map",
    "[out]",
    "-frames:v",
    "1",
    target,
  ])
}

/** True if this ffmpeg can write WebP (some builds have no libwebp). */
function ffmpegHasWebp() {
  const encoders = spawnSync("ffmpeg", ["-hide_banner", "-encoders"], {
    encoding: "utf8",
  })
  return encoders.stdout.includes("libwebp")
}

/** Write the frame at `time` of the video as a WebP poster. */
function writePoster(video, time, target) {
  const frame = ["-loglevel", "error", "-y", "-ss", String(time), "-i", video]
  if (ffmpegHasWebp()) {
    run("ffmpeg", [
      ...frame,
      "-frames:v",
      "1",
      "-c:v",
      "libwebp",
      "-quality",
      "80",
      target,
    ])
    return
  }
  // Without libwebp: write a PNG, and let cwebp make the WebP.
  const png = `${target}.png`
  run("ffmpeg", [...frame, "-frames:v", "1", png])
  run("cwebp", ["-quiet", "-q", "80", png, "-o", target])
  rmSync(png)
}

/** Open the folded tool calls of the turn ("Worked for 38s"). */
async function openWorkedFor(page) {
  const toggle = page.getByRole("button", { name: /^Worked for/ })
  if (await toggle.count()) await toggle.first().click()
  await page.waitForTimeout(800)
}

/** Scroll the conversation so the prompt is at the top. */
function scrollToPrompt(page) {
  return page.evaluate(() => {
    for (const element of document.querySelectorAll("*"))
      if (
        element.scrollHeight > element.clientHeight + 50 &&
        getComputedStyle(element).overflowY !== "visible" &&
        element.textContent.includes("own worktree") &&
        element.getClientRects().length
      )
        element.scrollTop = 0
  })
}

/** Desktop: the conversation from the prompt, and the Agent tab. */
async function desktopShot(browser, agentUrl, scheme, path) {
  const context = await browser.newContext({ ...DESKTOP, colorScheme: scheme })
  const page = await context.newPage()
  await page.goto(agentUrl)
  await page.waitForTimeout(4000)
  await openAgentTab(page)
  await openWorkedFor(page)
  await scrollToPrompt(page)
  await page.mouse.move(0, 0)
  await page.waitForTimeout(1000)
  await page.screenshot({ path })
  await context.close()
}

/** Phone: the conversation at the subagent cards. */
async function mobileShot(browser, agentUrl, scheme, path) {
  const context = await browser.newContext({ ...MOBILE, colorScheme: scheme })
  const page = await context.newPage()
  await page.goto(agentUrl)
  await page.waitForTimeout(4000)
  await openWorkedFor(page)
  await page.evaluate(() => {
    const open = [...document.querySelectorAll("button")].find(
      (button) =>
        button.textContent.trim() === "Open" && button.getClientRects().length
    )
    let scroller = open?.parentElement
    while (
      scroller &&
      !(
        scroller.scrollHeight > scroller.clientHeight + 50 &&
        getComputedStyle(scroller).overflowY !== "visible"
      )
    )
      scroller = scroller.parentElement
    if (open && scroller)
      scroller.scrollTop +=
        open.getBoundingClientRect().top -
        scroller.getBoundingClientRect().top -
        140
  })
  await page.waitForTimeout(1000)
  await page.screenshot({ path })
  await context.close()
}

/** Make a PNG smaller with a 256-color palette, as the website uses. */
function compressPng(source, target) {
  run("ffmpeg", [
    "-loglevel",
    "error",
    "-y",
    "-i",
    source,
    "-vf",
    "split[a][b];[a]palettegen=max_colors=256:stats_mode=full[p];[b][p]paletteuse=dither=none",
    target,
  ])
}

/** Copy the files into the website (the README uses them by URL). */
function install(out, names) {
  for (const name of names)
    for (const dir of INSTALL[name])
      copyFileSync(join(out, name), join(repoDir, dir, name))
  console.log("Copied them into the website.")
}

async function main() {
  const options = parseOptions(process.argv.slice(2))
  if (options.installOnly) {
    install(options.out, Object.keys(INSTALL))
    return
  }
  need("ffmpeg")
  need("git")
  if (options.video && !ffmpegHasWebp()) need("cwebp")
  // The real path: on macOS the temporary folder is a symlink
  // (/var -> /private/var), and Smith keys a new agent's draft by the real
  // path of its project. A sidebar project with a symlink in its path
  // does not match it, and the page stays on the draft.
  const root = join(realpathSync(tmpdir()), "smith-demo")
  const project = join(root, "tiny-tasks")
  const dataDir = join(root, "data")
  const raw = join(root, "raw")
  for (const dir of [dataDir, raw, join(root, "frames")])
    rmSync(dir, { recursive: true, force: true })
  mkdirSync(raw, { recursive: true })
  mkdirSync(options.out, { recursive: true })

  if (options.build) {
    console.log("Building the web and the server…")
    run("pnpm", ["build"], { cwd: appDir })
  }
  createDemoProject(project)
  console.log(`Demo project: ${project}`)
  const smith = await startSmith(dataDir, demoAgentDir(join(root, "agent")))
  console.log(`Demo Smith: ${smith.url} (data in ${dataDir})`)
  const browser = await chromium.launch({ executablePath: findChromium() })
  try {
    // The sidebar shows the demo project.
    await fetch(`${smith.url}/api/sidebar-state`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ projects: [project] }),
    })
    if (!options.dry)
      console.log("Running the demo (a real agent works; a few minutes)…")
    const result = await recordRun(
      browser,
      smith.url,
      project,
      options.video && !options.dry ? join(root, "frames") : undefined,
      options.dry ? options.out : undefined,
      join(options.out, "error.png")
    )
    if (!result) {
      console.log(
        `Dry run: see dry-dark.png and dry-light.png in ${options.out}`
      )
      return
    }
    if (options.video) {
      console.log("Making the videos…")
      const videos = result.videos.map(({ scheme, frames }) =>
        encodeVideo(frames, result.marks, options.out, scheme)
      )
      writeReview(videos, join(options.out, "review.png"))
    }
    if (options.screenshots) {
      console.log("Taking the screenshots…")
      const shots = [
        ["smith-workspace.png", desktopShot, "dark"],
        ["smith-workspace-alt.png", desktopShot, "light"],
        ["smith-mobile.png", mobileShot, "dark"],
        ["smith-mobile-alt.png", mobileShot, "light"],
      ]
      for (const [name, shot, scheme] of shots) {
        await shot(browser, result.agentUrl, scheme, join(raw, name))
        compressPng(join(raw, name), join(options.out, name))
      }
    }
  } finally {
    await browser.close()
    await smith.stop()
  }

  const made = Object.keys(INSTALL).filter((name) =>
    name.endsWith(".png") ? options.screenshots : options.video
  )
  console.log(`\nDone. Files in ${options.out}:`)
  for (const name of made) console.log(`  ${name}`)
  if (options.video) console.log("  review.png (frames of the videos)")
  if (options.install) install(options.out, made)
  else console.log("To use them: pnpm media --install-only")
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
})
