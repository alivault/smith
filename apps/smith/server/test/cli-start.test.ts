/**
 * The CLI starts fast: a command that does not serve loads only its own
 * chunks of the build (see build.mjs and the import() calls in
 * src/main.ts), and no package of the server, such as the agent runtime.
 */
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { resolve } from "node:path"
import { test } from "node:test"

import { tempDir } from "./support.ts"

const SCRIPT = resolve("dist/smith-server.mjs")
const LAUNCHER = resolve("../bin/smith.mjs")

/** A module hook that writes each package import to stderr. */
const HOOK = `data:text/javascript,${encodeURIComponent(`
import { registerHooks } from "node:module"
registerHooks({
  resolve(specifier, context, next) {
    if (!specifier.startsWith("node:") && !/^[./]/.test(specifier) && !specifier.startsWith("file:"))
      process.stderr.write("PACKAGE " + specifier + "\\n")
    return next(specifier, context)
  },
})
`)}`

function packagesOf(script: string, args: string[]) {
  const result = spawnSync(
    process.execPath,
    ["--import", HOOK, script, ...args],
    { encoding: "utf8", env: { ...process.env, SMITH_URL: "" } }
  )
  return {
    status: result.status,
    packages: [...result.stderr.matchAll(/^PACKAGE (.+)$/gm)].map(
      (match) => match[1]
    ),
    output: result.stdout + result.stderr,
  }
}

void test("CLI commands that do not serve load no server package", async () => {
  const data = await tempDir("smith-cli-start-")
  for (const [script, args] of [
    [SCRIPT, ["--version"]],
    [SCRIPT, ["project", "--help"]],
    [SCRIPT, ["agent", "--help"]],
    [SCRIPT, ["status", "--data-dir", data]],
    [SCRIPT, ["channel", "--data-dir", data]],
    [SCRIPT, ["mcp", "--data-dir", data]],
    [LAUNCHER, ["project", "list", "--data-dir", data]],
    [LAUNCHER, ["agent", "list", "--data-dir", data]],
  ] as const) {
    const run = packagesOf(script, [...args])
    assert.deepEqual(
      run.packages,
      [],
      `${args.join(" ")} loads packages (exit ${run.status}): ${run.output}`
    )
  }
})
