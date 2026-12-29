/** The rows of a list of changed files as a tree of their folders. */

export type DiffTreeRow =
  | {
      kind: "folder"
      /** The whole path, for example "apps/web/src". */
      path: string
      /** The part to show: folders with only one folder in them are one row. */
      name: string
      depth: number
      /** How many changed files are in it, at all depths. */
      fileCount: number
      open: boolean
    }
  | {
      kind: "file"
      /** The place of the file in the list that came in. */
      index: number
      name: string
      depth: number
    }

type Folder = {
  path: string
  folders: Map<string, Folder>
  files: Array<{ name: string; index: number }>
}

const newFolder = (path: string): Folder => ({
  path,
  folders: new Map(),
  files: [],
})

const byName = (left: string, right: string) =>
  left.localeCompare(right, undefined, { numeric: true, sensitivity: "base" })

function fileCount(folder: Folder): number {
  let count = folder.files.length
  for (const child of folder.folders.values()) count += fileCount(child)
  return count
}

/**
 * Folders first, then files, by name. The files of a folder in `closed`, and
 * its folders, have no rows.
 */
export function diffTreeRows(
  paths: ReadonlyArray<string>,
  closed: ReadonlySet<string>
): Array<DiffTreeRow> {
  const root = newFolder("")
  paths.forEach((path, index) => {
    const parts = path.split("/").filter(Boolean)
    // A new folder that git does not track is one row: "notes/".
    const name = `${parts.pop() ?? path}${path.endsWith("/") ? "/" : ""}`
    let folder = root
    for (const part of parts) {
      let child = folder.folders.get(part)
      if (!child) {
        child = newFolder(folder.path ? `${folder.path}/${part}` : part)
        folder.folders.set(part, child)
      }
      folder = child
    }
    folder.files.push({ name, index })
  })

  const rows: Array<DiffTreeRow> = []
  const add = (folder: Folder, depth: number) => {
    const folders = [...folder.folders].toSorted(([left], [right]) =>
      byName(left, right)
    )
    for (const [part, first] of folders) {
      let name = part
      let child = first
      while (child.files.length === 0 && child.folders.size === 1) {
        const [[nextPart, next]] = child.folders
        name += `/${nextPart}`
        child = next
      }
      const open = !closed.has(child.path)
      rows.push({
        kind: "folder",
        path: child.path,
        name,
        depth,
        fileCount: fileCount(child),
        open,
      })
      if (open) add(child, depth + 1)
    }
    for (const file of folder.files.toSorted((left, right) =>
      byName(left.name, right.name)
    ))
      rows.push({ kind: "file", ...file, depth })
  }
  add(root, 0)
  return rows
}

/** The old name of a renamed file, short when it is in the same folder. */
export function shortPreviousPath(path: string, previousPath: string) {
  const folder = path.slice(0, path.lastIndexOf("/") + 1)
  const inFolder =
    previousPath.startsWith(folder) &&
    !previousPath.slice(folder.length).includes("/")
  return inFolder ? previousPath.slice(folder.length) : previousPath
}
