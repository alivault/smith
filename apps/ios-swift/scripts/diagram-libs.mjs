#!/usr/bin/env node
/**
 * Copy the web's diagram libraries into the app, so the app draws Mermaid
 * diagrams and Vega-Lite charts with the same versions as the web (the
 * `show` tool and ```mermaid blocks). The app runs them in a hidden web
 * view (`Smith/Views/Diagrams.swift`), offline.
 *
 *   pnpm install   # one time, from the repo root
 *   node apps/ios-swift/scripts/diagram-libs.mjs
 *
 * - The source: `apps/smith/node_modules` (the web's pinned versions).
 * - It writes the minified builds to `Smith/Resources/Diagrams/` and the
 *   versions and licenses to `NOTICE`. Run it again when the web updates
 *   mermaid, vega, vega-lite, or vega-embed.
 */
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const here = dirname(fileURLToPath(import.meta.url))
const app = resolve(here, "..")
const modules = resolve(app, "../smith/node_modules")
const target = join(app, "Smith/Resources/Diagrams")
mkdirSync(target, { recursive: true })

const libraries = [
  ["mermaid", "dist/mermaid.min.js", "LICENSE"],
  ["vega", "build/vega.min.js", "LICENSE"],
  ["vega-lite", "build/vega-lite.min.js", "LICENSE"],
  ["vega-embed", "build/vega-embed.min.js", "LICENSE"],
]

const notices = []
for (const [name, file, license] of libraries) {
  const folder = join(modules, name)
  const { version, homepage } = JSON.parse(
    readFileSync(join(folder, "package.json"), "utf8")
  )
  copyFileSync(join(folder, file), join(target, file.split("/").pop()))
  notices.push(
    `${name} ${version} (${homepage}), in Smith/Resources/Diagrams by scripts/diagram-libs.mjs. Its license:\n\n${readFileSync(join(folder, license), "utf8").trim()}`
  )
  console.log(`${name} ${version}`)
}

// NOTICE: keep the part before the diagram libraries, then write theirs.
const noticePath = join(app, "NOTICE")
const marker = "\n\n--- Diagram libraries ---\n\n"
const notice = readFileSync(noticePath, "utf8")
const head = notice.includes(marker)
  ? notice.slice(0, notice.indexOf(marker))
  : notice.trimEnd()
writeFileSync(noticePath, `${head}${marker}${notices.join("\n\n---\n\n")}\n`)
