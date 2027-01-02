import { isOutsideFilePath } from "@/lib/smith/file-paths"

export type FileTreeHistory = {
  entries: Array<string>
  index: number
}

export const FILE_TREE_HISTORY_LIMIT = 50

export function trimFolder(path: string) {
  const trimmed = path.trim().replace(/\/+$/, "")
  return trimmed || (path.trim().startsWith("/") ? "/" : "")
}

export function fileTreeRoot(history: FileTreeHistory | null, cwd: string) {
  return history?.entries[history.index] ?? trimFolder(cwd)
}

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

export function isInsideFolder(path: string, folder: string) {
  const parent = trimFolder(folder)
  if (!parent) return false
  if (parent === "/") return path.startsWith("/") && path !== "/"
  return path.startsWith(`${parent}/`) && path.length > parent.length + 1
}

export function folderInCwd(folder: string, cwd: string) {
  const root = trimFolder(folder)
  const base = trimFolder(cwd)
  if (!base) return null
  if (root === base) return ""
  if (!isInsideFolder(root, base)) return null
  return `${root.slice(base === "/" ? 1 : base.length + 1)}/`
}

export function absoluteFilePath(tabPath: string, cwd: string) {
  if (!tabPath) return ""
  if (isOutsideFilePath(tabPath)) return tabPath
  const base = trimFolder(cwd)
  if (!base) return ""
  return base === "/" ? `/${tabPath}` : `${base}/${tabPath}`
}

export function fileFolder(path: string) {
  const slash = path.lastIndexOf("/")
  if (slash < 0) return ""
  return slash === 0 ? "/" : path.slice(0, slash)
}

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
  label: string
  path: string
}

function guessHome(path: string) {
  return path.match(/^\/(?:Users|home)\/[^/]+(?=\/|$)/)?.[0]
}

export function treeBreadcrumbs(
  folder: string,
  home?: string,
  named?: TreeBreadcrumb
): Array<TreeBreadcrumb> {
  const path = trimFolder(folder)
  if (!path.startsWith("/")) return []
  const homeFolder = home ? trimFolder(home) : guessHome(path)
  let start: TreeBreadcrumb
  let rest: string
  if (named && (path === named.path || isInsideFolder(path, named.path))) {
    start = named
    rest = path.slice(named.path.length)
  } else if (
    homeFolder &&
    (path === homeFolder || isInsideFolder(path, homeFolder))
  ) {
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
