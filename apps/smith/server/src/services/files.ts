import { createHash, randomBytes } from "node:crypto"
import { constants as fsConstants, type Dirent, type Stats } from "node:fs"
import {
  chmod,
  lstat,
  mkdir,
  open,
  readdir,
  realpath,
  rename,
  stat,
  unlink,
  writeFile,
} from "node:fs/promises"
import { homedir } from "node:os"
import {
  basename,
  dirname,
  extname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from "node:path"

import { badRequest, conflict, forbidden, notFound } from "../http.ts"

const TREE_LIMIT = 20_000
const READ_LIMIT = 1_000_000
const IMAGE_LIMIT = 50_000_000

const IMAGE_TYPES: Record<string, string> = {
  ".apng": "image/apng",
  ".avif": "image/avif",
  ".bmp": "image/bmp",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
}

function imageType(path: string) {
  return IMAGE_TYPES[extname(path).toLowerCase()]
}

const MEDIA_TYPES: Record<
  string,
  { mimeType: string; kind: "video" | "audio" }
> = {
  ".mp4": { mimeType: "video/mp4", kind: "video" },
  ".m4v": { mimeType: "video/mp4", kind: "video" },
  ".mov": { mimeType: "video/quicktime", kind: "video" },
  ".webm": { mimeType: "video/webm", kind: "video" },
  ".ogv": { mimeType: "video/ogg", kind: "video" },
  ".mp3": { mimeType: "audio/mpeg", kind: "audio" },
  ".m4a": { mimeType: "audio/mp4", kind: "audio" },
  ".aac": { mimeType: "audio/aac", kind: "audio" },
  ".wav": { mimeType: "audio/wav", kind: "audio" },
  ".flac": { mimeType: "audio/flac", kind: "audio" },
  ".ogg": { mimeType: "audio/ogg", kind: "audio" },
  ".oga": { mimeType: "audio/ogg", kind: "audio" },
  ".opus": { mimeType: "audio/ogg", kind: "audio" },
}

function mediaType(path: string) {
  return MEDIA_TYPES[extname(path).toLowerCase()]
}

const MODEL_FORMATS = {
  ".3mf": "3mf",
  ".fbx": "fbx",
  ".glb": "gltf",
  ".gltf": "gltf",
  ".obj": "obj",
  ".ply": "ply",
  ".stl": "stl",
} as const

export type ModelFormat = (typeof MODEL_FORMATS)[keyof typeof MODEL_FORMATS]

const MODEL_PART_EXTENSIONS = new Set([".bin", ".mtl"])
const BINARY_CHECK_BYTES = 4096

async function modelFormat(
  name: string,
  resolved: string
): Promise<ModelFormat | undefined> {
  const extension = extname(name).toLowerCase()
  const format = MODEL_FORMATS[extension as keyof typeof MODEL_FORMATS]
  if (format === "obj" && (await startsBinary(resolved))) return undefined
  return format
}

async function startsBinary(path: string) {
  const handle = await open(path, fsConstants.O_RDONLY | fsConstants.O_NONBLOCK)
  try {
    const { buffer, bytesRead } = await handle.read(
      Buffer.alloc(BINARY_CHECK_BYTES),
      0,
      BINARY_CHECK_BYTES,
      0
    )
    return buffer.subarray(0, bytesRead).includes(0)
  } finally {
    await handle.close()
  }
}
const SEARCH_DEPTH = 4
const SEARCH_LIMIT = 50
const FILE_COMPLETION_LIMIT = 20
const IGNORE_DIRECTORIES = new Set([
  ".git",
  ".next",
  ".output",
  ".tanstack",
  "dist",
  "node_modules",
  "target",
])
const SEARCH_IGNORE_DIRECTORIES = new Set([
  ".cache",
  ".local",
  "Applications",
  "Library",
])

export type CompletionEntry = {
  value: string
  label: string
  description?: string
  isDirectory: boolean
}

export function expandHome(path: string) {
  if (path === "~") return homedir()
  if (path.startsWith("~/")) return join(homedir(), path.slice(2))
  return path
}

const display = (path: string) => path.split(sep).join("/")

export type DirectoryCheck = {
  exists: boolean
  path?: string
  canCreate: boolean
  reason?: string
}

const isInside = (parent: string, child: string) => {
  const rel = relative(parent, child)
  return (
    rel === "" ||
    (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel))
  )
}

