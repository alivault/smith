#!/usr/bin/env node
/**
 * Build the extension into `dist/`: the scripts (esbuild), the pages, the
 * manifest (with the version of package.json), and the icons. Load `dist`
 * in chrome://extensions with "Load unpacked".
 */
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

import { build } from "esbuild"

const root = dirname(fileURLToPath(import.meta.url))
const dist = join(root, "dist")
const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"))

rmSync(dist, { recursive: true, force: true })
mkdirSync(dist, { recursive: true })
await build({
  entryPoints: ["background", "popup", "options"].map((name) =>
    join(root, "src", `${name}.ts`)
  ),
  outdir: dist,
  bundle: true,
  format: "esm",
  target: "chrome125",
  logLevel: "warning",
})
for (const file of ["popup.html", "options.html", "style.css"])
  cpSync(join(root, "static", file), join(dist, file))
const manifest = JSON.parse(
  readFileSync(join(root, "static", "manifest.json"), "utf8")
)
writeFileSync(
  join(dist, "manifest.json"),
  `${JSON.stringify({ ...manifest, version }, null, 2)}\n`
)
cpSync(join(root, "icons"), join(dist, "icons"), { recursive: true })
cpSync(join(root, "NOTICE"), join(dist, "NOTICE"))
console.log(`Built the Smith extension ${version} in ${dist}`)
