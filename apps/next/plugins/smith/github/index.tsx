import { PaneSearch, ToolButton } from "../ui/toolbar.tsx"
import { Button } from "../ui/button.tsx"
import { RefreshCwIcon, ExternalLinkIcon } from "../ui/icons.ts"
import {
  type EpochMs,
  type FacetSelf,
  type Reference,
  withAbortSignal,
} from "@earendil-works/pi-roam/v1"
import {
  CodeIcon,
  command,
  useCommand,
  usePageSlot,
  useAction,
  useHeld,
} from "@earendil-works/pi-roam/v1/web"
import {
  TimeAgo,
  useConversationLocation,
} from "@earendil-works/pi-roam/v1/web/sessions"
import {
  sidePart,
  type SideCommandsProps,
  type SidePartProps,
} from "@earendil-works/pi-roam/v1/web/transcript"
import {
  useEffect,
  useEffectEvent,
  useState,
  useRef,
  useLayoutEffect,
  type RefObject,
} from "react"
import { smith } from "../plugin.ts"
import { GitHub, messages, type Query, type Result } from "./contract.ts"
import { InspectionView } from "./inspection-view.tsx"
import { asked, GitHubPaneToken, selection } from "./open.ts"
import { External } from "./parts.tsx"
import { Issue } from "./issue.tsx"
import styles from "./github.module.css"

const openGitHub = {
  id: smith.id("open-github"),
  title: messages.message("open"),
  icon: CodeIcon,
}

function Commands({ open }: SideCommandsProps<undefined>) {
  useCommand(openGitHub, () => open())
  return null
}

export function registerGitHub(self: FacetSelf) {
  command(self, openGitHub)
  return {
    translations: messages.translations,
    part: sidePart({
      token: GitHubPaneToken,
      title: messages.message("title"),
      icon: CodeIcon,
      component: GitHubPane,
      commands: Commands,
      keepMounted: true,
    }),
  }
}

function GitHubPane({ session, conversation }: SidePartProps<undefined>) {
  const where = useConversationLocation(session, conversation)
  const hold = useHeld(GitHub, { session }, [])
  if (hold.kind !== "ready" || where.kind !== "ready") {
    const note =
      hold.kind === "failed"
        ? hold.error
        : where.kind === "failed"
          ? where.error
          : hold.kind === "loading" || where.kind === "loading"
            ? "Loading…"
            : "GitHub is unavailable."
    return <p className={styles.note}>{note}</p>
  }
  const at = where.chosen
  if (!at) return <p className={styles.note}>No directory selected.</p>
  return (
    <Repository
      key={JSON.stringify([session, where.key, at.machine, at.folder])}
      session={session}
      at={at}
      api={hold.held.plain}
    />
  )
}

const segments = { issues: "Issues", prs: "Pull Requests", actions: "Actions" }
const paths = { issues: "issues", prs: "pulls", actions: "actions" }
const filters = {
  issues: ["open", "closed", "all"],
  prs: ["open", "closed", "merged", "all"],
  actions: ["all", "success", "failure", "in_progress", "queued", "cancelled"],
} as const

type Segment = Query["segment"]
export type RepoProps = {
  at: Query["at"]
  api: Pick<
    Reference<typeof GitHub>,
    | "list"
    | "issue"
    | "applyIssue"
    | "inspect"
    | "files"
    | "pull"
    | "act"
    | "log"
  >
}

function Repository({ session, ...props }: RepoProps & { session: string }) {
  const [segment, choose] = usePageSlot(selection, session)
  const beforeLeave = useRef<(() => boolean) | undefined>(undefined)
  return (
    <div data-smith-ui="" className={styles.pane}>
      <div className={styles.switcher} role="group" aria-label="GitHub">
        {(Object.keys(segments) as Segment[]).map((key) => (
          <Button
            variant="ghost"
            size="sm"
            className="min-w-0 flex-1 px-1 text-xs aria-pressed:bg-muted aria-pressed:text-foreground"
            key={key}
            aria-pressed={segment === key}
            onClick={() => {
              if (key !== segment && beforeLeave.current?.() !== false)
                choose(key)
            }}
          >
            <span>{segments[key]}</span>
          </Button>
        ))}
      </div>
      <Listing
        {...props}
        session={session}
        segment={segment}
        key={segment}
        beforeLeave={beforeLeave}
      />
    </div>
  )
}

