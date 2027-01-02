#!/usr/bin/env node
import { spawnSync } from "node:child_process"
import {
  copyFileSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

import {
  FILM_ENDINGS,
  composeFilm,
  encodeFilm,
  pictureOf,
  webpOf,
} from "./tour/film.mjs"
import { renderLooks } from "./tour/looks.mjs"
import { BROWSER_ARGS, recordTour } from "./tour/record.mjs"
import { STILLS } from "./tour/stills.mjs"

const HELP = `Record the video and the screenshots of the website and the README.

  pnpm media                   Record all of it into the output folder
  pnpm media --install         Record, then copy into the website
  pnpm media --install-only    Copy the last recording into the website
  pnpm media --stills          Only the pictures of the features (add --install)
  pnpm media --dry             Play the tour once at full speed, one picture per scene

Options:
  --scheme dark|light   Only one color scheme
  --out DIR             The output folder
  --no-build            Use the build that is there

The tour runs a demo Smith with a scripted model. It needs no account.
It runs five times slower than the video, so each frame is a real one.
Look at the result before you install it.`

const SLOW = 5
const SCHEMES = ["dark", "light"]
const LAST_CHAPTER = "Done"
const APP_PICTURE = "smith-app.webp"
const COVER_CURSOR = "drawbox=x=4050:y=0:w=126:h=30:color=0x0a0a0a:t=fill"
const APP_FILTER = `crop=4176:2556:144:144,${COVER_CURSOR},scale=2000:-2`
const NAMES = {
  dark: { workspace: "smith-workspace", phone: "smith-mobile" },
  light: { workspace: "smith-workspace-alt", phone: "smith-mobile-alt" },
}

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), "../..")
const siteDir = resolve(appDir, "../website/site")
const require = createRequire(join(appDir, "server/package.json"))
const { chromium } = require("playwright-core")

function readOptions(argv) {
  const has = (flag) => argv.includes(flag)
  const value = (flag) => (has(flag) ? argv[argv.indexOf(flag) + 1] : undefined)
  if (has("--help")) {
    console.log(HELP)
    process.exit(0)
  }
  const scheme = value("--scheme")
  return {
    schemes: scheme ? [scheme] : SCHEMES,
    out: resolve(value("--out") ?? join(tmpdir(), "smith-media")),
    install: has("--install"),
    installOnly: has("--install-only"),
    dry: has("--dry"),
    stills: has("--stills"),
    build: !has("--no-build"),
  }
}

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

function readTimes(out) {
  try {
    return JSON.parse(readFileSync(join(out, "smith-tour.json"), "utf8"))
  } catch {
    return {}
  }
}

async function makeMedia(browser, scheme, { out, dry }) {
  const work = join(out, `work-${scheme}`)
  const looksDir = join(out, "looks")
  await renderLooks(browser, looksDir)
  const tour = await recordTour({
    browser,
    dir: work,
    scheme,
    slow: dry ? 1 : SLOW,
    looksDir,
    still: dry,
  })
  if (dry) return
  const master = join(out, `master-${scheme}.mp4`)
  const target = join(out, `smith-tour-${scheme}`)
  const names = NAMES[scheme]
  console.log(`${scheme}: the film`)
  await composeFilm(tour, master)
  await encodeFilm(master, target)
  await webpOf(master, `${target}.webp`)
  await pictureOf(
    tour,
    tour.marks.workspace,
    join(out, `${names.workspace}.webp`)
  )
  if (scheme === "dark")
    await pictureOf(tour, tour.marks.app, join(out, APP_PICTURE), APP_FILTER)
  await webpOf(tour.phone, join(out, `${names.phone}.webp`))
  const times = readTimes(out)
  times[scheme] = tour.chapters
    .filter(({ title }) => title !== LAST_CHAPTER)
    .map(({ at }) => Number((at / 1000).toFixed(2)))
  writeFileSync(join(out, "smith-tour.json"), JSON.stringify(times))
  rmSync(work, { recursive: true, force: true })
}

async function makeStills(browser, { out }) {
  const looksDir = join(out, "looks")
  const work = join(out, "work-stills")
  await renderLooks(browser, looksDir)
  await recordTour({
    browser,
    dir: work,
    scheme: "dark",
    slow: 1,
    looksDir,
    still: true,
    stills: out,
  })
  rmSync(work, { recursive: true, force: true })
}

function install({ out, stills }) {
  const copy = (name, dir) =>
    copyFileSync(join(out, name), join(siteDir, dir, name))
  if (stills) {
    for (const name of STILLS) copy(name, "screenshots")
    return console.log("Copied into the website.")
  }
  copy("smith-tour.json", "videos")
  copy(APP_PICTURE, "screenshots")
  for (const scheme of SCHEMES) {
    for (const ending of [...FILM_ENDINGS, "webp"])
      copy(`smith-tour-${scheme}.${ending}`, "videos")
    copy(`${NAMES[scheme].workspace}.webp`, "screenshots")
    copy(`${NAMES[scheme].phone}.webp`, "screenshots")
  }
  console.log("Copied into the website. Now run: pnpm og-image")
}

const options = readOptions(process.argv.slice(2))
for (const command of ["ffmpeg", "cwebp", "git"])
  if (spawnSync("sh", ["-c", `command -v ${command}`]).status !== 0) {
    console.error(`${command} is missing. Install it and try again.`)
    process.exit(1)
  }
if (!options.installOnly) {
  mkdirSync(options.out, { recursive: true })
  if (options.build) {
    const built = spawnSync("pnpm", ["build"], {
      cwd: appDir,
      stdio: "inherit",
    })
    if (built.status !== 0) process.exit(1)
  }
  const browser = await chromium.launch({
    executablePath: findChromium(),
    args: BROWSER_ARGS,
  })
  try {
    if (options.stills) await makeStills(browser, options)
    else
      for (const scheme of options.schemes)
        await makeMedia(browser, scheme, options)
  } finally {
    await browser.close()
  }
  console.log(`Ready in ${options.out}`)
}
if (options.install || options.installOnly) install(options)
