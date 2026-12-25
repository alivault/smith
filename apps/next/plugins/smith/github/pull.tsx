import { Menu } from "@earendil-works/pi-roam/v1/web"
import { type ReactNode, useState } from "react"
import { gitChanged } from "../history/bar.tsx"
import { Button } from "../ui/button.tsx"
import { Checkbox } from "../ui/checkbox.tsx"
import { footer, Frame, Said } from "../ui/frame.tsx"
import {
  ChevronRightIcon,
  EllipsisIcon,
  GitBranchIcon,
  GitMergeIcon,
  LoaderCircleIcon,
  MessageSquareIcon,
  RotateCcwIcon,
} from "../ui/icons.ts"
import { Input } from "../ui/input.tsx"
import { ErrorLine } from "../ui/rows.tsx"
import { Textarea } from "../ui/textarea.tsx"
import type { Acts } from "./acts.ts"
import {
  type MergeMethod,
  type Pull,
  type PullAct,
  pullBodyLimit,
} from "./contract.ts"
import { date } from "./parts.tsx"
import { pullKey, setNotes, useNotes } from "./pending.ts"
import styles from "./github.module.css"
import { Prose } from "./text.tsx"

type Props = { repo: string; number: number; pull: Pull; acts: Acts }
const plural = (n: number, what: string) => `${n} ${what}${n === 1 ? "" : "s"}`
const spinner = <LoaderCircleIcon className="motion-safe:animate-spin" />

/** How it stands, for the person who would merge it. */
export function standing(pull: Pull): [text: string, tone: string] {
  if (pull.state === "merged") return [`Merged into ${pull.base}`, "good"]
  if (pull.state === "closed") return ["Closed without merging", "quiet"]
  if (pull.conflicts || pull.merge === "DIRTY")
    return [`Conflicts with ${pull.base}`, "bad"]
  if (pull.draft) return ["Draft", "quiet"]
  switch (pull.merge) {
    case "CLEAN":
    case "HAS_HOOKS":
      return ["Ready to merge", "good"]
    case "BEHIND":
      return [`Behind ${pull.base}`, "warn"]
    case "BLOCKED":
      return ["Required reviews or checks are missing", "warn"]
    case "UNSTABLE":
      return ["Mergeable, but not all checks passed", "warn"]
    default:
      return ["GitHub is still checking whether it can be merged", "quiet"]
  }
}

