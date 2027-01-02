import assert from "node:assert/strict"
import { mkdir, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"

import { revealFile } from "../src/services/file-reveal.ts"
import { tempDir } from "./support.ts"

void test("a file, a folder and a home path are shown, and a missing one is an error", async () => {
  const cwd = await tempDir("smith-file-reveal-")
  await mkdir(join(cwd, "src"))
  await writeFile(join(cwd, "src", "a b.ts"), "")
  const shown: string[] = []
  const reveal = (path: string) =>
    revealFile(path, cwd, async (target) => {
      shown.push(target)
    })
  await reveal("src/a b.ts")
  await reveal(join(cwd, "src"))
  await reveal("~")
  await assert.rejects(
    reveal("src/gone.ts"),
    /gone\.ts does not exist any more/
  )
  assert.deepEqual(shown, [
    join(cwd, "src", "a b.ts"),
    join(cwd, "src"),
    homedir(),
  ])
})
