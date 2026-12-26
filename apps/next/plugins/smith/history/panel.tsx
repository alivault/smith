import { type Context, withAbortSignal } from "@earendil-works/pi-roam/v1"
import type { Location } from "@earendil-works/pi-roam/v1/harness"
import {
  ContextMenu,
  useAction,
  useNarrowViewport,
  usePageSlot,
} from "@earendil-works/pi-roam/v1/web"
import { TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions"
import {
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from "react"
import { ChevronRightIcon, LoaderCircleIcon } from "../ui/icons.ts"
import { PaneSearch } from "../ui/toolbar.tsx"
import { cn } from "../ui/utils.ts"
import type { Repo } from "./bar.tsx"
import { CommitActs, CommitDetail, CommitItems } from "./commit.tsx"
import type { Commit } from "./contract.ts"
import { type Edge, graph, type GraphRow } from "./graph.ts"
import styles from "./history.module.css"
import type { Repository } from "./read.ts"
import { historyShown, onShowHistory } from "./shown.ts"

const page = 100
type Log = {
  commits: Commit[]
  more: boolean
  remote: boolean
  web?: string
  find: string
}

/** The commits, read again when the repository changes. */
function useLog(
  { api, at }: Repository,
  generation: number,
  open: boolean,
  find: string
) {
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
    if (!open) return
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
  }, [generation, open, find, count])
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

/** The history below the changes, to fold and to size, as in Smith. */
export function HistoryPanel({
  repo,
  api,
  at,
  generation,
}: Repository & { repo: Repo; at: Location; generation: number }) {
  const narrow = useNarrowViewport()
  const [stored, store] = usePageSlot(historyShown)
  const open = stored.open ?? !narrow
  const [find, setFind] = useState("")
  const log = useLog({ api, at }, generation, open, find.trim())
  const panel = useRef<HTMLElement>(null)
  const show = useEffectEvent(() => store({ ...stored, open: true }))
  useEffect(() => onShowHistory(() => show()), [])
  const waiting = repo.data?.upstream ? repo.data.ahead : 0

  function size(height: number) {
    const room = panel.current?.parentElement?.clientHeight ?? 0
    const most = Math.max(least, room - 160)
    store({
      open: true,
      height: Math.round(Math.min(most, Math.max(least, height))),
    })
  }
  function drag(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || !panel.current) return
    event.preventDefault()
    const from = event.clientY
    const height = panel.current.offsetHeight
    const handle = event.currentTarget
    handle.setPointerCapture(event.pointerId)
    const move = (next: globalThis.PointerEvent) =>
      size(height + from - next.clientY)
    const end = () => {
      handle.removeEventListener("pointermove", move)
      handle.removeEventListener("pointerup", end)
      handle.removeEventListener("pointercancel", end)
    }
    handle.addEventListener("pointermove", move)
    handle.addEventListener("pointerup", end)
    handle.addEventListener("pointercancel", end)
  }
  function step(event: KeyboardEvent) {
    const by = { ArrowUp: 24, ArrowDown: -24 }[event.key]
    if (!by || !panel.current) return
    event.preventDefault()
    size(panel.current.offsetHeight + by)
  }
  return (
    <section
      ref={panel}
      aria-label="History"
      className={styles.panel}
      data-smith-history=""
      data-open={open || undefined}
      style={open ? { height: stored.height ?? "45%" } : undefined}
    >
      {open && (
        <div
          role="separator"
          tabIndex={0}
          aria-label="Size of the history"
          aria-orientation="horizontal"
          className={styles.handle}
          onPointerDown={drag}
          onKeyDown={step}
        />
      )}
      <header className={styles.bar}>
        <button
          type="button"
          className={styles.title}
          aria-expanded={open}
          onClick={() => store({ ...stored, open: !open })}
        >
          <ChevronRightIcon
            aria-hidden="true"
            className={cn(
              "size-3.5 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none",
              open && "rotate-90"
            )}
          />
          <span>History</span>
          {waiting > 0 && (
            <span className={styles.waitingCount}>{waiting} not pushed</span>
          )}
        </button>
        {open && (
          <div className="flex max-w-56 min-w-0 flex-1 items-center">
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
              placeholder="Search"
            />
          </div>
        )}
      </header>
      {open && (
        <List log={log} repo={repo} api={api} at={at} find={find.trim()} />
      )}
    </section>
  )
}
const least = 140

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
                  <span className={styles.subject}>
                    {commit.subject || "(no subject)"}
                  </span>
                  <Refs commit={commit} />
                  <span className={styles.author}>{commit.author}</span>
                  <span className={styles.time}>
                    <TimeAgo at={commit.at} />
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
                  {row && <Lines edges={row.down.map(through)} width={width} />}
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
const through = ({ to, color }: Edge): Edge => ({ from: to, to, color })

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