export function PullActions({ repo, number, pull, acts }: Props) {
  const [open, setOpen] = useState<"merge" | "review" | ManageKind>()
  const notes = useNotes(pullKey(repo, number), pull.oid)
  const { running, act } = acts
  const busy = !!running
  const [text, tone] = standing(pull)
  const live = pull.state === "open"
  const mergeable =
    live &&
    pull.canWrite &&
    !pull.draft &&
    !pull.conflicts &&
    pull.methods.length > 0 &&
    (pull.merge !== "BLOCKED" || pull.canForce)
  const run = (next: PullAct) => () => void act(next)
  return (
    <div className={styles.standing} data-smith-pull="">
      <span className={styles.verdict} data-tone={tone}>
        {text}
      </span>
      <div className={styles.buttons}>
        {((live && (pull.canWrite || pull.canUpdate)) ||
          pull.reviewers.length > 0) && (
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => setOpen("reviewer")}
          >
            Reviewers
            {pull.reviewers.length ? ` (${pull.reviewers.length})` : ""}…
          </Button>
        )}
        {(pull.canLabel || pull.labels.length > 0) && (
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => setOpen("label")}
          >
            Labels{pull.labels.length ? ` (${pull.labels.length})` : ""}…
          </Button>
        )}
        {live && pull.auto && (
          <span className="text-xs">Auto-merge: {methodNames[pull.auto]}</span>
        )}
        {live &&
          (pull.auto
            ? pull.canDisable
            : pull.canEnable && !pull.draft && pull.methods.length > 0) && (
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => setOpen("auto")}
            >
              {pull.auto ? "Disable auto-merge…" : "Enable auto-merge…"}
            </Button>
          )}
        {pull.state === "merged" && pull.removable && pull.canWrite && (
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => setOpen("deleteBranch")}
          >
            Delete branch…
          </Button>
        )}
      </div>
      <div className={styles.buttons}>
        {mergeable && (
          <Button size="sm" disabled={busy} onClick={() => setOpen("merge")}>
            {running === "merge" ? spinner : <GitMergeIcon />}
            Merge…
          </Button>
        )}
        {live && (
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => setOpen("review")}
          >
            <MessageSquareIcon />
            {notes.length ? `Review (${notes.length})…` : "Review…"}
          </Button>
        )}
        {pull.failedRuns.length > 0 && pull.canWrite && (
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={run({ kind: "rerun", runs: pull.failedRuns, all: false })}
          >
            {running === "rerun" ? spinner : <RotateCcwIcon />}
            Rerun failed checks
          </Button>
        )}
        <Menu.Root>
          <Menu.Trigger
            render={
              <Button
                size="icon-sm"
                variant="outline"
                aria-label="More actions"
                disabled={busy}
              />
            }
          >
            {busy && !["merge", "rerun"].includes(running) ? (
              spinner
            ) : (
              <EllipsisIcon />
            )}
          </Menu.Trigger>
          <Menu.Portal>
            <Menu.Positioner align="end" sideOffset={4}>
              <Menu.Popup data-smith-ui="">
                <Menu.Item onClick={run({ kind: "checkout", number })}>
                  <GitBranchIcon /> Check out here
                </Menu.Item>
                {live && pull.canWrite && pull.merge === "BEHIND" && (
                  <Menu.Item
                    onClick={run({ kind: "update", number, oid: pull.oid })}
                  >
                    Update with {pull.base}
                  </Menu.Item>
                )}
                {live && pull.canUpdate && (
                  <Menu.Item
                    onClick={run({
                      kind: "draft",
                      id: pull.id,
                      draft: !pull.draft,
                    })}
                  >
                    {pull.draft ? "Ready for review" : "Convert to draft"}
                  </Menu.Item>
                )}
                {pull.state !== "merged" && pull.canUpdate && (
                  <Menu.Item
                    onClick={run({ kind: "state", number, open: !live })}
                  >
                    {live ? "Close pull request" : "Open again"}
                  </Menu.Item>
                )}
              </Menu.Popup>
            </Menu.Positioner>
          </Menu.Portal>
        </Menu.Root>
      </div>
      <Said said={acts.said} onClear={acts.clear} />
      {open && open !== "merge" && open !== "review" && (
        <Manage
          kind={open}
          {...{ repo, number, pull, acts }}
          onClose={() => setOpen(undefined)}
        />
      )}
      {open === "merge" && (
        <Merge
          {...{ repo, number, pull, acts }}
          onClose={() => setOpen(undefined)}
        />
      )}
      {open === "review" && (
        <Review
          {...{ repo, number, pull, acts }}
          onClose={() => setOpen(undefined)}
        />
      )}
    </div>
  )
}

/** One of a few, as buttons in a row. */
function Pick<T extends string>({
  label,
  value,
  options,
  onPick,
}: {
  label: string
  value: T
  options: readonly (readonly [value: T, text: string])[]
  onPick: (value: T) => void
}) {
  return (
    <div role="radiogroup" aria-label={label} className={styles.pickOne}>
      {options.map(([each, text]) => (
        <label key={each} data-checked={each === value || undefined}>
          <input
            type="radio"
            name={label}
            value={each}
            checked={each === value}
            onChange={() => onPick(each)}
          />
          {text}
        </label>
      ))}
    </div>
  )
}

const methodNames: Record<MergeMethod, string> = {
  squash: "Squash",
  merge: "Merge commit",
  rebase: "Rebase",
}