async function realHome() {
  const home = resolve(homedir())
  return { home, real: await realpath(home).catch(() => home) }
}

async function plannedDirectory(
  candidate: string,
  trimmed: string
): Promise<{ target: string } | { reason: string }> {
  const { home, real } = await realHome()
  if (
    (!isInside(home, candidate) && !isInside(real, candidate)) ||
    candidate === home ||
    candidate === real
  )
    return { reason: `Smith only creates folders inside ${home}` }
  let ancestor = candidate
  const missing: string[] = []
  for (;;) {
    const exists = await lstat(ancestor).then(
      () => true,
      () => false
    )
    if (exists) break
    const parent = dirname(ancestor)
    if (parent === ancestor) return { reason: `Cannot create ${trimmed}` }
    missing.unshift(basename(ancestor))
    ancestor = parent
  }
  let realAncestor: string
  try {
    realAncestor = await realpath(ancestor)
  } catch {
    return { reason: `${display(ancestor)} is a broken link` }
  }
  if (!(await stat(realAncestor)).isDirectory())
    return { reason: `${display(ancestor)} is not a folder` }
  const target = join(realAncestor, ...missing)
  if (!isInside(real, target) || target === real)
    return { reason: `Smith only creates folders inside ${home}` }
  return { target }
}

function directoryCandidate(input: string, baseCwd: string) {
  const trimmed = input.trim()
  if (!trimmed) throw badRequest("path is required")
  return { trimmed, candidate: resolve(baseCwd, expandHome(trimmed)) }
}

export async function checkDirectory(
  input: string,
  baseCwd: string
): Promise<DirectoryCheck> {
  const { trimmed, candidate } = directoryCandidate(input, baseCwd)
  const resolved = await realpath(candidate).catch(() => undefined)
  if (resolved) {
    if ((await stat(resolved)).isDirectory())
      return { exists: true, path: resolved, canCreate: false }
    return {
      exists: false,
      canCreate: false,
      reason: `Not a directory: ${trimmed}`,
    }
  }
  const planned = await plannedDirectory(candidate, trimmed)
  return "reason" in planned
    ? { exists: false, canCreate: false, reason: planned.reason }
    : { exists: false, canCreate: true }
}

export async function resolveDirectory(
  input: string,
  baseCwd: string,
  options: { create?: boolean } = {}
) {
  const { trimmed, candidate } = directoryCandidate(input, baseCwd)
  let resolved: string
  try {
    resolved = await realpath(candidate)
  } catch {
    if (!options.create) throw badRequest(`Directory not found: ${trimmed}`)
    const planned = await plannedDirectory(candidate, trimmed)
    if ("reason" in planned) throw badRequest(planned.reason)
    try {
      await mkdir(planned.target, { recursive: true })
      resolved = await realpath(planned.target)
    } catch (error) {
      throw badRequest(
        `Cannot create ${trimmed}: ${error instanceof Error ? error.message : String(error)}`
      )
    }
    const { real } = await realHome()
    if (!isInside(real, resolved))
      throw badRequest(`Smith only creates folders inside ${homedir()}`)
  }
  if (!(await stat(resolved)).isDirectory())
    throw badRequest(`Not a directory: ${trimmed}`)
  return resolved
}

async function entriesOf(directory: string): Promise<Dirent[]> {
  try {
    return await readdir(directory, { withFileTypes: true })
  } catch {
    return []
  }
}

