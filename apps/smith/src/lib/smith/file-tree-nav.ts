/**
 * The folder that the file viewer's tree shows, and its history, like the
 * Back and Forward buttons of Finder. The tree starts at the agent's folder
 * (`cwd`). Folders are absolute paths without a trailing slash ("/" is the
 * root folder).
 */
import { isOutsideFilePath } from "@/lib/smith/file-paths"

/** The folders that the tree showed; `entries[index]` is the current one. */
export type FileTreeHistory = {
  entries: Array<string>
  index: number
}

/** The most folders that the history keeps. */
export const FILE_TREE_HISTORY_LIMIT = 50

/** A folder path without a trailing slash; "/" stays "/". */
export function trimFolder(path: string) {
  const trimmed = path.trim().replace(/\/+$/, "")
  return trimmed || (path.trim().startsWith("/") ? "/" : "")
}

/** The folder that the tree shows: the current history entry, or `cwd`. */
export function fileTreeRoot(history: FileTreeHistory | null, cwd: string) {
  return history?.entries[history.index] ?? trimFolder(cwd)
}

/**
 * Go to `folder`: it becomes the current entry, after the current one. The
 * folders after the current one (the Forward list) are gone, as in a
 * browser. The oldest folders go when there are more than `limit`.
 */
export function pushFileTreeRoot(
  history: FileTreeHistory | null,
  cwd: string,
  folder: string,
  limit = FILE_TREE_HISTORY_LIMIT
): FileTreeHistory {
  const target = trimFolder(folder)
  const base = history ?? { entries: [trimFolder(cwd)], index: 0 }
  if (!target || base.entries[base.index] === target) return base
  const entries = [...base.entries.slice(0, base.index + 1), target]
  const kept = entries.slice(Math.max(0, entries.length - limit))
  return { entries: kept, index: kept.length - 1 }
}

export function canGoBack(history: FileTreeHistory | null) {
  return Boolean(history && history.index > 0)
}

export function canGoForward(history: FileTreeHistory | null) {
  return Boolean(history && history.index < history.entries.length - 1)
}

export function goBack(history: FileTreeHistory | null) {
  if (!history || !canGoBack(history)) return history
  return { ...history, index: history.index - 1 }
}

export function goForward(history: FileTreeHistory | null) {
  if (!history || !canGoForward(history)) return history
  return { ...history, index: history.index + 1 }
}

/** The parent of a folder, or null for "/". */
export function parentFolder(folder: string) {
  const trimmed = trimFolder(folder)
  if (!trimmed || trimmed === "/") return null
  const slash = trimmed.lastIndexOf("/")
  if (slash < 0) return null
  return slash === 0 ? "/" : trimmed.slice(0, slash)
}

/** Whether `path` is inside `folder` (not the folder itself). */
export function isInsideFolder(path: string, folder: string) {
  const parent = trimFolder(folder)
  if (!parent) return false
  if (parent === "/") return path.startsWith("/") && path !== "/"
  return path.startsWith(`${parent}/`) && path.length > parent.length + 1
}

/**
 * The path of `folder` from `cwd`, with a trailing slash ("src/lib/"), ""
 * for `cwd` itself, or null when `folder` is not in `cwd`.
 */
export function folderInCwd(folder: string, cwd: string) {
  const root = trimFolder(folder)
  const base = trimFolder(cwd)
  if (!base) return null
  if (root === base) return ""
  if (!isInsideFolder(root, base)) return null
  return `${root.slice(base === "/" ? 1 : base.length + 1)}/`
}

/**
 * The absolute path of a file tab: a path from `cwd` gets `cwd` before it.
 * An outside file has its absolute path already.
 */
export function absoluteFilePath(tabPath: string, cwd: string) {
  if (!tabPath) return ""
  if (isOutsideFilePath(tabPath)) return tabPath
  const base = trimFolder(cwd)
  if (!base) return ""
  return base === "/" ? `/${tabPath}` : `${base}/${tabPath}`
}