type ManageKind = "reviewer" | "label" | "auto" | "deleteBranch"
function Manage({
  repo,
  number,
  pull,
  acts,
  kind,
  onClose,
}: Props & { kind: ManageKind; onClose: () => void }) {
  const [value, setValue] = useState("")
  const [method, setMethod] = useState(pull.method)
  const [error, setError] = useState<string>()
  const busy = !!acts.running
  const reviewer = kind === "reviewer"
  const edit = reviewer || kind === "label"
  const editable = reviewer
    ? pull.state === "open" && (pull.canUpdate || pull.canWrite)
    : pull.canLabel
  const current = reviewer ? pull.reviewers : pull.labels
  const suggestions = (reviewer ? pull.suggested : pull.available)
    .filter(
      (item) =>
        !current.includes(item) &&
        item.toLowerCase().includes(value.trim().toLowerCase())
    )
    .slice(0, 12)
  const submit = reviewer
    ? "Request review"
    : kind === "label"
      ? "Add label"
      : kind === "auto"
        ? pull.auto
          ? "Disable auto-merge"
          : "Enable auto-merge"
        : "Delete branch"
  const title = edit ? (reviewer ? "Requested reviewers" : "Labels") : submit
  return (
    <Frame title={`${title} · #${number}`} busy={busy} onClose={onClose}>
      {(close) => {
        async function send(action: PullAct) {
          const why = await acts.act(action, true)
          if (why) setError(why)
          else close()
        }
        return (
          <>
            <div className="flex min-h-0 flex-col gap-3 overflow-y-auto px-4 text-sm [overflow-wrap:anywhere]">
              {edit ? (
                <>
                  <div className={styles.buttons}>
                    {!current.length && (
                      <span className="text-muted-foreground">
                        {reviewer ? "No pending requests" : "No labels"}
                      </span>
                    )}
                    {current.map((name) =>
                      editable ? (
                        <Button
                          key={name}
                          size="sm"
                          variant="secondary"
                          className="max-w-full"
                          aria-label={`Remove ${name}`}
                          disabled={busy}
                          onClick={() =>
                            send({
                              kind: "edit",
                              field: kind,
                              number,
                              value: name,
                              remove: true,
                            })
                          }
                        >
                          <span className="truncate">{name}</span> ×
                        </Button>
                      ) : (
                        <span key={name}>{name}</span>
                      )
                    )}
                  </div>
                  {editable && (
                    <>
                      <Input
                        value={value}
                        onChange={(event) => setValue(event.target.value)}
                        maxLength={100}
                        aria-label={reviewer ? "Reviewer" : "Label"}
                        placeholder={
                          reviewer ? "Login or organization/team" : "Label name"
                        }
                      />
                      {!!suggestions.length && (
                        <div className={styles.buttons}>
                          {suggestions.map((name) => (
                            <Button
                              key={name}
                              className="max-w-full"
                              variant="outline"
                              size="sm"
                              onClick={() => setValue(name)}
                            >
                              <span className="truncate">{name}</span>
                            </Button>
                          ))}
                        </div>
                      )}
                    </>
                  )}
                </>
              ) : kind === "auto" ? (
                <>
                  <span>
                    {pull.auto
                      ? `Stop GitHub from automatically merging into ${pull.base}?`
                      : `GitHub will merge ${pull.head} into ${pull.base} when all requirements pass, including any later commits.`}
                  </span>
                  {!pull.auto && (
                    <Pick
                      label="Auto-merge method"
                      value={method}
                      options={pull.methods.map(
                        (m) => [m, methodNames[m]] as const
                      )}
                      onPick={setMethod}
                    />
                  )}
                </>
              ) : (
                <span>
                  Delete <strong>{pull.head}</strong> from {repo} on GitHub?
                  Local branches will stay in place.
                </span>
              )}
              {error && <ErrorLine text={error} />}
            </div>
            <footer className={footer}>
              <Button variant="outline" disabled={busy} onClick={close}>
                {edit ? "Done" : "Cancel"}
              </Button>
              {(!edit || editable) && (
                <Button
                  variant={kind === "deleteBranch" ? "destructive" : "default"}
                  disabled={busy || (edit && !value.trim())}
                  onClick={() =>
                    send(
                      edit
                        ? {
                            kind: "edit",
                            number,
                            field: kind,
                            value,
                            remove: false,
                          }
                        : kind === "auto"
                          ? {
                              kind,
                              number,
                              oid: pull.oid,
                              method,
                              enable: !pull.auto,
                            }
                          : { kind, number, oid: pull.oid, head: pull.head }
                    )
                  }
                >
                  {busy && spinner}
                  {submit}
                </Button>
              )}
            </footer>
          </>
        )
      }}
    </Frame>
  )
}

