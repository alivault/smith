import { execFile } from "node:child_process"
import { lstat } from "node:fs/promises"
import { basename, resolve } from "node:path"
import { promisify } from "node:util"

import { badRequest, notFound } from "../http.ts"
import { expandHome } from "./files.ts"

const REVEAL_TIMEOUT_MS = 10_000

const run = promisify(execFile)

async function showInFinder(path: string) {
  await run("/usr/bin/open", ["-R", path], { timeout: REVEAL_TIMEOUT_MS })
}

export async function revealFile(
  path: string,
  cwd: string,
  show: (path: string) => Promise<void> = showInFinder
) {
  if (path.includes("\0")) throw badRequest("Invalid path")
  const target = resolve(cwd, expandHome(path))
  const exists = await lstat(target).then(
    () => true,
    () => false
  )
  if (!exists) throw notFound(`${basename(target)} does not exist any more`)
  await show(target)
}
