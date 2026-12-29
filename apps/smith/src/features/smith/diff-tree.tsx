/**
 * The files of the changes and of a commit diff, as a list of paths or as a
 * tree of folders. The diff of a file opens below its row in both.
 */
import * as React from "react"
import { ChevronDownIcon, ChevronRightIcon, ListTreeIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { TitleTooltip } from "@/components/ui/tooltip"
import {
  diffTreeRows,
  shortPreviousPath,
} from "@/features/smith/diff-tree-model"
import { createStoredChoice } from "@/features/smith/stored-choice"
import { useIsMobile } from "@/hooks/use-mobile"
import { DIFF_FILES_STORAGE_KEY } from "@/lib/smith/storage"

const filesView = createStoredChoice(DIFF_FILES_STORAGE_KEY, ["list", "tree"])

const ROW_PADDING_PX = 12
const INDENT_PX = 14

/** The space before a row of the tree. */
export function diffTreeIndent(depth: number) {
  return { paddingLeft: ROW_PADDING_PX + depth * INDENT_PX }
}

export function DiffTreeButton() {
  const isTree = filesView.useChoice() === "tree"
  const isMobile = useIsMobile()
  return (
    <TitleTooltip title={isTree ? "Show as list" : "Show as tree"}>
      <Button
        variant="ghost"
        size={isMobile ? "icon" : "icon-sm"}
        aria-label="Show as tree"
        aria-pressed={isTree}
        className="text-muted-foreground hover:bg-muted/50 aria-pressed:bg-muted aria-pressed:text-foreground"
        onClick={() => filesView.choose(isTree ? "list" : "tree")}
      >
        <ListTreeIcon />
      </Button>
    </TitleTooltip>
  )
}

/** The folders of the tree that the user closed. `scope` names the list. */
export function useClosedDiffFolders(scope: string) {
  const [state, setState] = React.useState<{
    scope: string
    closed: ReadonlySet<string>
  }>({ scope, closed: new Set() })
  const closed: ReadonlySet<string> =
    state.scope === scope ? state.closed : new Set()
  return {
    closed,
    setClosed: (folders: Iterable<string>) =>
      setState({ scope, closed: new Set(folders) }),
  }
}

/** The files of an accordion, with rows for the folders in the tree. */
export function DiffFileRows<T>({
  files,
  pathOf,
  folders,
  children,
}: {
  files: ReadonlyArray<T>
  pathOf: (file: T) => string
  folders: ReturnType<typeof useClosedDiffFolders>
  /** `depth` is undefined in the list: then the row shows the whole path. */
  children: (
    file: T,
    index: number,
    depth: number | undefined
  ) => React.ReactNode
}) {
  const isTree = filesView.useChoice() === "tree"
  if (!isTree)
    return files.map((file, index) => children(file, index, undefined))

  const paths = files.map(pathOf)
  const { closed, setClosed } = folders
  const toggle = (path: string, all: boolean) => {
    const opens = closed.has(path)
    if (all) {
      // An Option-click opens or closes all folders.
      setClosed(
        opens
          ? []
          : diffTreeRows(paths, new Set()).flatMap((row) =>
              row.kind === "folder" ? [row.path] : []
            )
      )
      return
    }
    const next = new Set(closed)
    if (opens) next.delete(path)
    else next.add(path)
    setClosed(next)
  }

  return diffTreeRows(paths, closed).map((row) => {
    if (row.kind === "file") {
      const file = files[row.index]
      return file === undefined ? null : children(file, row.index, row.depth)
    }
    const Chevron = row.open ? ChevronDownIcon : ChevronRightIcon
    return (
      <button
        key={`folder:${row.path}`}
        type="button"
        data-diff-folder={row.path}
        aria-expanded={row.open}
        title={row.path}
        style={diffTreeIndent(row.depth)}
        className="flex min-h-8 w-full min-w-0 items-center gap-2 border-b border-border/70 pr-3 text-left text-[13px] text-muted-foreground outline-none hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset"
        onClick={(event) => toggle(row.path, event.altKey)}
      >
        <Chevron className="size-4 shrink-0" />
        <span className="min-w-0 flex-1 truncate">{row.name}</span>
        <span className="shrink-0 text-xs tabular-nums">{row.fileCount}</span>
      </button>
    )
  })
}

/** The path of a file, or its name in the tree, where the folders are above. */
export function DiffFileName({
  path,
  previousPath,
  inTree,
}: {
  path: string
  previousPath: string | undefined
  inTree: boolean
}) {
  const name = inTree
    ? path.slice(path.replace(/\/$/, "").lastIndexOf("/") + 1)
    : path
  return (
    <span
      className="min-w-0 flex-1 truncate text-left"
      title={previousPath ? `${previousPath} → ${path}` : path}
    >
      {previousPath ? (
        <>
          <span className="text-muted-foreground">
            {inTree ? shortPreviousPath(path, previousPath) : previousPath}
          </span>
          <span className="text-muted-foreground/70"> → </span>
        </>
      ) : null}
      {name}
    </span>
  )
}
