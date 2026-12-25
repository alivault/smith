import { Button } from "../ui/button.tsx"
import { withAbortSignal } from "@earendil-works/pi-roam/v1"
import { useAction } from "@earendil-works/pi-roam/v1/web"
import { Fragment, useState, useEffect, useEffectEvent } from "react"
import { MessageSquarePlusIcon } from "../ui/icons.ts"
import { Textarea } from "../ui/textarea.tsx"
import { pullKey, setNote, useNotes } from "./pending.ts"
import type { RepoProps } from "./index.tsx"
import {
  type ChangedFiles,
  type Revision,
  fileLimit,
  pageSize,
  detailLink,
} from "./inspection.ts"
import { diffRows } from "./diff.ts"
import styles from "./github.module.css"

type Props = RepoProps & {
  repo: string
  id: number
  revision: Revision
  commentable: boolean
}
export function Counts({ added, removed }: { added: number; removed: number }) {
  return (
    <span
      className={styles.counts}
      aria-label={`${added} additions, ${removed} deletions`}
    >
      <span>+{added}</span> <span>−{removed}</span>
    </span>
  )
}
export function Files(props: Props) {
  const [index, select] = useState(0)
  const page = Math.floor(index / pageSize) + 1
  const total = Math.min(props.revision.files, fileLimit)
  return (
    <section className={styles.files} aria-label="Changed files">
      <div className={styles.actions}>
        <Button
          size="sm"
          variant="outline"
          disabled={index === 0}
          onClick={() => select(index - 1)}
        >
          ← Previous
        </Button>
        <span>
          {index + 1} of {total}
        </span>
        <Button
          size="sm"
          variant="outline"
          disabled={index + 1 >= total}
          onClick={() => select(index + 1)}
        >
          Next →
        </Button>
      </div>
      {total < props.revision.files && (
        <p>GitHub only lists the first {total} files here.</p>
      )}
      {total > pageSize && (
        <label>
          File range{" "}
          <select
            value={page}
            onChange={(e) => select((Number(e.target.value) - 1) * pageSize)}
          >
            {Array.from({ length: Math.ceil(total / pageSize) }, (_, i) => (
              <option key={i} value={i + 1}>
                {i * pageSize + 1}–{Math.min((i + 1) * pageSize, total)}
              </option>
            ))}
          </select>
        </label>
      )}
      <Page key={page} {...props} page={page} index={index} select={select} />
      <a
        href={`${detailLink(props.repo, "prs", props.id)}/files`}
        target="_blank"
        rel="noreferrer"
      >
        Full diff on GitHub ↗
      </a>
    </section>
  )
}
function Page({
  api,
  at,
  repo,
  id,
  revision,
  page,
  index,
  select,
  commentable,
}: Props & { page: number; index: number; select: (n: number) => void }) {
  const { overlap } = useAction()
  const [files, setFiles] = useState<ChangedFiles | null>()
  const read = useEffectEvent((signal: AbortSignal) =>
    overlap((ctx) =>
      api.files(
        { at, repo, number: id, revision, page },
        withAbortSignal(signal, ctx)
      )
    )
  )
  useEffect(() => {
    const controller = new AbortController()
    void read(controller.signal).then((result) => {
      if (controller.signal.aborted) return
      setFiles(result.kind === "done" ? (result.value.files ?? null) : null)
    })
    return () => controller.abort()
  }, [repo, id, page, revision])
  if (files === undefined) return <p role="status">Loading changed files…</p>
  const file = files?.[index % pageSize]
  if (!files || !file)
    return (
      <p role="status">
        Can’t load these files. Refresh the pull request to check for new
        commits, or open the diff on GitHub.
      </p>
    )
  return (
    <>
      <select
        aria-label="Changed file"
        value={index % pageSize}
        onChange={(e) => select((page - 1) * pageSize + Number(e.target.value))}
      >
        {files.map((row, i) => (
          <option key={i} value={i}>
            {row.path} · +{row.added} −{row.removed}
          </option>
        ))}
      </select>
      <div aria-live="polite">
        <span className={styles.tag}>{file.status}</span> <Counts {...file} />
        <code>
          {file.previous && (
            <>
              <bdi>{file.previous}</bdi> →{" "}
            </>
          )}
          <bdi>{file.path}</bdi>
        </code>
      </div>
      {file.patch ? (
        <Diff
          key={index}
          file={file}
          pull={commentable ? pullKey(repo, id) : undefined}
          oid={revision.head}
        />
      ) : (
        <p>
          No patch supplied. The file may be binary, renamed without edits, or
          too large.
        </p>
      )}
      {file.truncated && (
        <span className={styles.meta}>
          Partial patch. Some lines aren’t shown.
        </span>
      )}
    </>
  )
}

