import { execFile } from "node:child_process"
import type { Stats } from "node:fs"
import { lstat, mkdir, realpath, rename, rm, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { basename, dirname, isAbsolute, join, resolve } from "node:path"
import { promisify } from "node:util"

import { badRequest, conflict, notFound } from "../http.ts"

const NAME_MAX_BYTES = 255
const TRASH_TIMEOUT_MS = 60_000

export type MoveToTrash = (path: string) => Promise<void>

export type FileChange =
  | { action: "create-file" | "create-folder"; path: string; name: string }
  | { action: "rename"; path: string; name: string }
  | { action: "delete"; path: string; permanent: boolean }

export type FileChangeResult = {
  path: string
  trashFailed?: true
}

const run = promisify(execFile)

const moveToTrash: MoveToTrash = async (path) => {
  const [command, args] =
    process.platform === "darwin"
      ? ["/usr/bin/trash", [path]]
      : ["gio", ["trash", "--", path]]
  await run(command as string, args as string[], { timeout: TRASH_TIMEOUT_MS })
}

function checkedName(value: string) {
  const name = value.trim()
  if (!name) throw badRequest("Enter a name")
  if (name === "." || name === "..")
    throw badRequest(`"${name}" is not a valid name`)
  if (/[/\\\0]/.test(name)) throw badRequest("A name cannot contain a slash")
  if (Buffer.byteLength(name) > NAME_MAX_BYTES)
    throw badRequest("This name is too long")
  return name
}

async function infoOf(path: string) {
  return await lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return undefined
    throw error
  })
}

async function holds({ dev, ino }: Stats, folder: string) {
  let current = await realpath(folder).catch(() => folder)
  for (;;) {
    const info = await infoOf(current)
    if (info?.dev === dev && info.ino === ino) return true
    if (current === dirname(current)) return false
    current = dirname(current)
  }
}

async function existingEntry(path: string, cwd: string) {
  if (!isAbsolute(path) || path.includes("\0")) throw badRequest("Invalid path")
  const target = resolve(path)
  const parent = await realpath(dirname(target)).catch(() => {
    throw notFound(`${basename(target)} does not exist any more`)
  })
  const entry =
    target === dirname(target) ? target : join(parent, basename(target))
  const info = await infoOf(entry)
  if (!info) throw notFound(`${basename(target)} does not exist any more`)
  if ((await holds(info, cwd)) || (await holds(info, homedir())))
    throw badRequest("Smith does not change this folder, because it is in use")
  return { entry, info }
}

async function createEntry({
  action,
  path,
  name,
}: Extract<FileChange, { name: string }>) {
  if (!isAbsolute(path) || path.includes("\0")) throw badRequest("Invalid path")
  const target = join(resolve(path), checkedName(name))
  try {
    if (action === "create-folder") await mkdir(target)
    else await writeFile(target, "", { flag: "wx" })
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException
    if (code === "EEXIST") throw conflict(`${basename(target)} exists already`)
    if (code === "ENOENT" || code === "ENOTDIR")
      throw notFound("This folder does not exist any more")
    throw error
  }
  return { path: target }
}

async function renameEntry(path: string, name: string, cwd: string) {
  const next = checkedName(name)
  const { entry, info } = await existingEntry(path, cwd)
  const target = join(dirname(entry), next)
  const taken = await infoOf(target)
  if (taken && (taken.ino !== info.ino || taken.dev !== info.dev))
    throw conflict(`${next} exists already`)
  await rename(entry, target)
  return { path: join(dirname(resolve(path)), next) }
}

async function deleteEntry(
  path: string,
  permanent: boolean,
  cwd: string,
  trash: MoveToTrash
): Promise<FileChangeResult> {
  const { entry } = await existingEntry(path, cwd)
  if (permanent) {
    await rm(entry, { recursive: true })
    return { path }
  }
  try {
    await trash(entry)
  } catch (error) {
    if (!(await infoOf(entry))) return { path }
    console.warn("[smith] could not move a file to the Trash:", error)
    return { path, trashFailed: true }
  }
  return { path }
}

export async function changeFile(
  change: FileChange,
  cwd: string,
  trash = moveToTrash
): Promise<FileChangeResult> {
  switch (change.action) {
    case "create-file":
    case "create-folder":
      return await createEntry(change)
    case "rename":
      return await renameEntry(change.path, change.name, cwd)
    case "delete":
      return await deleteEntry(change.path, change.permanent, cwd, trash)
  }
}

export function parseFileChange(body: Record<string, unknown>): FileChange {
  const { action, path, name } = body
  if (typeof path !== "string" || !path) throw badRequest("path is required")
  if (action === "delete")
    return { action, path, permanent: body.permanent === true }
  if (
    action !== "create-file" &&
    action !== "create-folder" &&
    action !== "rename"
  )
    throw badRequest("Unknown action")
  if (typeof name !== "string") throw badRequest("name is required")
  return { action, path, name }
}
