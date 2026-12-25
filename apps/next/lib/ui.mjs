import { readFileSync, readdirSync } from "node:fs"
import { findPackageJSON } from "node:module"
import { dirname, join } from "node:path"
import { compile } from "tailwindcss"
import { Scanner } from "@tailwindcss/oxide"
import { buildSync } from "esbuild"

// Only generate utilities for shipped plugin source, never the current project,
// user content, server data or tests. No preflight/reset of Roam's document.
export async function stylesheet(source) {
  const scanner = new Scanner({ sources: [] })
  const files = readdirSync(source, { recursive: true })
    .filter((file) => /\.(ts|tsx)$/.test(file) && !file.endsWith(".test.ts"))
    .sort()
  const classes = scanner.scanFiles(
    files.map((file) => ({
      content: readFileSync(join(source, file), "utf8"),
      extension: file.split(".").at(-1),
    }))
  )
  const theme = readFileSync(
    new URL(import.meta.resolve("tailwindcss/theme.css")),
    "utf8"
  )
  const animations = readFileSync(
    join(
      dirname(findPackageJSON("tw-animate-css", import.meta.url)),
      "dist/tw-animate.css"
    ),
    "utf8"
  )
  const css = ["ui/theme.css", "elanor/controls.css"]
    .map((file) => readFileSync(join(source, file), "utf8"))
    .join("\n")
  const compiler = await compile(`${theme}\n${animations}\n${css}`)
  const output = compiler.build(classes.sort())
  // Tailwind emits only the theme variables actually used. Keep them on our
  // own roots so unrelated panes and the host do not inherit --spacing etc.
  if (
    !output.includes("@scope ([data-smith-ui])") ||
    !output.includes(":root, :host {")
  )
    throw new Error("Review the pinned Smith UI stylesheet scope")
  // Ordinary selectors inside @scope do not include the scope root. Buttons,
  // portal positioners and flex rows use utilities on that root too. Use one
  // zero-specificity compound guard, including the root, on every selector.
  const scoped = output.replace(
    /^@scope \(\[data-smith-ui\]\) \{\n([\s\S]+?)^\}/m,
    (_, body) =>
      body.replace(/^  (\S.*) \{$/gm, (_line, selector) => {
        if (!selector.startsWith(".") && !selector.startsWith(":where("))
          throw new Error("Review Tailwind selector: " + selector)
        return ":where([data-smith-ui], [data-smith-ui] *)" + selector + " {"
      })
  )
  if (scoped === output) throw new Error("Failed to scope Smith utilities")
  return scoped
    .replace(":root, :host {", "[data-smith-ui], [data-smith-control] {")
    .replaceAll("--tw-", "--smith-tw-")
    .replace(
      "*, ::before, ::after, ::backdrop {",
      ":where([data-smith-ui],[data-smith-ui] *,[data-smith-control],[data-smith-control] *), [data-smith-ui] ::before, [data-smith-ui] ::after {"
    )
    .replace(/(@keyframes |: )(spin|enter|exit)(?=\s|;)/g, "$1smith-$2")
}

const bundled = ["icons", "utils", "file-types"]
// Source TSX and Base UI imports go through Roam unchanged. Bundle only the
// handful of npm helpers that are not in the page's shared module registry.
export async function webAssets(source) {
  const assets = new Map([
    ["ui/generated.css", Buffer.from(await stylesheet(source))],
  ])
  const ui = join(source, "ui")
  const result = buildSync({
    entryPoints: bundled.map((name) => join(ui, `${name}.ts`)),
    bundle: true,
    write: false,
    platform: "browser",
    format: "esm",
    outdir: ui,
    external: ["react", "react-dom"],
    minify: true,
    legalComments: "inline",
    metafile: true,
  })
  for (const info of Object.values(result.metafile.outputs))
    for (const item of info.imports)
      if (!["react", "react/jsx-runtime"].includes(item.path))
        throw new Error(`Unexpected Smith UI dependency: ${item.path}`)
  for (const file of result.outputFiles) {
    const name = bundled.find((each) => file.path === join(ui, `${each}.js`))
    if (!name) throw new Error("Unexpected Smith UI asset")
    assets.set(`ui/${name}.ts`, file.contents)
  }
  return assets
}
