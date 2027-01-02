#!/usr/bin/env node
import { execFileSync } from "node:child_process"
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const VERSION = "1.90.0"
const root = join(dirname(fileURLToPath(import.meta.url)), "..")
const output = join(root, "Smith/Assets.xcassets/Lucide")
const table = join(root, "Smith/Support/Icons.swift")

const args = process.argv.slice(2)
let lucide = null
const extra = []
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--lucide") lucide = args[++i]
  else extra.push(args[i])
}

if (!lucide) {
  const cache = join(tmpdir(), `lucide-static-${VERSION}`)
  if (!existsSync(join(cache, "package/font/lucide.svg"))) {
    mkdirSync(cache, { recursive: true })
    const file = execFileSync(
      "npm",
      ["pack", `lucide-static@${VERSION}`, "--silent"],
      {
        cwd: cache,
        encoding: "utf8",
      }
    ).trim()
    execFileSync("tar", ["xzf", file], { cwd: cache })
  }
  lucide = join(cache, "package")
}

const names = new Set(extra)
if (existsSync(table)) {
  for (const match of readFileSync(table, "utf8").matchAll(
    /"lucide\.([a-z0-9-]+(?:\.fill)?)"/g
  )) {
    names.add(match[1])
  }
}
if (names.size === 0) {
  console.error("No icon names: add them to Icons.swift or the command line.")
  process.exit(1)
}

const font = readFileSync(join(lucide, "font/lucide.svg"), "utf8")
const glyphs = new Map()
for (const match of font.matchAll(
  /<glyph\s+glyph-name="([^"]+)"[^>]*?\sd="([^"]*)"/g
)) {
  glyphs.set(match[1], match[2])
}

const SCALE = 0.1
const CAP = 70.459
const TOP = -(CAP / 2 + 50)
const number = (value) => String(Math.round(value * 1000) / 1000)

function transform(d) {
  const tokens = d.match(/[MLCZmlcz]|-?\d*\.?\d+(?:e-?\d+)?/g) ?? []
  let out = ""
  let command = ""
  let pair = []
  let open = false
  for (const token of tokens) {
    if (/^[A-Za-z]$/.test(token)) {
      if (!/^[MLCZ]$/.test(token))
        throw new Error(`unexpected command ${token}`)
      if (token === "M" && open) out += "Z"
      command = token
      if (token === "Z") {
        out += "Z"
        open = false
      } else {
        out += token
        open = true
      }
      pair = []
      continue
    }
    pair.push(Number(token))
    if (pair.length === 2) {
      const [x, y] = pair
      out += `${number(x * SCALE)} ${number(TOP + (1000 - y) * SCALE)} `
      pair = []
    }
  }
  if (open) out += "Z"
  return out.replace(/ ([A-Z])/g, "$1").trim()
}

function filled(path) {
  const contours = path.split(/(?=M)/).filter(Boolean)
  const areas = contours.map((contour) => {
    const points = (contour.match(/-?\d*\.?\d+/g) ?? []).map(Number)
    let area = 0
    for (let i = 0; i + 3 < points.length; i += 2) {
      area += points[i] * points[i + 3] - points[i + 2] * points[i + 1]
    }
    return area
  })
  const largest = areas.reduce((a, b) => (Math.abs(b) > Math.abs(a) ? b : a), 0)
  return contours
    .filter((_, i) => Math.sign(areas[i]) === Math.sign(largest))
    .join("")
}

function trimmed(path) {
  const xs = []
  path.replace(/(-?\d*\.?\d+) (-?\d*\.?\d+)/g, (_, x) => xs.push(Number(x)))
  const left = Math.min(...xs)
  const width = Math.max(...xs) - left
  const moved = path.replace(
    /(-?\d*\.?\d+) (-?\d*\.?\d+)/g,
    (_, x, y) => `${number(Number(x) - left)} ${y}`
  )
  return { path: moved, width }
}

