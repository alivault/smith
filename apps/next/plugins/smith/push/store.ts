import {
  closeSync,
  constants,
  fstatSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { randomUUID } from "node:crypto"
import { valid, type Binding } from "./policy.ts"

export type Store = {
  vapid: { publicKey: string; privateKey: string }
  rows: Binding[]
}
const maxBytes = 256 * 1024
export function read(path: string): Store | undefined {
  let fd: number
  try {
    fd = openSync(
      path,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
    )
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return
    throw e
  }
  try {
    const stat = fstatSync(fd)
    if (
      !stat.isFile() ||
      stat.nlink !== 1 ||
      stat.size > maxBytes ||
      stat.mode & 0o077 ||
      (process.getuid && stat.uid !== process.getuid())
    )
      throw new Error("Expected a private push file")
    const data: Store = JSON.parse(readFileSync(fd, "utf8"))
    if (
      !Array.isArray(data.rows) ||
      data.rows.length > 32 ||
      !data.rows.every(
        (row) =>
          typeof row.person === "string" &&
          typeof row.signIn === "string" &&
          valid(row)
      ) ||
      typeof data.vapid.publicKey !== "string" ||
      typeof data.vapid.privateKey !== "string" ||
      !/^[\w-]{87}$/.test(data.vapid.publicKey) ||
      !/^[\w-]{43}$/.test(data.vapid.privateKey)
    )
      throw new Error("Invalid push data")
    return data
  } catch {
    // A JSON syntax error may include a snippet of the input.
    throw new Error("Unable to read private push storage")
  } finally {
    closeSync(fd)
  }
}
export function save(path: string, data: Store) {
  const temp = `${path}.${randomUUID()}`
  const text = JSON.stringify(data)
  if (Buffer.byteLength(text) > maxBytes) throw new Error("Push storage full")
  try {
    writeFileSync(temp, text, { mode: 0o600, flag: "wx" })
    renameSync(temp, path)
  } finally {
    rmSync(temp, { force: true })
  }
}
