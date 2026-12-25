import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
  type Stats,
} from "node:fs"
import { isAbsolute, join, resolve } from "node:path"
import { maxBytes, parseProfiles, type Preset } from "./presets.ts"

function privateFile(stat: Stats, uid: number) {
  return (
    stat.isFile() &&
    stat.uid === uid &&
    stat.nlink === 1 &&
    [0o400, 0o600].includes(stat.mode & 0o7777) &&
    stat.size <= maxBytes
  )
}

// Server only. dataDir is the trusted runtime root, never taken from a
// session or preset. Absence is opt-out; all other failures are errors.
export function readProfiles(dataDir: string): Preset[] {
  try {
    const uid = process.getuid?.()
    if (
      uid === undefined ||
      !constants.O_NOFOLLOW ||
      !isAbsolute(dataDir) ||
      resolve(dataDir) !== dataDir
    )
      throw new Error()
    const dir = lstatSync(dataDir)
    if (!dir.isDirectory() || dir.uid !== uid || dir.mode & 0o022)
      throw new Error()
    const path = join(dataDir, "smith-profiles.json")
    const file = lstatSync(path, { throwIfNoEntry: false })
    if (!file) return []
    if (!privateFile(file, uid)) throw new Error()
    const fd = openSync(
      path,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
    )
    try {
      const check = () => {
        const stat = fstatSync(fd)
        if (
          !privateFile(stat, uid) ||
          stat.dev !== file.dev ||
          stat.ino !== file.ino ||
          stat.size !== file.size ||
          stat.ctimeMs !== file.ctimeMs
        )
          throw new Error()
      }
      check()
      const bytes = Buffer.alloc(file.size + 1)
      let size = 0
      while (size < bytes.length) {
        const n = readSync(fd, bytes, size, bytes.length - size, null)
        if (!n) break
        size += n
      }
      check()
      if (size !== file.size) throw new Error()
      return parseProfiles(
        new TextDecoder("utf-8", { fatal: true }).decode(
          bytes.subarray(0, size)
        )
      )
    } finally {
      closeSync(fd)
    }
  } catch {
    throw new Error(
      "Expected a valid, private, owner-only smith-profiles.json file"
    )
  }
}