export async function pathCompletions(
  prefix: string,
  baseCwd: string
): Promise<CompletionEntry[]> {
  const normalized = prefix.replace(/\\/g, "/")
  const expanded = expandHome(prefix)
  const endsWithSeparator = /[/\\]$/.test(prefix)
  let directory: string
  let searchPrefix: string
  if (!prefix) {
    directory = baseCwd
    searchPrefix = ""
  } else if (endsWithSeparator) {
    directory = isAbsolute(expanded) ? expanded : join(baseCwd, expanded)
    searchPrefix = ""
  } else {
    const parent = dirname(expanded)
    directory = isAbsolute(expanded) ? parent : join(baseCwd, parent)
    searchPrefix = basename(expanded).toLowerCase()
  }
  const results: CompletionEntry[] = []
  for (const entry of await entriesOf(directory)) {
    if (!entry.name.toLowerCase().startsWith(searchPrefix)) continue
    let isDirectory = entry.isDirectory()
    if (!isDirectory && entry.isSymbolicLink()) {
      isDirectory = await stat(join(directory, entry.name)).then(
        (info) => info.isDirectory(),
        () => false
      )
    }
    let value: string
    if (endsWithSeparator) value = `${normalized}${entry.name}`
    else if (normalized.includes("/"))
      value = `${normalized.slice(0, normalized.lastIndexOf("/") + 1)}${entry.name}`
    else if (normalized === "~") value = `~/${entry.name}`
    else value = entry.name
    if (isDirectory) value += "/"
    results.push({
      value,
      label: `${entry.name}${isDirectory ? "/" : ""}`,
      isDirectory,
    })
  }
  results.sort((left, right) =>
    left.isDirectory === right.isDirectory
      ? left.label.toLowerCase().localeCompare(right.label.toLowerCase())
      : left.isDirectory
        ? -1
        : 1
  )
  return results
}

async function walk(
  root: string,
  limit: number,
  includeDirectories: boolean,
  onEmptyFolder?: (path: string) => void
) {
  const queue = [root]
  const output: Array<{ path: string; isDirectory: boolean }> = []
  while (queue.length > 0) {
    const directory = queue.shift()!
    let isEmpty = true
    for (const entry of await entriesOf(directory)) {
      if (output.length >= limit) return output
      if (entry.isSymbolicLink()) continue
      const path = join(directory, entry.name)
      if (entry.isDirectory()) {
        if (IGNORE_DIRECTORIES.has(entry.name)) continue
        isEmpty = false
        queue.push(path)
        if (includeDirectories) output.push({ path, isDirectory: true })
      } else if (entry.isFile()) {
        isEmpty = false
        output.push({ path, isDirectory: false })
      }
    }
    if (isEmpty && directory !== root) onEmptyFolder?.(directory)
  }
  return output
}

function fileScore(path: string, query: string, isDirectory: boolean) {
  if (!query) return 1
  const lowerQuery = query.toLowerCase()
  const name = basename(path).toLowerCase()
  let score =
    name === lowerQuery
      ? 100
      : name.startsWith(lowerQuery)
        ? 80
        : name.includes(lowerQuery)
          ? 50
          : path.toLowerCase().includes(lowerQuery)
            ? 30
            : 0
  if (isDirectory && score > 0) score += 10
  return score
}

export async function fileCompletions(
  query: string,
  baseCwd: string,
  quoted: boolean
): Promise<CompletionEntry[]> {
  const normalized = query.replace(/\\/g, "/")
  let root = baseCwd
  let displayBase = ""
  let searchQuery = normalized
  const slash = normalized.lastIndexOf("/")
  if (slash >= 0) {
    displayBase = normalized.slice(0, slash + 1)
    searchQuery = normalized.slice(slash + 1)
    const expanded = expandHome(displayBase)
    root = isAbsolute(expanded) ? expanded : join(baseCwd, expanded)
  }
  try {
    root = await realpath(root)
    if (!(await stat(root)).isDirectory()) return []
  } catch {
    return []
  }
  const scored = (await walk(root, TREE_LIMIT, true))
    .map((entry) => {
      const path = display(relative(root, entry.path))
      return {
        path,
        isDirectory: entry.isDirectory,
        score: fileScore(path, searchQuery, entry.isDirectory),
      }
    })
    .filter((entry) => entry.score > 0)
    .sort(
      (left, right) =>
        right.score - left.score ||
        left.path.toLowerCase().localeCompare(right.path.toLowerCase())
    )
    .slice(0, FILE_COMPLETION_LIMIT)
  return scored.map(({ path, isDirectory }) => {
    const displayed = `${displayBase}${path}`
    const completion = `${displayed}${isDirectory ? "/" : ""}`
    const needsQuotes = quoted || completion.includes(" ")
    return {
      value: needsQuotes ? `@"${completion}"` : `@${completion}`,
      label: `${basename(path)}${isDirectory ? "/" : ""}`,
      description: displayed,
      isDirectory,
    }
  })
}

