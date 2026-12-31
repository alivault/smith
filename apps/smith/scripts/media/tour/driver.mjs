import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

import { sleep } from "./demo.mjs"

const here = dirname(fileURLToPath(import.meta.url))
const FRAME_MS = 1000 / 120

const between = (from, to, part) => from + (to - from) * part
const ease = (part) => part ** 3 * (part * (6 * part - 15) + 10)

export function pageScript(clock, cursor) {
  const source = readFileSync(join(here, "page.js"), "utf8")
  return source.replace("TOUR)", `${JSON.stringify({ ...clock, cursor })})`)
}

export function createDriver(page, { slow, now }) {
  const at = { x: 760, y: 560 }
  const camera = []
  const chapters = []
  const marks = {}

  const wait = (ms) => sleep(ms * slow)

  async function put(x, y, shape) {
    at.x = x
    at.y = y
    await Promise.all([
      page.mouse.move(x, y),
      page.evaluate(
        ([x, y, shape]) => window.tourCursor.move(x, y, shape),
        [x, y, shape]
      ),
    ])
  }

  async function glide(x, y, { ms, bend = 0.08, shape } = {}) {
    const from = { ...at }
    const [dx, dy] = [x - from.x, y - from.y]
    const far = Math.hypot(dx, dy)
    const time = ms ?? Math.min(900, 280 + far * 0.75)
    const side = dx >= 0 ? -1 : 1
    const middle = {
      x: from.x + dx / 2 - dy * bend * side,
      y: from.y + dy / 2 + dx * bend * side,
    }
    const began = now()
    for (;;) {
      const part = Math.min(1, (now() - began) / time)
      const t = ease(part)
      const curve = (a, b, c) => between(between(a, b, t), between(b, c, t), t)
      await put(curve(from.x, middle.x, x), curve(from.y, middle.y, y), shape)
      if (part === 1) return
      await sleep(Math.max(0, FRAME_MS * slow - 4))
    }
  }

  async function pointOf(target, { dx = 0.5, dy = 0.5 } = {}) {
    if (Array.isArray(target)) return target
    await target.waitFor({ timeout: 20_000 * slow })
    const box = await target.boundingBox()
    if (!box) throw new Error(`No box for ${target}`)
    return [box.x + box.width * dx, box.y + box.height * dy]
  }

  async function move(target, options = {}) {
    const [x, y] = await pointOf(target, options)
    await glide(x, y, options)
  }

  async function press(down) {
    await Promise.all([
      down ? page.mouse.down() : page.mouse.up(),
      page.evaluate((down) => window.tourCursor.press(down), down),
    ])
  }

  async function click(target, options = {}) {
    await move(target, options)
    await wait(options.rest ?? 130)
    await press(true)
    await wait(90)
    await press(false)
  }

  async function drag(from, to, options = {}) {
    await move(from, options.from)
    await wait(180)
    await press(true)
    await wait(120)
    const points = Array.isArray(to[0]) ? to : [to]
    for (const point of points) {
      await glide(...point, { bend: 0.03, ...options })
      await wait(options.hold ?? 60)
    }
    await press(false)
  }

  async function type(text, ms = 26) {
    let index = 0
    for (const letter of text) {
      await page.keyboard.insertText(letter)
      index += 1
      const pause = /[.,:?!]/.test(letter) ? 3.2 : letter === " " ? 1.3 : 1
      await wait(ms * pause * (0.75 + ((index * 7) % 5) / 8))
    }
  }

  return {
    page,
    wait,
    put,
    move,
    click,
    drag,
    type,
    pointOf,
    place: () => ({ ...at }),
    chapter: (title) => chapters.push({ title, at: now() }),
    look: (zoom, x = 0.5, y = 0.5, ms = 900) =>
      camera.push({ at: now(), zoom, x, y, ms }),
    mark: (name) => (marks[name] = now()),
    still: async () => {},
    marks,
    camera,
    chapters,
  }
}
