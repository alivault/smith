// `pi-roam plugin check` with Smith's runtime: the installed one does not share
// the Base UI parts that lib/settings-patch.mjs adds.
import { spawnSync } from "node:child_process"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { runtime } from "./runtime.mjs"

const dir = mkdtempSync(join(tmpdir(), "smith-next-check-"))
try {
  const { status } = spawnSync(
    process.execPath,
    [
      runtime({ dir, action: "start" }),
      "plugin",
      "check",
      fileURLToPath(new URL("../plugins/smith", import.meta.url)),
    ],
    { stdio: "inherit" }
  )
  process.exitCode = status ?? 1
} finally {
  rmSync(dir, { recursive: true, force: true })
}
