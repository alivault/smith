// This file is shared by the offline CLI and server. A caller of the page
// contract cannot supply a file path or attach, detach or change an export.
import { randomUUID } from "node:crypto"
import {
  lstatSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { isAbsolute, join } from "node:path"
import { standalone, listLegacyAgents, readLegacyAgent } from "./snapshot.mjs"

function configPath(dir) {
  const marker = join(dir, ".smith-next")
  const expected = "alivault.smith\n"
  const info = lstatSync(marker, { throwIfNoEntry: false })
  if (
    !lstatSync(dir, { throwIfNoEntry: false })?.isDirectory() ||
    !info?.isFile() ||
    info.size !== expected.length ||
    readFileSync(marker, "utf8") !== expected
  )
    throw new Error("Expected an existing Smith Next directory")
  return join(dir, "smith-archive.json")
}
function config(path) {
  const stat = lstatSync(path, { throwIfNoEntry: false })
  if (!stat) return
  if (
    !stat.isFile() ||
    stat.size > 16384 ||
    stat.nlink !== 1 ||
    stat.mode & 0o077 ||
    (process.getuid && stat.uid !== process.getuid())
  )
    throw new Error("Expected private archive configuration")
  const value = JSON.parse(readFileSync(path, "utf8"))
  if (
    value?.format !== "smith-archive-v1" ||
    typeof value.version !== "string" ||
    typeof value.identity !== "string" ||
    !isAbsolute(value.path)
  )
    throw new Error("Invalid archive configuration")
  return value
}
// Pin a particular export, not whatever happens to occupy its old path.
function identity(path) {
  if (standalone(path) !== path) throw new Error("Archive moved")
  const { dev, ino, size, mtimeNs, ctimeNs } = lstatSync(path, { bigint: true })
  return [dev, ino, size, mtimeNs, ctimeNs].join(":")
}
export function configureArchive(dir, file) {
  const target = configPath(dir)
  config(target)
  const path = standalone(file)
  if (path === target) throw new Error("Invalid snapshot location")
  const pin = identity(path)
  listLegacyAgents(path, { limit: 1 })
  if (identity(path) !== pin)
    throw new Error("Snapshot changed during validation")
  const text = JSON.stringify({
    format: "smith-archive-v1",
    version: randomUUID(),
    path,
    identity: pin,
  })
  if (Buffer.byteLength(text) > 16384) throw new Error("Snapshot path too long")
  const temp = `${target}.${randomUUID()}`
  try {
    writeFileSync(temp, text, { mode: 0o600, flag: "wx" })
    renameSync(temp, target)
  } finally {
    rmSync(temp, { force: true })
  }
}
export function clearArchive(dir) {
  const target = configPath(dir)
  if (config(target)) rmSync(target)
}

function readPage(dir, version, read) {
  const target = configPath(dir)
  const saved = config(target)
  if (
    !saved ||
    (version !== undefined && saved.version !== version) ||
    identity(saved.path) !== saved.identity
  )
    throw new Error("No matching archive")
  const result = read(saved.path)
  if (
    identity(saved.path) !== saved.identity ||
    config(target)?.version !== saved.version
  )
    throw new Error("Archive changed")
  return { ...result, version: saved.version }
}

export function sessions(dir, { version, before, query }) {
  if (before !== undefined && !version)
    throw new Error("Missing archive version")
  return readPage(dir, version, (file) => {
    // Search projected names and IDs only. Never match omitted text, raw
    // metadata or credentials. Even an empty result may have a next page.
    const term = query.trim().toLowerCase()
    const { agents, next } = listLegacyAgents(file, { before, limit: 100 })
    return {
      agents: agents.filter(
        (row) => row.name.toLowerCase().includes(term) || row.id.includes(term)
      ),
      next,
    }
  })
}
export function messages(dir, { version, id, after }) {
  if (!version) throw new Error("Missing archive version")
  return readPage(dir, version, (file) =>
    readLegacyAgent(file, id, { after, limit: 20 })
  )
}

// Validation only: check the original attachment and file identity. No SQLite
// connection and no text returned for a composer confirmation.
export function attached(dir, version) {
  try {
    return readPage(dir, version, () => ({})).version === version
  } catch {
    return false
  }
}
