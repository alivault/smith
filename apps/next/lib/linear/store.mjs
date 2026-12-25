// Smith Next only. No lookup of a legacy hub, token migration or settings RPC.
import { randomUUID } from "node:crypto"
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { join } from "node:path"

const settings = "smith-linear.json",
  account = "smith-linear-account.json"
const owner = (stat) => !process.getuid || stat.uid === process.getuid()
export const validId = (id) =>
  typeof id === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(id)
export const secret = (s) =>
  typeof s === "string" && /^[\x21-\x7e]{1,8192}$/.test(s)
function read(dir, name) {
  let fd
  try {
    fd = openSync(
      join(dir, name),
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
    )
    const stat = fstatSync(fd)
    if (
      !stat.isFile() ||
      !owner(stat) ||
      stat.nlink !== 1 ||
      stat.mode & 0o077 ||
      stat.size > 65536
    )
      throw new Error()
    return JSON.parse(readFileSync(fd, "utf8"))
  } catch (error) {
    if (error.code === "ENOENT") return
    throw new Error(`Expected private mode 0600 JSON in ${name}.`)
  } finally {
    if (fd !== undefined) closeSync(fd)
  }
}
export function parseMappings(value = []) {
  if (!Array.isArray(value) || value.length > 200)
    throw new Error("Invalid Linear mappings.")
  const seen = new Set()
  return value.map((item) => {
    const { kind, id, workspace } = item ?? {}
    if (
      !["team", "project"].includes(kind) ||
      !validId(id) ||
      !validId(workspace) ||
      seen.has(`${kind}:${id}`)
    )
      throw new Error(
        "Expected unique Linear team/project IDs mapped to workspace IDs."
      )
    seen.add(`${kind}:${id}`)
    return { kind, id, workspace }
  })
}
export function mappingFor(mappings, issue) {
  return (
    mappings.find((m) => m.kind === "project" && m.id === issue?.project?.id) ??
    mappings.find((m) => m.kind === "team" && m.id === issue?.team?.id)
  )
}
function port(n) {
  return Number.isInteger(n) && n >= 1024 && n <= 65535
}
export function store(dir) {
  function check() {
    const root = lstatSync(dir, { throwIfNoEntry: false })
    const marker = join(dir, ".smith-next"),
      expected = "alivault.smith\n"
    const info = lstatSync(marker, { throwIfNoEntry: false })
    if (
      !root?.isDirectory() ||
      !owner(root) ||
      root.mode & 0o022 ||
      !info?.isFile() ||
      !owner(info) ||
      info.size !== expected.length ||
      readFileSync(marker, "utf8") !== expected
    )
      throw new Error(
        "Expected an existing, owner-controlled Smith Next directory."
      )
  }
  function config() {
    check()
    const value = read(dir, settings)
    if (value === undefined) return
    const {
      clientId,
      clientSecret,
      callbackPort = 0,
      webhookPort,
      webhookSecret,
      mappings,
    } = value ?? {}
    if (
      !validId(clientId) ||
      !secret(clientSecret) ||
      (callbackPort !== 0 && !port(callbackPort)) ||
      (webhookPort !== undefined &&
        (!port(webhookPort) ||
          webhookPort === callbackPort ||
          !secret(webhookSecret)))
    )
      throw new Error(
        `Check clientId, clientSecret and optional listener settings in ${settings}.`
      )
    return {
      clientId,
      clientSecret,
      callbackPort,
      webhookPort,
      webhookSecret,
      mappings: parseMappings(mappings),
    }
  }
  function current() {
    check()
    const value = read(dir, account)
    if (value === undefined) return
    if (
      !value ||
      ![
        value.install,
        value.clientId,
        value.appUserId,
        value.organizationId,
      ].every(validId) ||
      !secret(value.access) ||
      !Number.isSafeInteger(value.expiresAt) ||
      (value.refresh !== undefined && !secret(value.refresh))
    )
      throw new Error("Invalid Smith Next Linear account.")
    return value
  }
  // The local CLI and a bridge may run concurrently. Never race token rotation
  // against logout or a second rotation. Never steal a possibly-live lock.
  async function exclusive(work) {
    check()
    const lock = join(dir, `${account}.lock`)
    try {
      writeFileSync(lock, "", { flag: "wx", mode: 0o600 })
    } catch {
      throw new Error(
        "Linear account is busy. Check for another login or refresh."
      )
    }
    try {
      return await work()
    } finally {
      rmSync(lock, { force: true })
    }
  }
  function save(data) {
    check()
    const file = join(dir, account)
    if (!data) return rmSync(file, { force: true })
    const tmp = `${file}.${randomUUID()}`
    try {
      writeFileSync(tmp, JSON.stringify(data), { mode: 0o600, flag: "wx" })
      renameSync(tmp, file)
    } finally {
      rmSync(tmp, { force: true })
    }
  }
  return { config, current, exclusive, save }
}
