export function isOutsideFilePath(path: string) {
  return path.startsWith("/") || path === "~" || path.startsWith("~/")
}

export function displayFilePath(path: string, home?: string) {
  const trimmedHome = home?.replace(/\/+$/, "")
  if (trimmedHome) {
    if (path === trimmedHome) return "~"
    if (path.startsWith(`${trimmedHome}/`))
      return `~${path.slice(trimmedHome.length)}`
    return path
  }
  return path.replace(/^\/(?:Users|home)\/[^/]+(?=\/|$)/, "~")
}

export function fileTabPath(path: string, cwd: string) {
  const trimmed = path.trim().replace(/^\.\//, "")
  const folder = cwd.trim().replace(/\/+$/, "")
  if (folder && trimmed.startsWith(`${folder}/`)) {
    const inside = trimmed.slice(folder.length + 1)
    if (inside) return inside
  }
  return trimmed
}
