import { absoluteFilePath } from "@/lib/smith/file-tree-nav"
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
