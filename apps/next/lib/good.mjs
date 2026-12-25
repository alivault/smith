// The version that last started. A restart goes back to it when the new one
// does not start: otherwise an agent that works on Smith Next could stop it for
// good, with nobody left inside to repair it.
import {
  cpSync,
  existsSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { join } from "node:path"

const places = (dir) => ({
  good: join(dir, ".smith-good"),
  plugin: join(dir, "plugins", "smith"),
})
const stamp = (plugin) => readFileSync(join(plugin, ".smith-next"), "utf8")

export function keepGood(dir, cli) {
  const { good, plugin } = places(dir)
  const next = `${good}-next`
  rmSync(next, { recursive: true, force: true })
  cpSync(plugin, join(next, "smith"), { recursive: true })
  writeFileSync(join(next, "runtime"), cli)
  rmSync(good, { recursive: true, force: true })
  renameSync(next, good)
}

/** Puts it back, and answers its runtime. Nothing if it is what just failed. */
export function restoreGood(dir, cli) {
  const { good, plugin } = places(dir)
  if (!existsSync(join(good, "runtime"))) return
  const before = readFileSync(join(good, "runtime"), "utf8")
  if (!existsSync(before)) return
  if (before === cli && stamp(join(good, "smith")) === stamp(plugin)) return
  // Beside it, then in its place: a copy takes longer than a rename.
  const next = join(good, "next")
  rmSync(next, { recursive: true, force: true })
  cpSync(join(good, "smith"), next, { recursive: true })
  rmSync(plugin, { recursive: true, force: true })
  renameSync(next, plugin)
  return before
}
