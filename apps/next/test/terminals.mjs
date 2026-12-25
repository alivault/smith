// A terminal outlives its server on purpose, so a disposable installation has
// to end its own. Each keeper writes down the folder it was started in: end only
// those of this test's folder.
import { execFileSync } from "node:child_process"
import { readFileSync, realpathSync } from "node:fs"
import { join, sep } from "node:path"

export function endTerminals(root) {
  if (process.platform === "win32") return 0
  const folder = realpathSync(root) + sep
  let ended = 0
  const all = execFileSync("ps", ["-axo", "pid=,args="], { encoding: "utf8" })
  for (const line of all.split("\n")) {
    const match = /^(\d+)\s.*pi-env hold (\S+) (\S+)$/.exec(line.trim())
    if (!match) continue
    try {
      const { holder, pid, exitCode, tag } = JSON.parse(
        readFileSync(join(match[2], `${match[3]}.json`), "utf8")
      )
      if (holder !== Number(match[1])) continue
      if (!`${tag?.folder}${sep}`.startsWith(folder)) continue
      if (exitCode === undefined && pid > 1) process.kill(pid, "SIGHUP")
      process.kill(holder, "SIGTERM")
      ended++
    } catch {
      // Ended by itself meanwhile, or not one we can read.
    }
  }
  return ended
}
