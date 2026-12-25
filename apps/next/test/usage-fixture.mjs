// Test-only usage numbers in a disposable copy of the app, instead of a bypass in
// the real plugin. No account, no sign-in and no request to a provider.
import assert from "node:assert/strict"
import {
  cpSync,
  mkdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"

export function usageFixture(root) {
  const src = fileURLToPath(new URL("../", import.meta.url))
  const copy = join(root, "usage-fixture")
  mkdirSync(copy)
  for (const part of ["package.json", "lib", "bin", "plugins"])
    cpSync(join(src, part), join(copy, part), { recursive: true })
  symlinkSync(join(src, "node_modules"), join(copy, "node_modules"), "junction")
  const path = join(copy, "plugins/smith/usage/server.ts")
  let text = readFileSync(path, "utf8")
  for (const [from, to] of [
    // The Models page also gets a provider that has only a page of its own.
    [
      "const page = usagePage(providerType, method)",
      `const page = agents === "new" ? "https://chatgpt.com/settings/usage" : undefined`,
    ],
    ["if (!metered(providerType, method))", "if (!metered)"],
    [
      "runtime.value.host.root(async (own) => {",
      `runtime.value.host.root(async (own) => {
              const hour = 3_600_000
              if (Date.now()) return [
                { label: "5h", used: 32, at: Date.now() + 2.6 * hour, seconds: 18000 },
                { label: "Week", used: 71, at: Date.now() + 77 * hour, seconds: 604800 },
                { label: "Example Large week", used: 18, at: Date.now() + 77 * hour, seconds: 604800, model: "Example Large" },
              ]`,
    ],
  ]) {
    assert.equal(text.split(from).length, 2, from)
    text = text.replace(from, to)
  }
  writeFileSync(path, text)
  return join(copy, "bin/smith.mjs")
}
