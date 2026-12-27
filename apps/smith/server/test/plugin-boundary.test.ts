import assert from "node:assert/strict"
import { readdir, readFile } from "node:fs/promises"
import { dirname, join, relative, resolve } from "node:path"
import { test } from "node:test"

const sourceRoot = join(import.meta.dirname, "..", "src")
const builtinRoot = join(sourceRoot, "plugins", "builtin")

async function files(dir: string): Promise<Array<string>> {
  const result: Array<string> = []
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) result.push(...(await files(path)))
    else if (entry.name.endsWith(".ts")) result.push(path)
  }
  return result
}

function importsOf(source: string) {
  const result: Array<string> = []
  const pattern =
    /\bfrom\s+["']([^"']+)["']|\bimport\s+["']([^"']+)["']|\bimport\s*\(\s*["']([^"']+)["']/g
  for (const match of source.matchAll(pattern))
    result.push(match[1] ?? match[2] ?? match[3]!)
  return result
}

void test("built-in plugins import only through the plugin boundary", async () => {
  const pluginFiles = await files(builtinRoot)
  assert.ok(pluginFiles.length > 0)
  for (const file of pluginFiles) {
    const source = await readFile(file, "utf8")
    for (const specifier of importsOf(source)) {
      if (!specifier.startsWith(".")) continue
      const target = relative(sourceRoot, resolve(dirname(file), specifier))
      assert.ok(
        target.startsWith("plugins/"),
        `${relative(sourceRoot, file)} imports outside the plugin layer: ${specifier}`
      )
      assert.ok(
        target !== "plugins/host.ts" && target !== "plugins/index.ts",
        `${relative(sourceRoot, file)} imports the plugin host internals: ${specifier}`
      )
    }
  }
})