export async function projectTree(cwd: string) {
  const root = await realpath(cwd)
  const emptyFolders: string[] = []
  const entries = await walk(root, TREE_LIMIT, false, (folder) =>
    emptyFolders.push(`${display(relative(root, folder))}/`)
  )
  return {
    paths: entries.map((entry) => display(relative(root, entry.path))).sort(),
    emptyFolders: emptyFolders.sort(),
  }
}

export const LIST_LIMIT = 2000

export type DirectoryEntry = {
  name: string
  kind: "file" | "directory" | "other"
  size?: number
  mtime?: number
  symlink?: true
  broken?: true
}

export type DirectoryListing = {
  dir: string
  entries: DirectoryEntry[]
  total: number
  truncated: number
}

function listError(error: unknown, shown: string) {
  const code = (error as NodeJS.ErrnoException | undefined)?.code
  if (code === "EACCES" || code === "EPERM")
    return forbidden(`Permission denied: ${shown}`)
  if (code === "ENOENT") return notFound(`Directory not found: ${shown}`)
  if (code === "ENOTDIR") return badRequest(`Not a directory: ${shown}`)
  return badRequest(
    `Cannot read ${shown}: ${error instanceof Error ? error.message : String(error)}`
  )
}

const isHidden = (name: string) => name.startsWith(".")

export async function listDirectory(
  dir: string,
  limit = LIST_LIMIT
): Promise<DirectoryListing> {
  const trimmed = dir.trim()
  if (!trimmed) throw badRequest("dir is required")
  if (trimmed.includes("\0")) throw badRequest("Invalid directory path")
  const expanded = expandHome(trimmed)
  if (!isAbsolute(expanded))
    throw badRequest("dir must be an absolute path or start with ~")
  const absolute = resolve(expanded)
  let info: Stats
  try {
    info = await stat(absolute)
  } catch (error) {
    throw listError(error, trimmed)
  }
  if (!info.isDirectory()) throw badRequest(`Not a directory: ${trimmed}`)
  let dirents: Dirent[]
  try {
    dirents = await readdir(absolute, { withFileTypes: true })
  } catch (error) {
    throw listError(error, trimmed)
  }
  const sorted = dirents.toSorted(
    (left, right) =>
      Number(isHidden(left.name)) - Number(isHidden(right.name)) ||
      left.name.localeCompare(right.name, undefined, { numeric: true })
  )
  const kept = sorted.slice(0, Math.max(0, limit))
  const entries: DirectoryEntry[] = []
  const BATCH = 64
  for (let start = 0; start < kept.length; start += BATCH) {
    const batch = await Promise.all(
      kept.slice(start, start + BATCH).map(async (dirent) => {
        const path = join(absolute, dirent.name)
        const symlink = dirent.isSymbolicLink()
        const target = await stat(path).catch(() => undefined)
        const entry: DirectoryEntry = {
          name: dirent.name,
          kind: target?.isDirectory()
            ? "directory"
            : target?.isFile()
              ? "file"
              : !target && dirent.isDirectory()
                ? "directory"
                : !target && dirent.isFile()
                  ? "file"
                  : "other",
        }
        if (target?.isFile()) entry.size = target.size
        if (target) entry.mtime = Math.floor(target.mtimeMs)
        if (symlink) entry.symlink = true
        if (symlink && !target) entry.broken = true
        return entry
      })
    )
    entries.push(...batch)
  }
  return {
    dir: display(absolute),
    entries,
    total: sorted.length,
    truncated: sorted.length - kept.length,
  }
}

