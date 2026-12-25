import { Input } from "../ui/input.tsx"
import { Textarea } from "../ui/textarea.tsx"
import { Button } from "../ui/button.tsx"
import { withAbortSignal } from "@earendil-works/pi-roam/v1"
import { useAction } from "@earendil-works/pi-roam/v1/web"
import {
  useLayoutEffect,
  useCallback,
  useEffect,
  useEffectEvent,
  useState,
  type MouseEvent,
} from "react"
import { Back, External, date } from "./parts.tsx"
import type { RepoProps, LeaveGuard } from "./index.tsx"
import {
  bodyLimit,
  labelLimit,
  titleLimit,
  type Change,
  type Detail,
} from "./contract.ts"
import styles from "./github.module.css"

const verbs = {
  create: "Create issue",
  comment: "Post comment",
  close: "Close as completed",
  not_planned: "Close as not planned",
  reopen: "Reopen issue",
}
export function Issue({
  at,
  api,
  repo,
  account,
  initial,
  beforeLeave,
  back,
}: RepoProps & {
  repo: string
  account?: string
  initial: number | "new"
  beforeLeave: LeaveGuard
  back: (changed: boolean) => void
}) {
  const [number, open] = useState(initial)
  const [revision, refresh] = useState(0)
  const [detail, show] = useState<Detail | null>()
  const [title, setTitle] = useState("")
  const [body, setBody] = useState("")
  const [labels, setLabels] = useState("")
  const [notice, setNotice] = useState("")
  const [locked, lock] = useState(false)
  const read = useAction()
  const write = useAction()
  const load = useEffectEvent((number: number, signal: AbortSignal) =>
    read.overlap((ctx) =>
      api.issue({ at, repo, number }, withAbortSignal(signal, ctx))
    )
  )
  useEffect(() => {
    if (number === "new") return
    const controller = new AbortController()
    show(undefined)
    void load(number, controller.signal).then((response) => {
      if (!controller.signal.aborted)
        show(response.kind === "done" ? (response.value.detail ?? null) : null)
    })
    return () => controller.abort()
  }, [number, revision])
  const creating = number === "new"
  // Switching sections unmounts the editor just like going back. Guard both
  // paths without retaining the title, comment or labels outside this view.
  const dirty = !!(body || (creating && (title || labels)))
  const pending = write.pending
  const leave = useCallback(
    () => !pending && (!dirty || window.confirm("Discard the unsent draft?")),
    [pending, dirty]
  )
  useLayoutEffect(() => {
    beforeLeave.current = leave
    return () => {
      beforeLeave.current = undefined
    }
  }, [beforeLeave, leave])
  const disabled = write.pending || locked
  const target = creating ? repo : `${repo}#${number}`
  // Only the native button gesture can reach the mutation. Neither a route,
  // a form submission, an effect nor a completed read can approve a write.
  async function confirm(e: MouseEvent, change: Change) {
    if (!e.isTrusted || !account || disabled) return
    if (
      !window.confirm(
        `${verbs[change.kind]} on ${target} as @${account}?\n\nThis changes GitHub for everyone with access to this repository.`
      )
    )
      return
    setNotice("")
    const answer = await write.run((ctx) =>
      api.applyIssue({ at, repo, account, change, confirmed: true }, ctx)
    )
    if (
      answer.kind !== "done" ||
      answer.value.outcome !== "done" ||
      !answer.value.number
    ) {
      lock(true)
      setNotice(
        answer.kind === "done" && answer.value.outcome === "blocked"
          ? "Not sent. Check your account, repository, issue state and input, then return to the list."
          : "Outcome unknown. Check GitHub before submitting anything else. This request won't be retried."
      )
      return
    }
    if (change.kind === "comment" || change.kind === "create") setBody("")
    setNotice(
      change.kind === "comment"
        ? "Comment posted."
        : change.kind === "create"
          ? `Issue #${answer.value.number} created.`
          : "Issue updated."
    )
    show(undefined)
    open(answer.value.number)
    refresh((n) => n + 1)
  }
  return (
    <div className={styles.list}>
      <div className={styles.actions}>
        <Back
          label="Issues"
          disabled={pending}
          onClick={() => {
            if (leave()) back(!!notice)
          }}
        />
        <External
          url={`https://github.com/${repo}/issues${creating ? "" : `/${number}`}`}
          label={target}
        />
      </div>
      {notice && (
        <div role="status" className={styles.status}>
          {notice}
        </div>
      )}
      <div className={styles.issue}>
        {creating ? (
          <h3>New issue</h3>
        ) : detail === undefined ? (
          <p>Loading issue…</p>
        ) : !detail ? (
          <p>Could not read this issue. Check the origin and GitHub access.</p>
        ) : (
          <>
            <h3>{detail.title}</h3>
            <span className={styles.meta}>
              {detail.state} {detail.reason.replaceAll("_", " ").toLowerCase()}{" "}
              · {detail.author} · {date(detail.created)}
            </span>
            {detail.labels.map((name, i) => (
              <span className={styles.tag} key={i}>
                {name}
              </span>
            ))}
            {detail.assignees.length > 0 && (
              <span className={styles.meta}>
                Assigned to {detail.assignees.join(", ")}
              </span>
            )}
            <p>{detail.body || "No description."}</p>
            {account && (
              <div className={styles.controls}>
                {(detail.state === "closed"
                  ? (["reopen"] as const)
                  : (["close", "not_planned"] as const)
                ).map((kind) => (
                  <Button
                    variant="outline"
                    size="sm"
                    key={kind}
                    disabled={disabled}
                    onClick={(e) => void confirm(e, { kind, number })}
                  >
                    {verbs[kind]}…
                  </Button>
                ))}
              </div>
            )}
            <strong>Comments</strong>
            {!detail.comments.length && <p>No comments yet.</p>}
            {detail.comments.map((comment, i) => (
              <article key={i}>
                <span className={styles.meta}>
                  {comment.author || "Deleted account"} ·{" "}
                  {date(comment.created)}
                </span>
                <p>{comment.body}</p>
              </article>
            ))}
          </>
        )}
        {account && (creating || detail) && (
          <div className={styles.editor}>
            {creating && (
              <>
                <Input
                  disabled={disabled}
                  aria-label="Issue title"
                  maxLength={titleLimit}
                  placeholder="Title"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                />
                <Input
                  disabled={disabled}
                  aria-label="Issue labels"
                  maxLength={labelLimit}
                  placeholder="Labels, comma separated (optional)"
                  value={labels}
                  onChange={(e) => setLabels(e.target.value)}
                />
              </>
            )}
            <Textarea
              disabled={disabled}
              aria-label={creating ? "Issue description" : "Comment"}
              maxLength={bodyLimit}
              rows={6}
              placeholder={
                creating ? "Description (optional)" : "Leave a comment"
              }
              value={body}
              onChange={(e) => setBody(e.target.value)}
            />
            <span className={styles.meta}>
              @{account} · {body.length}/{bodyLimit}
            </span>
            <Button
              variant="outline"
              size="sm"
              disabled={disabled || !(creating ? title : body).trim()}
              onClick={(e) =>
                void confirm(
                  e,
                  creating
                    ? { kind: "create", title, labels, body }
                    : { kind: "comment", number, body }
                )
              }
            >
              {creating ? "Create issue" : "Post comment"}…
            </Button>
          </div>
        )}
      </div>
    </div>
  )
}
