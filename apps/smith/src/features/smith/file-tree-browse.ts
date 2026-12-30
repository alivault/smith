import type { ProjectFileListEntry } from "@/lib/smith/api"

export const TREE_LOADING_NAME = "Loading…"
const TREE_ERROR_PREFIX = "⚠ "
const TREE_MORE_PREFIX = "… "

export function isTreePlaceholderName(name: string) {
  return (
    name === TREE_LOADING_NAME ||
    name.startsWith(TREE_ERROR_PREFIX) ||
    name.startsWith(TREE_MORE_PREFIX)
  )
}

export type TreeFolderState = {
  entries?: Array<ProjectFileListEntry>
  truncated?: number
  error?: string
}

function shortError(message: string) {
  const text = (message.split(":")[0] || message).replaceAll("/", "∕").trim()
  return text || "Could not load"
}

export type BrowseTreeRows = {
  paths: Array<string>
  files: Set<string>
  unloaded: Array<string>
}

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
    if (paths.length === before && folder) paths.push(folder)
  }

  addFolder("")
  return { paths, files, unloaded }
}

export function treeAncestorFolders(path: string) {
  const parts = path.split("/").filter(Boolean)
  const folders = [""]
  for (let index = 1; index < parts.length; index += 1)
    folders.push(`${parts.slice(0, index).join("/")}/`)
  return folders
}

function browseTreeRank(name: string, isDirectory: boolean) {
  if (isTreePlaceholderName(name)) return 4
  return (name.startsWith(".") ? 2 : 0) + (isDirectory ? 0 : 1)
}

type BrowseTreeSortEntry = {
  segments: ReadonlyArray<string>
  isDirectory: boolean
}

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
