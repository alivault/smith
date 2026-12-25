import { createRequire, findPackageJSON } from "node:module"
import { realpathSync } from "node:fs"
import { test } from "node:test"
import assert from "node:assert/strict"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { mkdtempSync, rmSync, readFileSync, appendFileSync } from "node:fs"
import { prepare } from "../lib/launcher.mjs"

test("native plugin receives deterministic scoped CSS and only web helpers, never a second React", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "smith-next-ui-"))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const run = () => prepare({ action: "start", dir })
  await run()
  const root = join(dir, "plugins/smith")
  const read = (path) => readFileSync(join(root, path), "utf8")
  const stamp = read(".smith-next")
  const css = read("ui/generated.css")
  assert.match(
    css,
    /:where\(\[data-smith-ui\], \[data-smith-ui\] \*\)\.size-8 \{/
  )
  assert.match(css, /var\(--smith-primary\)/)
  assert.doesNotMatch(
    css,
    /^\s*(?:\*[, ]|:root|\.flex \{|@tailwind|@scope|@import)/m
  )
  // Controls the host's own screens use sit in a layer, below those screens' CSS.
  const layer = css.slice(css.indexOf("@layer smith-controls {"))
  assert.match(layer, /\[data-smith-control="button"\]/)
  assert.doesNotMatch(css, /@apply/)
  assert.match(css, /\[data-smith-ui\], \[data-smith-control\] \{/)
  assert.match(read("ui/button.tsx"), /@base-ui\/react\/button/)
  assert.match(read("ui/icons.ts"), /from[ ]?["']react["']/)
  assert.doesNotMatch(
    read("ui/utils.ts"),
    /from ["'](?:clsx|tailwind-merge|class-variance-authority)["']/
  )
  await run()
  assert.equal(read(".smith-next"), stamp)
  appendFileSync(join(root, "ui/generated.css"), "/* user edit */")
  await assert.rejects(run(), /unmanaged or edited/)
})

// A loose peer (Lucide) can cause npm to hoist a newer React patch than
// react-dom expects. In that case even the first-login screen fails (#527).
test("npm peer resolution is pinned to the runtime React pair", () => {
  const own = JSON.parse(
    readFileSync(new URL("../package.json", import.meta.url))
  )
  const host = JSON.parse(
    readFileSync(findPackageJSON("@earendil-works/pi-roam", import.meta.url))
  )
  for (const dep of ["react", "react-dom"])
    assert.equal(own.dependencies[dep], host.dependencies[dep])
  const manifest = (name, base = import.meta.url) =>
    realpathSync(findPackageJSON(name, base))
  const react = manifest("react", manifest("@earendil-works/pi-roam"))
  for (const name of ["react-dom", "@base-ui/react", "lucide-react"])
    assert.equal(manifest("react", manifest(name)), react)
})

test("the runtime parser renders emphasis in Latin and CJK prose without interpreting code", async () => {
  const roam = realpathSync(
    findPackageJSON("@earendil-works/pi-roam", import.meta.url)
  )
  const markdown = realpathSync(
    findPackageJSON("@earendil-works/elanor-markdown", roam)
  )
  const { parse } = await import(
    createRequire(markdown).resolve("@earendil-works/elanor-markdown/core")
  )
  const types = (text) => parse(text)[0].children.map((node) => node.type)
  assert.deepEqual(types("**Grid layout** and *cards*"), [
    "strong",
    "text",
    "emphasis",
  ])
  assert.deepEqual(types("**重要。**然后"), ["strong", "text"])
  assert.deepEqual(types("`**Grid layout**`"), ["inlineCode"])
})
