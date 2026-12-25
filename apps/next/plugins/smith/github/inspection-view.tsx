import { Back, External, date } from "./parts.tsx"
import { ToolButton } from "../ui/toolbar.tsx"
import { RefreshCwIcon, ChevronRightIcon, RotateCcwIcon } from "../ui/icons.ts"
import { Said } from "../ui/frame.tsx"
import { useGitHubActs } from "./acts.ts"
import type { Pull } from "./contract.ts"
import { afterAct, CommentBox, PullActions, Threads } from "./pull.tsx"
import { Prose } from "./text.tsx"
import { Button } from "../ui/button.tsx"
import { withAbortSignal } from "@earendil-works/pi-roam/v1"
import { useAction } from "@earendil-works/pi-roam/v1/web"
import { type ReactNode, useEffect, useEffectEvent, useState } from "react"
import type { RepoProps } from "./index.tsx"
import {
  detailLink,
  type Inspection,
  type InspectionKind,
} from "./inspection.ts"
import { Files, Counts } from "./files.tsx"
import styles from "./github.module.css"

function Status({ value }: { value: string }) {
  return (
    <span className={styles.tag} data-result={value.toLowerCase()}>
      {value.replaceAll("_", " ").toLowerCase() || "unknown"}
    </span>
  )
}
function Checks({ rows }: { rows: { name: string; status: string }[] }) {
  return rows.map((row, i) => (
    <div key={i} className={styles.check}>
      <span>{row.name}</span>
      <Status value={row.status} />
    </div>
  ))
}
function PullDetail({
  detail,
  onChanged,
  ...props
}: RepoProps & {
  repo: string
  account: string
  id: number
  detail: Extract<Inspection, { kind: "prs" }>
  onChanged: () => void
}) {
  const { at, api, repo, id } = props
  const [showFiles, toggle] = useState(false)
  const [pull, setPull] = useState<Pull | string>()
  const { overlap } = useAction()
  const read = useEffectEvent((signal: AbortSignal) =>
    overlap((ctx) =>
      api.pull({ at, repo, number: id }, withAbortSignal(signal, ctx))
    )
  )
  // Again with what is shown, so a merge is never of commits not seen here.
  useEffect(() => {
    const controller = new AbortController()
    void read(controller.signal).then((result) => {
      if (controller.signal.aborted) return
      setPull(
        result.kind === "done"
          ? result.value
          : result.kind === "failed"
            ? result.error
            : undefined
      )
    })
    return () => controller.abort()
  }, [detail])
  const own = typeof pull === "object" ? pull : undefined
  const acts = useGitHubActs({
    at,
    api,
    repo,
    account: own?.account ?? "",
    onDone: (act) => {
      afterAct(act)
      onChanged()
    },
  })
  const revision = detail.revision
  const current = own && revision?.head === own.oid
  return (
    <>
      {own && current && (
        <PullActions repo={repo} number={id} pull={own} acts={acts} />
      )}
      {own && !current && (
        <p className={styles.meta}>
          There are new commits. Refresh to review or merge them.
        </p>
      )}
      {typeof pull === "string" && <p className={styles.meta}>{pull}</p>}
      {revision && (
        <div className={styles.review}>
          <Button
            size="sm"
            variant="outline"
            aria-pressed={!showFiles}
            onClick={() => toggle(false)}
          >
            Overview
          </Button>
          <Button
            size="sm"
            variant="outline"
            aria-pressed={showFiles}
            disabled={!revision.files}
            onClick={() => toggle(true)}
          >
            Files changed ({revision.files})
          </Button>
          <Counts {...revision} />
        </div>
      )}
      {revision && showFiles ? (
        <Files
          {...props}
          revision={revision}
          commentable={own?.state === "open"}
        />
      ) : (
        <Overview detail={detail}>
          {own && <Threads pull={own} acts={acts} />}
          {own && <CommentBox number={id} acts={acts} />}
        </Overview>
      )}
    </>
  )
}
function Overview({
  detail,
  children,
}: {
  detail: Extract<Inspection, { kind: "prs" }>
  children: ReactNode
}) {
  return (
    <>
      {detail.description ? (
        <Prose text={detail.description} />
      ) : (
        <p className={styles.meta}>No description.</p>
      )}
      <article>
        <strong>Checks</strong>
        {detail.checks.length ? (
          <Checks rows={detail.checks} />
        ) : (
          <p>No checks reported.</p>
        )}
      </article>
      {(["reviews", "comments"] as const).map((key) => (
        <section key={key} hidden={!detail[key].length}>
          <h4>{key === "reviews" ? "Reviews" : "Comments"}</h4>
          {detail[key].map((entry, i) => (
            <article key={i}>
              <strong>{entry.author || "Deleted account"}</strong>{" "}
              {entry.state && <Status value={entry.state} />}
              <span className={styles.meta}>{date(entry.at)}</span>
              {entry.body && <Prose text={entry.body} />}
            </article>
          ))}
        </section>
      ))}
      {children}
    </>
  )
}
const bad = (status: string) =>
  /^(failure|cancelled|timed_out|startup_failure)$/i.test(status)
