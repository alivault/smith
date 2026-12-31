import { spawn } from "node:child_process"
import { once } from "node:events"
import { readFileSync, rmSync } from "node:fs"

const FPS = 60

const number = (value) => Number(value.toFixed(5))

function cameraPath(camera) {
  const path = [{ at: 0, ms: 1, zoom: 1, x: 0, y: 0 }]
  for (const { at, ms, zoom, x, y } of camera) {
    const room = 1 - 1 / zoom
    const limit = (value) => Math.min(room, Math.max(0, value))
    path.push({
      at,
      ms,
      zoom,
      x: zoom === 1 ? undefined : limit(x - 0.5 / zoom),
      y: zoom === 1 ? undefined : limit(y - 0.5 / zoom),
    })
  }
  for (const [index, stop] of path.entries()) {
    const before = path[index - 1]
    stop.size = 1 / stop.zoom
    if (stop.x === undefined) Object.assign(stop, { x: 0, y: 0 })
    stop.from = before
      ? { size: before.size, x: before.x, y: before.y }
      : { size: 1, x: 0, y: 0 }
  }
  return path
}

function expression(path, key) {
  const time = `(on/${FPS})`
  return path.reduce((before, stop) => {
    const began = number(stop.at / 1000)
    const long = number(stop.ms / 1000)
    const part = `min(1,max(0,(${time}-${began})/${long}))`
    const eased = `(${part}*${part}*(3-2*${part}))`
    const from = number(stop.from[key])
    const to = number(stop[key])
    const value =
      from === to ? `${to}` : `(${from}+${number(to - from)}*${eased})`
    return before ? `if(lt(${time},${began}),${before},${value})` : value
  }, "")
}

function cameraFilter(camera) {
  const path = cameraPath(camera)
  const [x, y, size] = ["x", "y", "size"].map((key) => expression(path, key))
  const corners = {
    x0: `W*(${x})`,
    y0: `H*(${y})`,
    x1: `W*((${x})+(${size}))`,
    y1: `H*(${y})`,
    x2: `W*(${x})`,
    y2: `H*((${y})+(${size}))`,
    x3: `W*((${x})+(${size}))`,
    y3: `H*((${y})+(${size}))`,
  }
  const values = Object.entries(corners).map(([k, v]) => `${k}='${v}'`)
  return `perspective=${values.join(":")}:sense=source:interpolation=cubic:eval=frame`
}

function ffmpeg(args, input = "ignore") {
  return spawn("ffmpeg", ["-loglevel", "error", "-y", ...args], {
    stdio: [input, "inherit", "inherit"],
  })
}

async function ended(child) {
  const [code] = await once(child, "exit")
  if (code !== 0) throw new Error(`${child.spawnfile} failed (${code})`)
}

const words = (line) => line.split(" ")

export async function composeFilm({ frames, camera, length }, master) {
  const child = ffmpeg(
    [
      ...words(`-f image2pipe -framerate ${FPS} -c:v mjpeg -i -`),
      "-vf",
      `${cameraFilter(camera)},scale=2304:1440:flags=lanczos`,
      ...words("-c:v libx264 -preset veryfast -crf 8 -pix_fmt yuv420p"),
      master,
    ],
    "pipe"
  )
  const done = ended(child)
  const total = Math.floor((length / 1000) * FPS)
  let index = 0
  let open
  for (let frame = 0; frame < total; frame += 1) {
    const time = (frame * 1000) / FPS
    while (index + 1 < frames.length && frames[index + 1].at <= time) index += 1
    if (open?.index !== index)
      open = { index, data: readFileSync(frames[index].name) }
    if (!child.stdin.write(open.data)) await once(child.stdin, "drain")
  }
  child.stdin.end()
  await done
}

const ENCODINGS = {
  "hevc.mp4":
    "-c:v libx265 -preset medium -crf 25 -pix_fmt yuv420p -tag:v hvc1 -x265-params log-level=1",
  mp4: "-vf scale=1728:1080:flags=lanczos -c:v libx264 -preset slow -crf 24 -profile:v high -pix_fmt yuv420p",
  "small.mp4":
    "-vf scale=1152:720:flags=lanczos -c:v libx264 -preset slow -crf 25 -profile:v high -pix_fmt yuv420p",
}

export const FILM_ENDINGS = Object.keys(ENCODINGS)

export async function encodeFilm(master, target) {
  for (const [ending, options] of Object.entries(ENCODINGS))
    await ended(
      ffmpeg([
        "-i",
        master,
        "-an",
        ...words(options),
        ...words("-movflags +faststart"),
        `${target}.${ending}`,
      ])
    )
}

export async function webpOf(source, target, filter = []) {
  const picture = `${target}.png`
  await ended(ffmpeg(["-i", source, "-frames:v", "1", ...filter, picture]))
  await ended(
    spawn("cwebp", ["-quiet", "-q", "90", picture, "-o", target], {
      stdio: "inherit",
    })
  )
  rmSync(picture)
}

export function pictureOf({ frames }, at, target, filter = "scale=2880:-2") {
  const { name } = frames.findLast((frame) => frame.at <= at)
  return webpOf(name, target, ["-vf", `${filter}:flags=lanczos`])
}
