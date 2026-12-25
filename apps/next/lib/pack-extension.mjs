// Puts Smith's Chrome extension, built, beside the launcher for the package.
import { cpSync, rmSync } from "node:fs"
import { execFileSync } from "node:child_process"
import { fileURLToPath } from "node:url"

const at = (path) => fileURLToPath(new URL(path, import.meta.url))
const source = at("../../chrome-extension/")
execFileSync(process.execPath, ["build.mjs"], { cwd: source, stdio: "ignore" })
rmSync(at("../extension/"), { recursive: true, force: true })
cpSync(at("../../chrome-extension/dist/"), at("../extension/"), {
  recursive: true,
})