function template(full) {
  const { path, width } = trimmed(full)
  const guide = 'style="fill:none;stroke:#27AAE1;opacity:1;stroke-width:0.5;"'
  const variants = [
    ["Ultralight-S", 560],
    ["Regular-S", 1391],
    ["Black-S", 2852],
  ]
  const margins = variants
    .map(
      ([id, x]) =>
        `  <line id="left-margin-${id}" ${guide} x1="${x}" x2="${x}" y1="600.785" y2="720.121"/>\n` +
        `  <line id="right-margin-${id}" ${guide} x1="${number(x + width)}" x2="${number(x + width)}" y1="600.785" y2="720.121"/>`
    )
    .join("\n")
  const symbols = variants
    .map(
      ([id, x]) =>
        `  <g id="${id}" transform="matrix(1 0 0 1 ${x} 696)">\n` +
        `   <path class="monochrome-0 multicolor-0:tintColor hierarchical-0:primary" d="${path}"/>\n` +
        `  </g>`
    )
    .join("\n")
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">
<!-- Lucide (https://lucide.dev), lucide-static ${VERSION}, ISC. Made by scripts/lucide-symbols.mjs. -->
<svg version="1.1" xmlns="http://www.w3.org/2000/svg" width="3300" height="2200">
 <g id="Notes">
  <rect height="2200" id="artboard" style="fill:white;opacity:1" width="3300" x="0" y="0"/>
  <text id="template-version" style="stroke:none;fill:black;font-family:sans-serif;font-size:13;" transform="matrix(1 0 0 1 3036 1933)">Template v.3.0</text>
 </g>
 <g id="Guides">
  <line id="Baseline-S" ${guide} x1="263" x2="3036" y1="696" y2="696"/>
  <line id="Capline-S" ${guide} x1="263" x2="3036" y1="625.541" y2="625.541"/>
  <line id="Baseline-M" ${guide} x1="263" x2="3036" y1="1126" y2="1126"/>
  <line id="Capline-M" ${guide} x1="263" x2="3036" y1="1055.54" y2="1055.54"/>
  <line id="Baseline-L" ${guide} x1="263" x2="3036" y1="1556" y2="1556"/>
  <line id="Capline-L" ${guide} x1="263" x2="3036" y1="1485.54" y2="1485.54"/>
${margins}
 </g>
 <g id="Symbols">
${symbols}
 </g>
</svg>
`
}

mkdirSync(output, { recursive: true })
writeFileSync(
  join(output, "Contents.json"),
  JSON.stringify({ info: { author: "xcode", version: 1 } }, null, 2) + "\n"
)
const missing = []
for (const name of [...names].sort()) {
  const fill = name.endsWith(".fill")
  const d = glyphs.get(fill ? name.slice(0, -5) : name)
  if (!d) {
    missing.push(name)
    continue
  }
  const folder = join(output, `lucide.${name}.symbolset`)
  mkdirSync(folder, { recursive: true })
  writeFileSync(
    join(folder, `lucide.${name}.svg`),
    template(fill ? filled(transform(d)) : transform(d))
  )
  writeFileSync(
    join(folder, "Contents.json"),
    JSON.stringify(
      {
        info: { author: "xcode", version: 1 },
        symbols: [{ filename: `lucide.${name}.svg`, idiom: "universal" }],
      },
      null,
      2
    ) + "\n"
  )
}
let removed = 0
for (const entry of readdirSync(output)) {
  const match = entry.match(/^lucide\.(.+)\.symbolset$/)
  if (match && !names.has(match[1])) {
    execFileSync("trash", [join(output, entry)])
    removed++
  }
}
console.log(
  `${names.size - missing.length} symbols in ${output}` +
    (removed ? `, ${removed} removed` : "")
)
if (missing.length) {
  console.error(`Not in Lucide ${VERSION}: ${missing.join(", ")}`)
  process.exit(1)
}