export type LeaveGuard = RefObject<(() => boolean) | undefined>
function Listing({
  at,
  api,
  segment,
  session,
  beforeLeave,
}: RepoProps & {
  segment: Segment
  session: string
  beforeLeave: LeaveGuard
}) {
  const [state, setState] = useState<Query["state"]>(filters[segment][0])
  const [search, setSearch] = useState("")
  const [revision, refresh] = useState(0)
  const [result, setResult] = useState<Result>()
  const [selected, select] = useState<number>()
  const [ask, answered] = usePageSlot(asked, session)
  useEffect(() => {
    if (segment !== "prs" || ask.number === undefined) return
    select(ask.number)
    answered({})
  }, [segment, ask, answered])
  const [issue, selectIssue] = useState<number | "new">()
  const [busy, setBusy] = useState(true)
  const list = useRef<HTMLDivElement>(null)
  const restore = useRef<number | "new" | undefined>(undefined)
  const action = useAction()
  useLayoutEffect(() => {
    if (
      selected !== undefined ||
      issue !== undefined ||
      restore.current === undefined ||
      busy
    )
      return
    const button = list.current?.querySelector<HTMLButtonElement>(
      `[data-github-item="${restore.current}"]`
    )
    button?.focus()
    restore.current = undefined
  }, [selected, issue, busy])
  const read = useEffectEvent((signal: AbortSignal) =>
    action.overlap((ctx) =>
      api.list({ at, segment, state }, withAbortSignal(signal, ctx))
    )
  )
  useEffect(() => {
    const request = new AbortController()
    setBusy(true)
    void read(request.signal).then((answer) => {
      if (request.signal.aborted) return
      setBusy(false)
      setResult(
        answer.kind === "done"
          ? answer.value
          : {
              repo: "",
              rows: [],
              notice:
                answer.kind === "failed" ? answer.error : "Request cancelled.",
            }
      )
    })
    return () => request.abort()
  }, [revision, state])

  const query = search.trim().toLowerCase()
  const rows = result?.rows.filter((row) =>
    [row.title, `#${row.number}`, row.author, row.branch, ...row.labels].some(
      (value) => value.toLowerCase().includes(query)
    )
  )
  if (
    segment !== "issues" &&
    result &&
    !result.notice &&
    selected !== undefined
  )
    return (
      <InspectionView
        key={`${result.repo}:${segment}:${selected}`}
        repo={result.repo}
        account={result.account ?? ""}
        at={at}
        api={api}
        kind={segment}
        id={selected}
        back={() => {
          restore.current = selected
          select(undefined)
        }}
      />
    )
  if (segment === "issues" && result && !result.notice && issue !== undefined)
    return (
      <Issue
        key={`${result.repo}:${issue}`}
        at={at}
        api={api}
        repo={result.repo}
        account={result.account}
        initial={issue}
        beforeLeave={beforeLeave}
        back={(changed) => {
          restore.current = issue
          selectIssue(undefined)
          if (changed) {
            setBusy(true)
            refresh((n) => n + 1)
          }
        }}
      />
    )
  const base = `https://github.com/${result?.repo}`
  return (
    <>
      <div className={styles.tools}>
        <PaneSearch
          aria-label="Search loaded results"
          placeholder="Search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select
          aria-label="Filter"
          value={state}
          onChange={(e) => {
            setResult(undefined)
            setState(e.target.value as Query["state"])
          }}
        >
          {filters[segment].map((value) => (
            <option key={value} value={value}>
              {label(value)}
            </option>
          ))}
        </select>
        <ToolButton
          label="Refresh"
          disabled={busy}
          onClick={() => refresh((n) => n + 1)}
        >
          <RefreshCwIcon />
        </ToolButton>
        {result?.repo && (
          <a
            href={`${base}/${paths[segment]}`}
            target="_blank"
            rel="noreferrer"
            title={`Open ${result.repo} on GitHub`}
            aria-label="Open on GitHub"
          >
            <ExternalLinkIcon />
          </a>
        )}
      </div>
      <div className={styles.list} aria-busy={busy} ref={list}>
        {segment === "issues" && result && !result.notice && (
          <div className={styles.actions}>
            <span>{result.repo}</span>
            {result.account ? (
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                data-github-item="new"
                onClick={() => selectIssue("new")}
              >
                New issue
              </Button>
            ) : (
              <span className={styles.meta}>
                Read only · sign in to GitHub CLI to write
              </span>
            )}
          </div>
        )}
        {!result ? (
          <p className={styles.note}>Loading {segments[segment]}…</p>
        ) : result.notice ? (
          <div className={styles.note}>
            <strong>GitHub is unavailable</strong>
            <p>{result.notice}</p>
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => refresh((n) => n + 1)}
            >
              Try again
            </Button>
          </div>
        ) : !rows?.length ? (
          <p className={styles.note}>
            {query
              ? "No results"
              : segment === "actions"
                ? "No workflow runs"
                : `No ${segments[segment].toLowerCase()}`}
          </p>
        ) : (
          rows.map((row) => {
            const path =
              segment === "prs"
                ? "pull"
                : segment === "actions"
                  ? "actions/runs"
                  : "issues"
            const updated = Date.parse(row.updated)
            return (
              <div className={styles.entry} key={`${base}/${row.id}`}>
                <Button
                  data-github-item={row.id}
                  variant="ghost"
                  className={styles.pick}
                  disabled={busy}
                  onClick={() =>
                    segment === "issues"
                      ? selectIssue(row.number)
                      : select(row.id)
                  }
                >
                  <span>
                    <span className={styles.title}>
                      <span data-status={row.status}>{label(row.status)}</span>{" "}
                      {row.title}
                    </span>
                    <span className={styles.meta}>
                      #{row.number} · {row.author}
                      {Number.isFinite(updated) && (
                        <>
                          {" "}
                          · <TimeAgo at={updated as EpochMs} />
                        </>
                      )}
                    </span>
                    {row.branch && <code>{row.branch}</code>}
                    {row.labels.map((name, i) => (
                      <span key={i} className={styles.tag}>
                        {name}
                      </span>
                    ))}
                  </span>
                </Button>
                <External
                  url={`${base}/${path}/${row.id}`}
                  label={`${result?.repo}#${row.number}`}
                  iconOnly
                />
              </div>
            )
          })
        )}
        {result?.rows.length === 50 && (
          <p className={styles.note}>
            Showing the latest 50. Search filters these results.
          </p>
        )}
      </div>
    </>
  )
}

function label(value: string) {
  return value.charAt(0).toUpperCase() + value.slice(1).replaceAll("_", " ")
}