function Merge({
  number,
  pull,
  acts,
  onClose,
}: Props & { onClose: () => void }) {
  const texts = (method: MergeMethod) =>
    method === "squash"
      ? pull.squash
      : {
          title: `Merge pull request #${number} from ${pull.head}`,
          body: pull.title,
        }
  const [method, setMethod] = useState(pull.method)
  const [{ title, body }, setText] = useState(() => texts(pull.method))
  const [remove, setRemove] = useState(false)
  const [force, setForce] = useState(false)
  const [error, setError] = useState<string>()
  const busy = !!acts.running
  const blocked = pull.merge === "BLOCKED"
  const removable = pull.removable
  return (
    <Frame title={`Merge #${number}`} onClose={onClose} busy={busy}>
      {(close) => (
        <>
          <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4">
            <p className="m-0 leading-5 text-muted-foreground">
              {pull.head} into {pull.base}
            </p>
            {pull.methods.length > 1 && (
              <Pick
                label="Merge method"
                value={method}
                options={pull.methods.map((each) => [each, methodNames[each]])}
                onPick={(next) => {
                  setMethod(next)
                  setText(texts(next))
                }}
              />
            )}
            {method !== "rebase" && (
              <>
                <Input
                  aria-label="Commit title"
                  value={title}
                  maxLength={500}
                  onChange={(event) =>
                    setText({ body, title: event.currentTarget.value })
                  }
                />
                <Textarea
                  aria-label="Commit description"
                  placeholder="Description (optional)"
                  value={body}
                  maxLength={20000}
                  className="max-h-48 shrink-0"
                  onChange={(event) =>
                    setText({ title, body: event.currentTarget.value })
                  }
                />
              </>
            )}
            {removable && (
              <Tick checked={remove} onChange={setRemove}>
                Delete {pull.head} on GitHub
              </Tick>
            )}
            {blocked && (
              <Tick checked={force} onChange={setForce}>
                Merge although required reviews or checks are missing
              </Tick>
            )}
            <ErrorLine {...(error ? { text: error } : {})} />
          </div>
          <footer className={footer}>
            <Button
              className="pointer-coarse:h-10"
              variant={blocked ? "destructive" : "default"}
              disabled={
                busy ||
                (blocked && !force) ||
                (method !== "rebase" && !title.trim())
              }
              onClick={async () => {
                const why = await acts.act(
                  {
                    kind: "merge",
                    number,
                    oid: pull.oid,
                    method,
                    title,
                    body,
                    force,
                    remove: removable && remove,
                  },
                  true
                )
                if (why) setError(why)
                else close()
              }}
            >
              {busy && spinner}
              {method === "squash" ? "Squash and merge" : "Merge"}
            </Button>
          </footer>
        </>
      )}
    </Frame>
  )
}
export function Tick({
  checked,
  onChange,
  children,
}: {
  checked: boolean
  onChange: (checked: boolean) => void
  children: ReactNode
}) {
  return (
    <label className="flex min-h-6 cursor-pointer items-start gap-2.5 leading-5 [overflow-wrap:anywhere] pointer-coarse:min-h-10 pointer-coarse:items-center">
      <Checkbox
        className="mt-0.5 pointer-coarse:mt-0"
        checked={checked}
        onCheckedChange={(on) => onChange(on)}
      />
      <span className="min-w-0">{children}</span>
    </label>
  )
}

type Verdict = Extract<PullAct, { kind: "review" }>["event"]
function Review({
  repo,
  number,
  pull,
  acts,
  onClose,
}: Props & { onClose: () => void }) {
  const key = pullKey(repo, number)
  const notes = useNotes(key, pull.oid)
  const [event, setEvent] = useState<Verdict>("COMMENT")
  const [body, setBody] = useState("")
  const [error, setError] = useState<string>()
  const busy = !!acts.running
  const empty = event !== "APPROVE" && !body.trim() && !notes.length
  return (
    <Frame title={`Review #${number}`} onClose={onClose} busy={busy}>
      {(close) => (
        <>
          <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4">
            {!pull.mine && (
              <Pick
                label="Verdict"
                value={event}
                options={[
                  ["COMMENT", "Comment"],
                  ["APPROVE", "Approve"],
                  ["REQUEST_CHANGES", "Request changes"],
                ]}
                onPick={setEvent}
              />
            )}
            <Textarea
              autoFocus
              aria-label="Review"
              placeholder={
                event === "APPROVE" ? "Say something (optional)" : "Review"
              }
              value={body}
              rows={4}
              maxLength={pullBodyLimit}
              className="max-h-56 shrink-0"
              onChange={(change) => setBody(change.currentTarget.value)}
            />
            {notes.length > 0 ? (
              <div className={styles.notes}>
                <strong>With {plural(notes.length, "line comment")}</strong>
                {notes.map((note) => (
                  <p key={`${note.path}:${note.side}:${note.line}`}>
                    <code>
                      {note.path}:{note.line}
                    </code>
                    {note.body}
                  </p>
                ))}
              </div>
            ) : (
              <p className="m-0 text-xs text-muted-foreground">
                To comment on a line, choose its number under Files changed.
              </p>
            )}
            <ErrorLine {...(error ? { text: error } : {})} />
          </div>
          <footer className={footer}>
            <Button
              className="pointer-coarse:h-10"
              disabled={busy || empty}
              onClick={async () => {
                const why = await acts.act(
                  {
                    kind: "review",
                    number,
                    id: pull.id,
                    oid: pull.oid,
                    event,
                    body,
                    comments: notes.map(({ path, line, side, body }) => ({
                      path,
                      line,
                      side,
                      body,
                    })),
                  },
                  true
                )
                if (why) return setError(why)
                setNotes(key, pull.oid, [])
                close()
              }}
            >
              {busy && spinner}
              Submit review
            </Button>
          </footer>
        </>
      )}
    </Frame>
  )
}