function Run({
  detail,
  repo,
  id,
  at,
  api,
  account,
  onChanged,
}: RepoProps & {
  detail: Extract<Inspection, { kind: "actions" }>
  repo: string
  account: string
  id: number
  onChanged: () => void
}) {
  const acts = useGitHubActs({ at, api, repo, account, onDone: onChanged })
  const done = detail.jobs.every((job) => job.completed)
  const busy = !!acts.running
  return (
    <>
      {account && (
        <div className={styles.standing}>
          <div className={styles.buttons}>
            {done ? (
              <>
                {bad(detail.status) && (
                  <Button
                    size="sm"
                    disabled={busy}
                    onClick={() =>
                      void acts.act({ kind: "rerun", runs: [id], all: false })
                    }
                  >
                    <RotateCcwIcon />
                    Rerun failed jobs
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() =>
                    void acts.act({ kind: "rerun", runs: [id], all: true })
                  }
                >
                  Rerun all jobs
                </Button>
              </>
            ) : (
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => void acts.act({ kind: "cancel", run: id })}
              >
                Cancel run
              </Button>
            )}
          </div>
          <Said said={acts.said} onClear={acts.clear} />
        </div>
      )}
      <p>
        {[
          detail.event.replaceAll("_", " "),
          detail.commit,
          date(detail.started) && `Started ${date(detail.started)}`,
        ]
          .filter(Boolean)
          .join(" · ")}
      </p>
      <strong>Jobs</strong>
      {!detail.jobs.length && <p>No jobs reported.</p>}
      {detail.jobs.map((job) => (
        <article key={job.id}>
          <a
            href={detailLink(repo, "actions", id, job.id)}
            target="_blank"
            rel="noreferrer"
          >
            {job.name || `Job ${job.id}`} ↗
          </a>{" "}
          <Status value={job.status} />
          <span className={styles.meta}>
            {[date(job.started), date(job.completed)]
              .filter(Boolean)
              .join(" → ")}
          </span>
          {!!job.steps.length && (
            <details>
              <summary>
                <ChevronRightIcon size={14} aria-hidden="true" /> Steps (
                {job.steps.length})
              </summary>
              <Checks rows={job.steps} />
            </details>
          )}
          {job.completed && (
            <Log
              at={at}
              api={api}
              repo={repo}
              job={job.id}
              bad={bad(job.status)}
            />
          )}
        </article>
      ))}
    </>
  )
}
function Log({
  at,
  api,
  repo,
  job,
  bad,
}: Pick<RepoProps, "at" | "api"> & {
  repo: string
  job: number
  bad: boolean
}) {
  const { overlap } = useAction()
  const [log, setLog] = useState<{ text: string; cut: boolean } | string>()
  return (
    <details
      onToggle={(event) => {
        if (!event.currentTarget.open || log !== undefined) return
        void overlap((ctx) =>
          api.log({ at, repo, job, failed: bad }, ctx)
        ).then((result) =>
          setLog(
            result.kind === "done"
              ? result.value
              : result.kind === "failed"
                ? result.error
                : undefined
          )
        )
      }}
    >
      <summary>
        <ChevronRightIcon size={14} aria-hidden="true" />{" "}
        {bad ? "Log of the failed steps" : "Log"}
      </summary>
      {log === undefined ? (
        <p role="status">Loading the log…</p>
      ) : typeof log === "string" ? (
        <p role="alert">{log}</p>
      ) : (
        <>
          {log.cut && <span className={styles.meta}>The end of the log.</span>}
          <pre className={styles.log} tabIndex={0}>
            {log.text || "Nothing was printed."}
          </pre>
        </>
      )}
    </details>
  )
}
export function InspectionView({
  at,
  api,
  repo,
  account,
  kind,
  id,
  back,
}: RepoProps & {
  repo: string
  account: string
  kind: InspectionKind
  id: number
  back: () => void
}) {
  const [revision, refresh] = useState(0)
  const [detail, setDetail] = useState<Inspection | null>()
  const { overlap } = useAction()
  const read = useEffectEvent((signal: AbortSignal) =>
    overlap((ctx) =>
      api.inspect({ at, repo, kind, id }, withAbortSignal(signal, ctx))
    )
  )
  useEffect(() => {
    const controller = new AbortController()
    void read(controller.signal).then((response) => {
      if (controller.signal.aborted) return
      const value = response.kind === "done" ? response.value.detail : undefined
      setDetail(value?.kind === kind ? value : null)
    })
    return () => controller.abort()
  }, [revision, repo, kind, id])
  return (
    <div className={styles.list} aria-busy={detail === undefined}>
      <div className={styles.actions}>
        <Back
          label={kind === "prs" ? "Pull requests" : "Actions"}
          onClick={back}
        />
        <ToolButton
          label="Refresh"
          disabled={detail === undefined}
          onClick={() => refresh((n) => n + 1)}
        >
          <RefreshCwIcon />
        </ToolButton>
        <External
          url={detailLink(repo, kind, id)}
          label={kind === "prs" ? `pull request #${id}` : "workflow run"}
          iconOnly
        />
      </div>
      {detail === undefined ? (
        <p className={styles.note}>Loading details…</p>
      ) : !detail ? (
        <p className={styles.note}>
          Could not read details. Check your sign-in, repository origin and
          GitHub access.
        </p>
      ) : (
        <div className={styles.issue}>
          <span className={styles.meta}>
            {repo} ·{" "}
            {detail.kind === "prs"
              ? `#${id} · ${detail.author}`
              : `${detail.workflow} #${detail.number}`}
          </span>
          <h3>
            {detail.title} <Status value={detail.status} />
          </h3>
          {detail.branch && <code>{detail.branch}</code>}
          {date(detail.updated) && (
            <span className={styles.meta}>Updated {date(detail.updated)}</span>
          )}
          {detail.truncated && (
            <p className={styles.status}>
              Showing a limited preview. Open on GitHub for full details.
            </p>
          )}
          {detail.kind === "prs" ? (
            <PullDetail
              {...{ detail, api, at, repo, account, id }}
              onChanged={() => refresh((n) => n + 1)}
            />
          ) : (
            <Run
              {...{ detail, api, at, repo, account, id }}
              onChanged={() => refresh((n) => n + 1)}
            />
          )}
        </div>
      )}
    </div>
  )
}