function Diff({
  file,
  pull,
  oid,
}: {
  file: ChangedFiles[number]
  /** Absent when it takes no comments. */
  pull: string | undefined
  oid: string
}) {
  const notes = useNotes(pull ?? "", oid)
  const [writing, setWriting] = useState<{ key: string; body: string }>()
  const rows = diffRows(file.patch)
  return (
    <div
      className={styles.diff}
      tabIndex={0}
      role="region"
      aria-label="Unified diff preview"
      onKeyDown={(event) => {
        // Up and down go from line to line. Enter opens a comment.
        const step = { ArrowDown: 1, ArrowUp: -1 }[event.key]
        if (!step || event.target instanceof HTMLTextAreaElement) return
        const all = [
          ...event.currentTarget.querySelectorAll<HTMLElement>("[data-line]"),
        ]
        const at = all.indexOf(document.activeElement as HTMLElement)
        const next = all[Math.min(all.length - 1, Math.max(0, at + step))]
        if (!next) return
        event.preventDefault()
        next.focus()
      }}
    >
      {rows.map((row, i) => {
        const side = row.kind === "remove" ? "LEFT" : "RIGHT"
        const line = row.after ?? row.before
        const key = `${side}:${line}`
        const note = notes.find(
          (each) =>
            each.path === file.path && each.side === side && each.line === line
        )
        const open = writing?.key === key
        const save = (body: string) => {
          if (pull && line)
            setNote(pull, oid, {
              path: file.path,
              side,
              line,
              body,
              text: row.text,
            })
          setWriting(undefined)
        }
        return (
          <Fragment key={i}>
            <div data-kind={row.kind}>
              {pull && line ? (
                <button
                  type="button"
                  data-line=""
                  tabIndex={-1}
                  className={styles.lineButton}
                  aria-label={`Comment on line ${line}`}
                  title="Comment on this line"
                  onClick={() => setWriting({ key, body: note?.body ?? "" })}
                >
                  <span>{row.before}</span>
                  <span>{row.after}</span>
                  <MessageSquarePlusIcon aria-hidden="true" />
                </button>
              ) : (
                <>
                  <span aria-hidden="true">{row.before}</span>
                  <span aria-hidden="true">{row.after}</span>
                </>
              )}
              <span>
                {row.text}
                {"\n"}
              </span>
            </div>
            {(open || note) && line && (
              <div className={styles.lineNote}>
                {open ? (
                  <>
                    <Textarea
                      autoFocus
                      aria-label={`Comment on line ${line}`}
                      placeholder="Comment on this line"
                      rows={2}
                      maxLength={4000}
                      value={writing.body}
                      onChange={(event) =>
                        setWriting({ key, body: event.currentTarget.value })
                      }
                    />
                    <span>
                      <Button
                        size="sm"
                        disabled={!writing.body.trim()}
                        onClick={() => save(writing.body)}
                      >
                        Add to review
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setWriting(undefined)}
                      >
                        Cancel
                      </Button>
                    </span>
                  </>
                ) : (
                  <>
                    <p>{note!.body}</p>
                    <span>
                      <span className={styles.meta}>Sent with your review</span>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setWriting({ key, body: note!.body })}
                      >
                        Edit
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => save("")}
                      >
                        Remove
                      </Button>
                    </span>
                  </>
                )}
              </div>
            )}
          </Fragment>
        )
      })}
    </div>
  )
}
