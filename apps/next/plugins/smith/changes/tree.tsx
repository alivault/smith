import { lastName } from "@earendil-works/pi-roam/v1"
import type { ChangedFile, ChangedFiles } from "@earendil-works/pi-roam/v1/vcs"
import { useMemo, useState } from "react"
import { Letter } from "../history/commit.tsx"
import { FileIcon } from "../ui/file-icon.tsx"
import {
  CheckIcon,
  ChevronRightIcon,
  FolderIcon,
  MessageSquareIcon,
} from "../ui/icons.ts"
import styles from "./changes.module.css"

export const kinds = {
  added: "added",
  copied: "added",
  modified: "changed",
  typechange: "changed",
  deleted: "deleted",
  renamed: "renamed",
} as const

type Folder = {
  path: string
  name: string
  folders: Map<string, Folder>
  files: ChangedFile[]
  /** A new folder whose files are listed only once it is opened. */
  whole?: number
}
const folder = (path: string, name: string): Folder => ({
  path,
  name,
  folders: new Map(),
  files: [],
})

/** The folders of the changed files. One that only holds another is one row. */
function treeOf({ files, folders }: ChangedFiles) {
  const root = folder("", "")
  const at = (parts: readonly string[]) => {
    let here = root
    for (const part of parts) {
      let next = here.folders.get(part)
      if (!next) {
        next = folder(here.path ? `${here.path}/${part}` : part, part)
        here.folders.set(part, next)
      }
      here = next
    }
    return here
  }
  for (const file of files)
    at(file.path.split("/").slice(0, -1)).files.push(file)
  for (const { path, files } of folders) at(path.split("/")).whole = files
  const join = (each: Folder): Folder => {
    const inner = [...each.folders.values()].map(join)
    const [only] = inner
    if (each.path && only && inner.length === 1 && !each.files.length)
      return { ...only, name: `${each.name}/${only.name}` }
    inner.sort((a, b) => a.name.localeCompare(b.name))
    return { ...each, folders: new Map(inner.map((it) => [it.path, it])) }
  }
  return join(root)
}

type Shared = {
  picked: string | undefined
  comments: (path: string) => number
  viewed: (path: string) => boolean
  onPick: (path: string) => void
}
/** The changed files by folder. A click goes to a file's diff. */
export function Tree({
  changed,
  ...shared
}: Shared & { changed: ChangedFiles }) {
  const root = useMemo(() => treeOf(changed), [changed])
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set())
  return (
    <div className={styles.tree} data-smith-changed-tree="">
      <Rows
        {...shared}
        folder={root}
        depth={0}
        closed={closed}
        onClose={(path) =>
          setClosed((now) => {
            const next = new Set(now)
            if (!next.delete(path)) next.add(path)
            return next
          })
        }
      />
    </div>
  )
}

function Rows({
  folder,
  depth,
  closed,
  onClose,
  ...shared
}: Shared & {
  folder: Folder
  depth: number
  closed: ReadonlySet<string>
  onClose: (path: string) => void
}) {
  const { picked, comments, viewed, onPick } = shared
  const indent = { paddingInlineStart: 10 + depth * 14 }
  return (
    <>
      {[...folder.folders.values()].map((each) => {
        const open = !closed.has(each.path)
        const count = each.whole
        return (
          <div key={each.path}>
            <button
              type="button"
              style={indent}
              title={each.path}
              aria-expanded={count ? undefined : open}
              aria-current={picked === each.path || undefined}
              onClick={() => (count ? onPick(each.path) : onClose(each.path))}
            >
              <ChevronRightIcon
                aria-hidden="true"
                className={styles.chevron}
                style={count ? { visibility: "hidden" } : undefined}
              />
              <FolderIcon className="size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate">{each.name}</span>
              {count && (
                <span className="shrink-0 text-xs text-muted-foreground">
                  {count} new
                </span>
              )}
            </button>
            {open && !count && (
              <Rows
                {...shared}
                folder={each}
                depth={depth + 1}
                closed={closed}
                onClose={onClose}
              />
            )}
          </div>
        )
      })}
      {folder.files.map(({ path, status }) => {
        const said = comments(path)
        const done = viewed(path)
        return (
          <button
            key={path}
            type="button"
            style={{ paddingInlineStart: 10 + depth * 14 + 22 }}
            title={path}
            aria-current={picked === path || undefined}
            data-viewed={done || undefined}
            onClick={() => onPick(path)}
          >
            <FileIcon name={lastName(path)} />
            <span className="min-w-0 flex-1 truncate">{lastName(path)}</span>
            {said > 0 && (
              <span className="inline-flex shrink-0 items-center gap-1 text-xs text-warning tabular-nums">
                <MessageSquareIcon aria-hidden="true" className="size-3" />
                {said}
              </span>
            )}
            {done && (
              <CheckIcon
                aria-label="Viewed"
                className="size-3.5 shrink-0 text-success"
              />
            )}
            <Letter kind={kinds[status]} />
          </button>
        )
      })}
    </>
  )
}
