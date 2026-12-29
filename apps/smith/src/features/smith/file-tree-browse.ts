/**
 * The rows of the file tree outside the agent's folder. Each folder loads
 * on its own (`GET /api/files/list`) when the user opens it. The tree takes
 * paths from its folder: "notes.md", "src/" (a folder), "src/app.ts".
 *
 * A folder that has not loaded has one row, "Loading…", so it shows as a
 * folder that can open. A folder that could not load has one row with the
 * error, and a folder with too many entries ends with a row that tells how
 * many are not shown. These rows cannot be selected.
 */
import type { ProjectFileListEntry } from "@/lib/smith/api"

export const TREE_LOADING_NAME = "Loading…"
const TREE_ERROR_PREFIX = "⚠ "
const TREE_MORE_PREFIX = "… "

/** Whether a row name is one of the rows that tell the state of a folder. */
export function isTreePlaceholderName(name: string) {
  return (
    name === TREE_LOADING_NAME ||
    name.startsWith(TREE_ERROR_PREFIX) ||
    name.startsWith(TREE_MORE_PREFIX)
  )
}

/** The state of one folder: loading (neither), loaded, or failed. */
export type TreeFolderState = {
  entries?: Array<ProjectFileListEntry>
  truncated?: number
  error?: string
}

/** A short text for a row name: no path, no slash. */
function shortError(message: string) {
  const text = (message.split(":")[0] || message).replaceAll("/", "∕").trim()
  return text || "Could not load"
}

export type BrowseTreeRows = {
  /** The paths for the tree. */
  paths: Array<string>
  /** The files that open when the user selects them. */
  files: Set<string>
  /** Folders with a row that have not loaded: they load when they open. */
  unloaded: Array<string>
}

/**
 * The rows of the tree from the loaded folders. `folders` maps a folder
 * path ("" for the tree's folder, "src/" for a folder in it) to its state.
 */
export function browseTreeRows(
  folders: ReadonlyMap<string, TreeFolderState>
): BrowseTreeRows {
  const paths: Array<string> = []
  const files = new Set<string>()
  const unloaded: Array<string> = []

  const addFolder = (folder: string) => {
    const state = folders.get(folder)
    const before = paths.length
    if (!state || (!state.entries && !state.error)) {
      paths.push(`${folder}${TREE_LOADING_NAME}`)
      return
    }
    if (state.error) {
      paths.push(`${folder}${TREE_ERROR_PREFIX}${shortError(state.error)}`)
      return
    }
    for (const entry of state.entries ?? []) {
      if (!entry.name || entry.name.includes("/")) continue
      if (entry.kind === "directory") {
        const child = `${folder}${entry.name}/`
        if (folders.has(child)) {
          addFolder(child)
        } else {
          paths.push(`${child}${TREE_LOADING_NAME}`)
          unloaded.push(child)
        }
        continue
      }
      const path = `${folder}${entry.name}`
      paths.push(path)
      if (entry.kind === "file") files.add(path)
    }
    if (state.truncated && state.truncated > 0)
      paths.push(
        `${folder}${TREE_MORE_PREFIX}${state.truncated.toLocaleString()} more not shown`
      )
    // An empty folder still needs its row.
    if (paths.length === before && folder) paths.push(folder)
  }

  addFolder("")
  return { paths, files, unloaded }
}

/** The folders above a path in the tree: "", "a/", "a/b/" for "a/b/c.txt". */
export function treeAncestorFolders(path: string) {
  const parts = path.split("/").filter(Boolean)
  const folders = [""]
  for (let index = 1; index < parts.length; index += 1)
    folders.push(`${parts.slice(0, index).join("/")}/`)
  return folders
}

/**
 * The order of the rows of a folder: folders, then files, then hidden
 * folders and hidden files, then the state rows.
 */
function browseTreeRank(name: string, isDirectory: boolean) {
  if (isTreePlaceholderName(name)) return 4
  return (name.startsWith(".") ? 2 : 0) + (isDirectory ? 0 : 1)
}

type BrowseTreeSortEntry = {
  segments: ReadonlyArray<string>
  isDirectory: boolean
}

/**
 * Compares two rows for the tree. The tree gives whole paths, also of the
 * "Loading…" row in a folder, so the first part that is different decides:
 * it is a folder when the path goes on.
 */
export function compareBrowseTreeRows(
  left: BrowseTreeSortEntry,
  right: BrowseTreeSortEntry
) {
  const depth = Math.min(left.segments.length, right.segments.length)
  let index = 0
  while (index < depth && left.segments[index] === right.segments[index])
    index += 1
  const leftName = left.segments[index]
  const rightName = right.segments[index]
  // A folder comes before its rows.
  if (leftName === undefined || rightName === undefined)
    return left.segments.length - right.segments.length
  return (
    browseTreeRank(
      leftName,
      left.isDirectory || index < left.segments.length - 1
    ) -
      browseTreeRank(
        rightName,
        right.isDirectory || index < right.segments.length - 1
      ) ||
    leftName.localeCompare(rightName, undefined, {
      numeric: true,
      sensitivity: "base",
    }) ||
    (leftName < rightName ? -1 : 1)
  )
}
