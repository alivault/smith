import { absoluteFilePath, isInsideFolder } from "@/lib/smith/file-tree-nav"
import { fileTabPath, isOutsideFilePath } from "@/lib/smith/file-paths"

export type FileTreeMenuTarget = {
  absolutePath: string
  tabPath: string
  relativePath: string | undefined
  isFolder: boolean
}

export function fileTreeMenuTarget(
  treePath: string,
  root: string,
  cwd: string
): FileTreeMenuTarget {
  const isFolder = treePath.endsWith("/")
  const absolutePath = absoluteFilePath(treePath.replace(/\/+$/, ""), root)
  const tabPath = fileTabPath(absolutePath, cwd)
  return {
    absolutePath,
    tabPath,
    relativePath: isOutsideFilePath(tabPath) ? undefined : tabPath,
    isFolder,
  }
}

export function fileMention({
  relativePath,
  absolutePath,
  isFolder,
}: FileTreeMenuTarget) {
  const path = `${relativePath ?? absolutePath}${isFolder ? "/" : ""}`
  return /\s/.test(path) ? `@"${path}"` : `@${path}`
}

export function newEntryFolder({ absolutePath, isFolder }: FileTreeMenuTarget) {
  if (isFolder) return absolutePath
  return absolutePath.slice(0, absolutePath.lastIndexOf("/")) || "/"
}

export type FileMove = { from: string; to?: string }

export function isMovedFile(tabPath: string, { from }: FileMove, cwd: string) {
  const path = absoluteFilePath(tabPath, cwd)
  return path === from || isInsideFolder(path, from)
}

export function movedTabPath(tabPath: string, move: FileMove, cwd: string) {
  if (!move.to || !isMovedFile(tabPath, move, cwd)) return tabPath
  const rest = absoluteFilePath(tabPath, cwd).slice(move.from.length)
  return fileTabPath(`${move.to}${rest}`, cwd)
}

export function nameWithoutExtensionLength(name: string) {
  const dot = name.lastIndexOf(".")
  return dot > 0 ? dot : name.length
}