export function Threads({ pull, acts }: Pick<Props, "pull" | "acts">) {
  const open = pull.threads.filter((thread) => !thread.resolved)
  const resolved = pull.threads.filter((thread) => thread.resolved)
  if (!pull.threads.length) return null
  return (
    <section>
      <h4>Line comments</h4>
      {open.map((thread) => (
        <Thread key={thread.id} thread={thread} acts={acts} />
      ))}
      {resolved.length > 0 && (
        <details>
          <summary>
            <ChevronRightIcon size={14} aria-hidden="true" /> {resolved.length}{" "}
            resolved
          </summary>
          {resolved.map((thread) => (
            <Thread key={thread.id} thread={thread} acts={acts} />
          ))}
        </details>
      )}
    </section>
  )
}
function Thread({
  thread,
  acts,
}: {
  thread: Pull["threads"][number]
  acts: Acts
}) {
  const [reply, setReply] = useState<string>()
  const busy = !!acts.running
  return (
    <article className={styles.thread} data-smith-thread="">
      <code>
        {thread.path}
        {thread.line > 0 && `:${thread.line}`}
        {thread.outdated && " · outdated"}
      </code>
      {thread.hunk && <pre>{thread.hunk}</pre>}
      {thread.comments.map((comment, i) => (
        <div key={i}>
          <span className={styles.meta}>
            <b>{comment.author || "Deleted account"}</b> {date(comment.at)}
          </span>
          <Prose text={comment.body} />
        </div>
      ))}
      {reply !== undefined && (
        <Textarea
          autoFocus
          aria-label={`Reply on ${thread.path}`}
          value={reply}
          rows={2}
          maxLength={pullBodyLimit}
          onChange={(event) => setReply(event.currentTarget.value)}
        />
      )}
      <div className={styles.buttons}>
        <Button
          size="sm"
          variant="outline"
          disabled={busy || reply?.trim() === ""}
          onClick={async () => {
            if (reply === undefined) return setReply("")
            const why = await acts.act({
              kind: "reply",
              thread: thread.id,
              body: reply,
            })
            if (!why) setReply(undefined)
          }}
        >
          {reply === undefined ? "Reply" : "Post reply"}
        </Button>
        {reply === undefined ? (
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() =>
              void acts.act({
                kind: "resolve",
                thread: thread.id,
                resolved: !thread.resolved,
              })
            }
          >
            {thread.resolved ? "Unresolve" : "Resolve"}
          </Button>
        ) : (
          <Button size="sm" variant="ghost" onClick={() => setReply(undefined)}>
            Cancel
          </Button>
        )}
      </div>
    </article>
  )
}

export function CommentBox({ number, acts }: Pick<Props, "number" | "acts">) {
  const [body, setBody] = useState("")
  return (
    <div className={styles.editor}>
      <Textarea
        aria-label="Comment"
        placeholder="Leave a comment"
        value={body}
        rows={3}
        maxLength={pullBodyLimit}
        onChange={(event) => setBody(event.currentTarget.value)}
      />
      <Button
        size="sm"
        variant="outline"
        className="justify-self-end"
        disabled={!!acts.running || !body.trim()}
        onClick={async () => {
          if (!(await acts.act({ kind: "comment", number, body }))) setBody("")
        }}
      >
        {acts.running === "comment" && spinner}
        Comment
      </Button>
    </div>
  )
}
/** Checking out changes the folder, which other panes show. */
export const afterAct = (act: PullAct) => {
  if (act.kind === "checkout" || act.kind === "create") gitChanged()
}
