import {
  type Context,
  type FacetSelf,
  type SessionId,
  withAbortSignal,
} from "@earendil-works/pi-roam/v1"
import {
  command,
  ContextMenu,
  HistoryIcon,
  plugin,
  useAction,
  useCommand,
} from "@earendil-works/pi-roam/v1/web"
import { TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions"
import {
  sidePart,
  type SideCommandsProps,
  type SidePartProps,
} from "@earendil-works/pi-roam/v1/web/transcript"
import {
  type CSSProperties,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from "react"
import { smith } from "../plugin.ts"
import { smithKeys } from "../shortcuts.ts"
import { LoaderCircleIcon } from "../ui/icons.ts"
import { PaneSearch } from "../ui/toolbar.tsx"
import { TooltipProvider } from "../ui/tooltip.tsx"
import { GitBar, gitEvent, type Repo, useWorking } from "./bar.tsx"
import { CommitActs, CommitDetail, CommitItems } from "./commit.tsx"
import { type Commit, messages } from "./contract.ts"
import { type Edge, graph, type GraphRow } from "./graph.ts"
import styles from "./history.module.css"
import { type Repository, useRepository } from "./read.ts"

const page = 100
type Log = {
  commits: Commit[]
  more: boolean
  remote: boolean
  web?: string
  find: string
}

/** The commits, read again when the repository changes. */
function useLog({ api, at }: Repository, generation: number, find: string) {
  const [count, setCount] = useState(page)
  const [data, setData] = useState<Log>()
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)
  const action = useAction()
  const read = useEffectEvent(async (signal: AbortSignal) => {
    setBusy(true)
    const result = await action.overlap((ctx: Context) =>
      api.log(
        { at, count, ...(find ? { find } : {}) },
        withAbortSignal(signal, ctx)
      )
    )
    if (signal.aborted) return
    setBusy(false)
    if (result.kind === "done") {
      setError(undefined)
      setData({ ...result.value, find })
    } else if (result.kind === "failed") setError(result.error)
  })
  useEffect(() => {
    const request = new AbortController()
    // A search waits for the next letter.
    const timer = setTimeout(
      () => void read(request.signal),
      find && data?.find !== find ? 200 : 0
    )
    return () => {
      clearTimeout(timer)
      request.abort()
    }
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- `data` only sets the wait
  }, [generation, find, count])
  return {
    data,
    error,
    busy,
    more: () => {
      if (!busy) setCount((now) => now + page)
    },
    restart: () => setCount(page),
  }
}

export const HistoryPane =
  plugin("alivault.smith").sidePart<undefined>("history")
const openHistory = {
  id: smith.id("show-history"),
  keys: smithKeys("shift+h"),
  title: messages.message("open"),
  icon: HistoryIcon,
}
function Commands({ open }: SideCommandsProps<undefined>) {
  useCommand(openHistory, () => open())
  return null
}
export function registerHistory(self: FacetSelf) {
  command(self, openHistory)
  return {
    translations: messages.translations,
    part: sidePart({
      token: HistoryPane,
      title: messages.message("title"),
      icon: HistoryIcon,
      commands: Commands,
      component: HistoryView,
      keepMounted: true,
    }),
  }
}

function HistoryView({ session, conversation }: SidePartProps<undefined>) {
  const found = useRepository(session, conversation)
  if ("note" in found) return <p className={styles.note}>{found.note}</p>
  const { key, api, at } = found
  return <Commits key={key} api={api} at={at} session={session} />
}

function Commits({ api, at, session }: Repository & { session: SessionId }) {
  const repo = useWorking({ session, location: at })
  const [generation, setGeneration] = useState(0)
  useEffect(() => {
    const again = () => setGeneration((count) => count + 1)
    window.addEventListener(gitEvent, again)
    return () => window.removeEventListener(gitEvent, again)
  }, [])
  const [find, setFind] = useState("")
  const log = useLog({ api, at }, generation, find.trim())
  return (
    <TooltipProvider delay={350}>
      <div data-smith-ui="" data-smith-history="" className={styles.pane}>
        <GitBar repo={repo} />
        <div className={styles.bar}>
          <PaneSearch
            value={find}
            maxLength={200}
            onChange={(event) => {
              setFind(event.currentTarget.value)
              log.restart()
            }}
            onKeyDown={(event) => {
              if (event.key !== "Escape" || !find) return
              event.stopPropagation()
              setFind("")
            }}
            aria-label="Search commits by message, author, file or hash"
            placeholder="Search commits"
          />
        </div>
        <List log={log} repo={repo} api={api} at={at} find={find.trim()} />
      </div>
    </TooltipProvider>
  )
}

function List({
  log,
  repo,
  api,
  at,
  find,
}: Repository & { log: ReturnType<typeof useLog>; repo: Repo; find: string }) {
  const { data, error, busy } = log
  const [opened, setOpened] = useState<string>()
  const commits = data?.commits
  // What a search finds has gaps, so there are no lines to draw.
  const lanes = useMemo(
    () => (commits && !data.find ? graph(commits) : undefined),
    [commits, data?.find]
  )
  const end = useRef<HTMLDivElement>(null)
  const more = useEffectEvent(log.more)
  useEffect(() => {
    if (!data?.more || !end.current) return
    const watch = new IntersectionObserver(
      (seen) => {
        if (seen.some((each) => each.isIntersecting)) more()
      },
      { rootMargin: "300px 0px" }
    )
    watch.observe(end.current)
    return () => watch.disconnect()
  }, [data])
  if (!commits)
    return (
      <p className={styles.note} role={error ? "alert" : undefined}>
        {error ?? "Loading history…"}
      </p>
    )
  const width = Math.min(lanes?.width ?? 1, most) * gap + 14
  return (
    <CommitActs repo={repo} {...(data.web ? { web: data.web } : {})}>
      <div
        // What a search finds starts at the top.
        key={data.find}
        className={styles.list}
        data-stale={data.find !== find || undefined}
        style={{ "--graph": `${width}px` } as CSSProperties}
      >
        {error && (
          <p className={styles.waiting} role="alert">
            {error}
          </p>
        )}
        {commits.map((commit, i) => {
          const open = opened === commit.id
          const row = lanes?.rows[i]
          return (
            <div
              key={commit.id}
              className={styles.commit}
              data-open={open || undefined}
              data-smith-commit={commit.id}
            >
              <ContextMenu.Root>
                <ContextMenu.Trigger
                  render={
                    <button
                      type="button"
                      className={styles.row}
                      aria-expanded={open}
                      onClick={() => setOpened(open ? undefined : commit.id)}
                    />
                  }
                >
                  <Lanes
                    row={row}
                    width={width}
                    local={data.remote && commit.local}
                  />
                  <span className={styles.about}>
                    <span className={styles.first}>
                      <span className={styles.subject}>
                        {commit.subject || "(no subject)"}
                      </span>
                      <Refs commit={commit} />
                    </span>
                    <span className={styles.second}>
                      <code>{commit.id.slice(0, 7)}</code> · {commit.author} ·{" "}
                      <TimeAgo at={commit.at} />
                    </span>
                  </span>
                </ContextMenu.Trigger>
                <ContextMenu.Portal>
                  <ContextMenu.Positioner>
                    <ContextMenu.Popup data-smith-ui="" className="min-w-48">
                      <CommitItems commit={commit} newest={i === 0 && !find} />
                    </ContextMenu.Popup>
                  </ContextMenu.Positioner>
                </ContextMenu.Portal>
              </ContextMenu.Root>
              {open && (
                <div className={styles.opened}>
                  {row && <Lines edges={below(row)} width={width} />}
                  <CommitDetail
                    api={api}
                    at={at}
                    commit={commit}
                    newest={i === 0 && !find}
                  />
                </div>
              )}
            </div>
          )
        })}
        {!commits.length && (
          <p className={styles.note}>
            {find ? "No commits match" : "No commits yet"}
          </p>
        )}
        <div ref={end} className={styles.end}>
          {busy && data.more && (
            <LoaderCircleIcon className="size-3.5 motion-safe:animate-spin" />
          )}
        </div>
      </div>
    </CommitActs>
  )
}

const gap = 12
const most = 8
const colors = [
  "#0ea5e9",
  "#db2777",
  "#22c55e",
  "#f59e0b",
  "#8b5cf6",
  "#14b8a6",
]
const color = (n: number) => colors[n % colors.length]!
const x = (lane: number) => lane * gap + 14
/** The lines past an open commit. One that joined another is part of that. */
const below = ({ down }: GraphRow) =>
  down
    .filter(
      ({ from, to }) =>
        from === to || !down.some((each) => each.from === to && each.to === to)
    )
    .map(({ to, color }): Edge => ({ from: to, to, color }))

/** Lines through a box of any height. */
function Lines({
  edges,
  width,
  half,
}: {
  edges: readonly Edge[]
  width: number
  half?: "up" | "down"
}) {
  return (
    <svg
      aria-hidden="true"
      className={styles.lines}
      data-half={half}
      viewBox={`0 0 ${width} 16`}
      preserveAspectRatio="none"
      width={width}
    >
      {edges.map(({ from, to, color: at }) => (
        <path
          key={`${from} ${to}`}
          d={
            from === to
              ? `M${x(from)} 0V16`
              : half === "up"
                ? `M${x(from)} 0C${x(from)} 12 ${x(to)} 8 ${x(to)} 16`
                : `M${x(from)} 0C${x(from)} 8 ${x(to)} 4 ${x(to)} 16`
          }
          stroke={color(at)}
        />
      ))}
    </svg>
  )
}

function Lanes({
  row,
  width,
  local,
}: {
  row: GraphRow | undefined
  width: number
  local: boolean
}) {
  return (
    <span
      className={styles.lanes}
      title={local ? "Not pushed yet" : undefined}
      style={{ inlineSize: width }}
    >
      {row && (
        <>
          <Lines edges={row.up} width={width} half="up" />
          <Lines edges={row.down} width={width} half="down" />
        </>
      )}
      <span
        className={styles.dot}
        data-local={local || undefined}
        style={{
          insetInlineStart: x(Math.min(row?.lane ?? 0, most)),
          color: color(row?.color ?? 0),
        }}
      />
    </span>
  )
}

/** The branches and tags at a commit. A pushed branch is named once. */
function Refs({ commit: { refs } }: { commit: Commit }) {
  const here = new Set(
    refs.filter((ref) => ref.kind !== "remote").map((ref) => ref.name)
  )
  const shown = refs.filter(
    ({ kind, name }) =>
      kind !== "remote" || !here.has(name.slice(name.indexOf("/") + 1))
  )
  return shown.slice(0, 3).map(({ kind, name }) => (
    <span
      key={`${kind} ${name}`}
      className={styles.ref}
      data-kind={kind}
      title={name}
    >
      {name}
    </span>
  ))
}