const fileVersion = (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex")

function notRegularFile(info: Stats, path: string) {
  if (info.isFile()) return undefined
  if (info.isDirectory()) return `${path} is a folder, not a file`
  return `${path} is not a regular file (a device, socket, or pipe)`
}

async function readRegularFile(resolved: string) {
  const handle = await open(
    resolved,
    fsConstants.O_RDONLY | fsConstants.O_NONBLOCK
  )
  try {
    const reason = notRegularFile(await handle.stat(), display(resolved))
    if (reason) throw badRequest(reason)
    return await handle.readFile()
  } finally {
    await handle.close()
  }
}

export type ProjectFile = {
  normalized: string
  resolved: string
  info: Stats
  outside: boolean
}

async function resolveProjectFile(
  cwd: string,
  path: string
): Promise<ProjectFile> {
  const normalized = path.trim().replace(/^\.\//, "")
  if (!normalized) throw badRequest("file path is required")
  if (normalized.includes("\0")) throw badRequest("Invalid file path")
  const expanded = expandHome(normalized)
  const root = await realpath(cwd)
  const absolute = isAbsolute(expanded)
  if (!absolute && normalized.split(/[/\\]/).includes("..")) {
    throw badRequest("file path must stay inside the directory")
  }
  let resolved: string
  try {
    resolved = await realpath(absolute ? expanded : join(root, normalized))
  } catch {
    throw badRequest("File not found")
  }
  const inside = resolved !== root && resolved.startsWith(`${root}${sep}`)
  if (!absolute && !inside)
    throw badRequest("file path must stay inside the directory")
  const info = await stat(resolved)
  const reason = notRegularFile(info, display(normalized))
  if (reason) throw badRequest(reason)
  return { normalized, resolved, info, outside: !inside }
}

export const EXISTS_LIMIT = 200

export async function projectFileTarget(cwd: string, path: string) {
  try {
    const file = await resolveProjectFile(cwd, path)
    if (!file.outside)
      return display(relative(await realpath(cwd), file.resolved))
    return display(resolve(expandHome(file.normalized)))
  } catch {
    return undefined
  }
}

export async function projectFilesExist(cwd: string, paths: string[]) {
  if (paths.length > EXISTS_LIMIT)
    throw badRequest(`At most ${EXISTS_LIMIT} paths in one request`)
  const root = await realpath(cwd)
  const unique = [...new Set(paths)]
  const results = await Promise.all(
    unique.map(async (path) => [path, await projectFileTarget(root, path)])
  )
  const files: Record<string, string | null> = {}
  for (const [path, file] of results) files[path!] = file ?? null
  return files
}

function placeOf(file: ProjectFile) {
  return {
    resolved: display(file.resolved),
    ...(file.outside ? { outside: true as const } : {}),
  }
}

function statVersion({ size, mtimeMs }: Stats) {
  return `${size.toString(36)}-${Math.floor(mtimeMs).toString(36)}`
}

export type ProjectFileRead = {
  path: string
  resolved: string
  outside?: true
  content: string
  version: string
  image?: { mimeType: string; size: number }
  media?: { mimeType: string; size: number; kind: "video" | "audio" }
  model?: { size: number; format: ModelFormat }
}

export async function readProjectFile(
  cwd: string,
  path: string
): Promise<ProjectFileRead> {
  const file = await resolveProjectFile(cwd, path)
  const { normalized, resolved, info } = file
  const media = mediaType(normalized)
  if (media)
    return {
      path: display(normalized),
      ...placeOf(file),
      content: "",
      version: statVersion(info),
      media: { ...media, size: info.size },
    }
  const format = await modelFormat(normalized, resolved)
  if (format)
    return {
      path: display(normalized),
      ...placeOf(file),
      content: "",
      version: statVersion(info),
      model: { format, size: info.size },
    }
  const mimeType = imageType(normalized)
  if (mimeType && mimeType !== "image/svg+xml") {
    if (info.size > IMAGE_LIMIT)
      throw badRequest("Image is too large to preview")
    return {
      path: display(normalized),
      ...placeOf(file),
      content: "",
      version: statVersion(info),
      image: { mimeType, size: info.size },
    }
  }
  if (info.size > READ_LIMIT) throw badRequest("File is too large to preview")
  const bytes = await readRegularFile(resolved)
  if (bytes.length > READ_LIMIT)
    throw badRequest("File is too large to preview")
  if (bytes.includes(0)) throw badRequest("Binary files cannot be previewed")
  const content = new TextDecoder("utf-8", { fatal: true })
  try {
    return {
      path: display(normalized),
      ...placeOf(file),
      content: content.decode(bytes),
      version: fileVersion(bytes),
    }
  } catch {
    throw badRequest("Binary files cannot be previewed")
  }
}

export async function projectRawFile(cwd: string, path: string) {
  const { resolved, info } = await resolveProjectFile(cwd, path)
  const media = mediaType(resolved)
  if (media) return { resolved, size: info.size, mimeType: media.mimeType }
  const mimeType = imageType(resolved)
  if (
    !mimeType &&
    (MODEL_PART_EXTENSIONS.has(extname(resolved).toLowerCase()) ||
      (await modelFormat(resolved, resolved)))
  )
    return { resolved, size: info.size, mimeType: "application/octet-stream" }
  if (!mimeType)
    throw badRequest("Only images, video, audio and 3D models can be shown")
  if (info.size > IMAGE_LIMIT) throw badRequest("Image is too large to preview")
  return { resolved, size: info.size, mimeType }
}

const FAVICON_DIRECTORIES = [
  "",
  "public",
  "static",
  "app",
  "src/app",
  "src",
  "assets",
  "site",
  "web",
  "www",
]
const FAVICON_NAMES = [
  "favicon.svg",
  "icon.svg",
  "favicon.png",
  "icon.png",
  "favicon.ico",
  "apple-touch-icon.png",
  "apple-icon.png",
]
const FAVICON_EXTRA_DIRECTORIES = ["public/assets"]
const FAVICON_THEME_NAMES = {
  light: ["favicon-light.svg", "favicon-light.png"],
  dark: ["favicon-dark.svg", "favicon-dark.png"],
}
const FAVICON_WORKSPACE_DIRECTORIES = ["apps", "packages"]
const FAVICON_WORKSPACE_LIMIT = 20
const FAVICON_SIZE_LIMIT = 1_000_000
const FAVICON_CACHE_MS = 60_000

type FaviconFile = { path: string; version: string }
type ProjectFavicon = (FaviconFile & { dark?: FaviconFile }) | null

const faviconCache = new Map<
  string,
  { at: number; favicon: Promise<ProjectFavicon> }
>()

async function directoryNames(directory: string) {
  try {
    return await readdir(directory, { withFileTypes: true })
  } catch {
    return []
  }
}

async function faviconFile(
  root: string,
  directory: string,
  names: string[]
): Promise<FaviconFile | null> {
  const entries = await directoryNames(join(root, directory))
  const files = new Set(
    entries.filter((entry) => entry.isFile()).map((entry) => entry.name)
  )
  for (const name of names) {
    if (!files.has(name)) continue
    const path = join(directory, name)
    const info = await stat(join(root, path)).catch(() => null)
    if (!info?.isFile() || info.size > FAVICON_SIZE_LIMIT) continue
    return {
      path: path.split(sep).join("/"),
      version: `${Math.round(info.mtimeMs)}-${info.size}`,
    }
  }
  return null
}

async function themeFavicon(
  root: string,
  directory: string
): Promise<ProjectFavicon> {
  const light = await faviconFile(root, directory, FAVICON_THEME_NAMES.light)
  const dark = await faviconFile(root, directory, FAVICON_THEME_NAMES.dark)
  return light && dark ? { ...light, dark } : (light ?? dark)
}

async function faviconBases(root: string) {
  const bases = [""]
  for (const workspace of FAVICON_WORKSPACE_DIRECTORIES) {
    const children = (await directoryNames(join(root, workspace)))
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
      .map((entry) => join(workspace, entry.name))
      .sort()
    bases.push(...children.slice(0, FAVICON_WORKSPACE_LIMIT))
  }
  return bases
}

async function findProjectFavicon(root: string): Promise<ProjectFavicon> {
  const bases = await faviconBases(root)
  const search = async (
    directories: string[],
    find: (directory: string) => Promise<ProjectFavicon>
  ) => {
    for (const base of bases)
      for (const directory of directories) {
        const favicon = await find(join(base, directory))
        if (favicon) return favicon
      }
    return null
  }
  const exact = (directory: string) =>
    faviconFile(root, directory, FAVICON_NAMES)
  return (
    (await search(FAVICON_DIRECTORIES, exact)) ??
    (await search(FAVICON_EXTRA_DIRECTORIES, exact)) ??
    (await search(
      [...FAVICON_DIRECTORIES, ...FAVICON_EXTRA_DIRECTORIES],
      (directory) => themeFavicon(root, directory)
    ))
  )
}

export async function projectFavicon(cwd: string) {
  const root = await realpath(cwd)
  const now = Date.now()
  const cached = faviconCache.get(root)
  if (cached && now - cached.at < FAVICON_CACHE_MS) return cached.favicon
  const favicon = findProjectFavicon(root)
  faviconCache.set(root, { at: now, favicon })
  return favicon
}

export async function writeProjectFile(
  cwd: string,
  path: string,
  content: string,
  version: string | undefined
) {
  const file = await resolveProjectFile(cwd, path)
  const { normalized, resolved, info } = file
  const bytes = Buffer.from(content, "utf8")
  if (bytes.length > READ_LIMIT) throw badRequest("File is too large to save")
  if (version !== undefined) {
    const current = await readRegularFile(resolved)
    if (fileVersion(current) !== version)
      throw conflict("The file changed on disk after you opened it")
  }
  const temporary = join(
    dirname(resolved),
    `.${basename(resolved)}.${randomBytes(6).toString("hex")}.smith-tmp`
  )
  try {
    await writeFile(temporary, bytes, { flag: "wx", mode: info.mode & 0o7777 })
    await chmod(temporary, info.mode & 0o7777)
    await rename(temporary, resolved)
  } catch (error) {
    await unlink(temporary).catch(() => {})
    throw error
  }
  return {
    path: display(normalized),
    ...placeOf(file),
    version: fileVersion(bytes),
  }
}

function searchText(value: string) {
  return value
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
}

export async function searchDirectories(
  query: string,
  baseCwd: string
): Promise<CompletionEntry[]> {
  const needle = query.trim().toLowerCase()
  const words = searchText(needle).split(" ").filter(Boolean)
  if (words.length === 0) return []
  const phrase = words.join(" ")
  const lastWord = words.at(-1)!
  const home = homedir()
  const roots = [home]
  if (!baseCwd.startsWith(home)) roots.push(baseCwd)
  const seen = new Set<string>()
  const matches: Array<{ score: number; entry: CompletionEntry }> = []
  for (const root of roots) {
    const queue: Array<{ directory: string; depth: number }> = [
      { directory: root, depth: 0 },
    ]
    while (queue.length > 0) {
      const { directory, depth } = queue.shift()!
      if (depth >= SEARCH_DEPTH) continue
      for (const entry of await entriesOf(directory)) {
        if (!entry.isDirectory() || entry.isSymbolicLink()) continue
        const name = entry.name
        if (IGNORE_DIRECTORIES.has(name) || SEARCH_IGNORE_DIRECTORIES.has(name))
          continue
        if (!needle.startsWith(".") && name.startsWith(".")) continue
        const path = join(directory, name)
        queue.push({ directory: path, depth: depth + 1 })
        const displayed = display(path)
        const nameText = searchText(name)
        if (!nameText.includes(lastWord) || seen.has(displayed)) continue
        const pathText = searchText(displayed)
        if (!words.every((word) => pathText.includes(word))) continue
        seen.add(displayed)
        const score =
          (nameText === phrase
            ? 1000
            : nameText.startsWith(phrase)
              ? 800
              : nameText.includes(phrase)
                ? 600
                : 300) -
          depth * 5
        matches.push({
          score,
          entry: {
            value: displayed,
            label: `${name}/`,
            description: displayed,
            isDirectory: true,
          },
        })
      }
    }
  }
  return matches
    .sort(
      (left, right) =>
        right.score - left.score ||
        left.entry.value.localeCompare(right.entry.value)
    )
    .slice(0, SEARCH_LIMIT)
    .map(({ entry }) => entry)
}

export async function canonicalDirectory(path: string) {
  let resolved: string
  try {
    resolved = await realpath(expandHome(path))
  } catch (error) {
    throw badRequest(
      `invalid cwd ${path}: ${error instanceof Error ? error.message : String(error)}`
    )
  }
  if (!(await stat(resolved)).isDirectory())
    throw badRequest("cwd must be a directory")
  return resolved
}
