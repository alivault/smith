import { createRequire, isBuiltin } from "node:module"
import { join } from "node:path"

// The managed plugin lives outside the npm installation. Prebundle only its
// server-side dependencies, never the host interfaces. The plugin loader has
// no CommonJS filesystem resolver. Supply static imports for Node builtins
// only, and let optional packages handle their absence as in a clean install.
export function library(source, entry) {
  const { buildSync } = createRequire(import.meta.url)("esbuild")
  const result = buildSync({
    entryPoints: [join(source, entry)],
    platform: "node",
    target: "node26",
    format: "esm",
    bundle: true,
    write: false,
    metafile: true,
    legalComments: "inline",
  })
  const modules = [
    ...new Set(
      Object.values(result.metafile.outputs).flatMap((out) =>
        out.imports.map((i) => i.path)
      )
    ),
  ].filter(isBuiltin)
  const imports = modules.map(
    (id, index) =>
      `import builtin${index} from ${JSON.stringify("node:" + id.replace(/^node:/, ""))};`
  )
  const cases = modules.map(
    (id, index) => `case ${JSON.stringify(id)}:return builtin${index};`
  )
  return Buffer.from(
    `${imports.join("\n")}\nfunction require(id){switch(id){${cases.join("\n")}default: throw new Error('Module unavailable')}}\n${result.outputFiles[0].text}`
  )
}