/** The folder of a file path, or "" for a path without a folder. */
export function fileFolder(path: string) {
  const slash = path.lastIndexOf("/")
  if (slash < 0) return ""
  return slash === 0 ? "/" : path.slice(0, slash)
}

/**
 * The history after a file opens. A file inside the tree's folder keeps
 * the history (the tree expands to it). A file outside it moves the tree
 * to the file's folder and adds it to the history. Reveal in Tree uses it
 * too.
 */
export function followFile(
  history: FileTreeHistory | null,
  cwd: string,
  tabPath: string
): FileTreeHistory | null {
  const absolute = absoluteFilePath(tabPath, cwd)
  if (!absolute.startsWith("/")) return history
  const root = fileTreeRoot(history, cwd)
  if (isInsideFolder(absolute, root)) return history
  const folder = fileFolder(absolute)
  if (!folder) return history
  return pushFileTreeRoot(history, cwd, folder)
}

/** A history from storage, or null when it is not valid. */
export function cleanFileTreeHistory(value: unknown): FileTreeHistory | null {
  if (!value || typeof value !== "object") return null
  const entry = value as Partial<FileTreeHistory>
  if (!Array.isArray(entry.entries)) return null
  const entries = entry.entries
    .filter(
      (path): path is string => typeof path === "string" && path.startsWith("/")
    )
    .map(trimFolder)
    .slice(-FILE_TREE_HISTORY_LIMIT)
  if (entries.length === 0) return null
  const index =
    typeof entry.index === "number" && Number.isInteger(entry.index)
      ? Math.min(entries.length - 1, Math.max(0, entry.index))
      : entries.length - 1
  return { entries, index }
}

export type TreeBreadcrumb = {
  /** The text: a folder name, "~" for home, or "/" for the root folder. */
  label: string
  /** The absolute path of the folder. */
  path: string
}

/** The home folder of a path: `/Users/<name>` or `/home/<name>`. */
function guessHome(path: string) {
  return path.match(/^\/(?:Users|home)\/[^/]+(?=\/|$)/)?.[0]
}

/**
 * The parts of the path bar for `folder`: "~" for the home folder (or "/"
 * outside it), then one part for each folder name. Without `home`, a path
 * in `/Users/<name>` or `/home/<name>` is in a home folder.
 */
export function treeBreadcrumbs(
  folder: string,
  home?: string
): Array<TreeBreadcrumb> {
  const path = trimFolder(folder)
  if (!path.startsWith("/")) return []
  const homeFolder = home ? trimFolder(home) : guessHome(path)
  let start: TreeBreadcrumb
  let rest: string
  if (homeFolder && (path === homeFolder || isInsideFolder(path, homeFolder))) {
    start = { label: "~", path: homeFolder }
    rest = path.slice(homeFolder.length)
  } else {
    start = { label: "/", path: "/" }
    rest = path
  }
  const crumbs = [start]
  let current = start.path === "/" ? "" : start.path
  for (const name of rest.split("/").filter(Boolean)) {
    current = `${current}/${name}`
    crumbs.push({ label: name, path: current })
  }
  return crumbs
}

/**
 * Fit the path bar into `max` parts: the first part, an ellipsis menu with
 * the hidden middle parts, and the last parts. `hidden` is empty when all
 * parts fit.
 */
export function collapseBreadcrumbs<T>(crumbs: Array<T>, max = 4) {
  const limit = Math.max(3, max)
  if (crumbs.length <= limit)
    return { head: crumbs, hidden: [] as Array<T>, tail: [] as Array<T> }
  const tailCount = limit - 2
  return {
    head: crumbs.slice(0, 1),
    hidden: crumbs.slice(1, crumbs.length - tailCount),
    tail: crumbs.slice(crumbs.length - tailCount),
  }
}
