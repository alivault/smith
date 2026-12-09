/**
 * Paths of the file viewer's tabs. A file inside the agent's folder has its
 * path from that folder ("src/app.ts"). A file outside it has its absolute
 * path ("/etc/hosts"): the server (`/api/files/exists`, `open_file`) sends
 * absolute paths for these files, also for a path from `~`.
 */

/** Whether a tab path names a file outside the agent's folder. */
export function isOutsideFilePath(path: string) {
  return path.startsWith("/") || path === "~" || path.startsWith("~/")
}

/**
 * The path to show for a file: a path from the folder as it is, and an
 * absolute path with `~` for the home folder. Without `home`, a path in
 * `/Users/<name>` or `/home/<name>` is in a home folder.
 */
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

/**
 * The tab key of a file of an agent in `cwd`: an absolute path inside `cwd`
 * becomes its path from `cwd`, so a file has one tab. Other paths stay as
 * they are.
 */
export function fileTabPath(path: string, cwd: string) {
  const trimmed = path.trim().replace(/^\.\//, "")
  const folder = cwd.trim().replace(/\/+$/, "")
  if (folder && trimmed.startsWith(`${folder}/`)) {
    const inside = trimmed.slice(folder.length + 1)
    if (inside) return inside
  }
  return trimmed
}
