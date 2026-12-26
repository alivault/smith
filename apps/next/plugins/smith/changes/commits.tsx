import type { Revision, Stack } from "@earendil-works/pi-roam/v1/vcs"
import { ContextMenu } from "@earendil-works/pi-roam/v1/web"
import { TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions"
import { useState } from "react"
import { CopyIcon, GitCommitIcon } from "../ui/icons.ts"
import styles from "./changes.module.css"

/** Two ends of a span of commits. None: all of them. */
export type Picked = { anchor: string; other: string } | undefined

/** The commits of a pick, newest first. All, when one of them is gone. */
export function pickedOf(
  revisions: readonly Revision[],
  picked: Picked
): readonly Revision[] {
  const at = (id: string | undefined) =>
    revisions.findIndex((each) => each.revision === id)
  const a = at(picked?.anchor)
  const b = at(picked?.other)
  return a < 0 || b < 0
    ? revisions
    : revisions.slice(Math.min(a, b), Math.max(a, b) + 1)
}

const few = 5
/** The commits of a branch, to review one, several or all. */
export function Commits({
  stack: { revisions, cut },
  picked,
  onPick,
}: {
  stack: Stack
  picked: Picked
  onPick: (picked: Picked) => void
}) {
  const [every, setEvery] = useState(false)
  const commits = revisions.filter((each) => each.kind === "commit")
  const shown = pickedOf(revisions, picked)
  const all = shown === revisions
  const chosen = new Set(all ? [] : shown.map((each) => each.revision))
  const extend = (id: string) =>
    onPick({ anchor: (!all && picked?.anchor) || id, other: id })
  const listed = every ? commits : commits.slice(0, few)
  return (
    <div className={styles.commits} data-smith-changed-commits="">
      <button
        type="button"
        aria-pressed={all}
        onClick={() => onPick(undefined)}
      >
        <span className="truncate">All changes</span>
        <small>
          {commits.length} {commits.length === 1 ? "commit" : "commits"}
          {commits.length < revisions.length && " and what is uncommitted"}
        </small>
      </button>
      {listed.map(({ revision, short, title, author, at }) => (
        <ContextMenu.Root key={revision}>
          <ContextMenu.Trigger
            render={
              <button
                type="button"
                title={title}
                aria-pressed={chosen.has(revision)}
                onClick={(event) =>
                  event.shiftKey
                    ? extend(revision)
                    : onPick({ anchor: revision, other: revision })
                }
              />
            }
          >
            <span className="truncate">{title || "(no subject)"}</span>
            <small>
              <code>{short}</code> · {author} · <TimeAgo at={at} />
            </small>
          </ContextMenu.Trigger>
          <ContextMenu.Portal>
            <ContextMenu.Positioner>
              <ContextMenu.Popup data-smith-ui="" className="min-w-48">
                {!all && !(chosen.size === 1 && chosen.has(revision)) && (
                  <ContextMenu.Item
                    icon={<GitCommitIcon />}
                    onClick={() => extend(revision)}
                  >
                    Review up to here
                  </ContextMenu.Item>
                )}
                <ContextMenu.Item
                  icon={<CopyIcon />}
                  onClick={() =>
                    void navigator.clipboard
                      ?.writeText(revision)
                      .catch(() => undefined)
                  }
                >
                  Copy hash
                </ContextMenu.Item>
              </ContextMenu.Popup>
            </ContextMenu.Positioner>
          </ContextMenu.Portal>
        </ContextMenu.Root>
      ))}
      {listed.length < commits.length && (
        <button
          type="button"
          className={styles.rest}
          onClick={() => setEvery(true)}
        >
          Show all {commits.length} commits
        </button>
      )}
      {cut && listed.length === commits.length && (
        <p>Older commits are in History.</p>
      )}
      {commits.length > 1 && !all && (
        <p className={styles.hint}>Shift-click another commit for a range.</p>
      )}
    </div>
  )
}
