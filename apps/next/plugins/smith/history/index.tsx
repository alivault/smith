import { PaneSearch, ToolButton } from "../ui/toolbar.tsx"
import { Button } from "../ui/button.tsx"
import { RefreshCwIcon } from "../ui/icons.ts"
import { smithKeys } from "../shortcuts.ts"
import {
  type Context,
  type FacetSelf,
  type Reference,
  type SessionId,
  withAbortSignal,
} from "@earendil-works/pi-roam/v1"
import type { Location } from "@earendil-works/pi-roam/v1/harness"
import {
  command,
  HistoryIcon,
  plugin,
  useAction,
  useCommand,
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
import { useEffect, useEffectEvent, useState } from "react"
import { smith } from "../plugin.ts"
import { GitBar, gitChanged, gitEvent } from "./bar.tsx"
import { History, limit, messages } from "./contract.ts"
import styles from "./history.module.css"

export const HistoryPane =
  plugin("alivault.smith").sidePart<undefined>("history")
const openHistory = {
  id: smith.id("open-history"),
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
  const where = useConversationLocation(session, conversation)
  const hold = useHeld(History, { session }, [])
  if (hold.kind !== "ready" || where.kind !== "ready") {
    const note =
      hold.kind === "failed"
        ? hold.error
        : where.kind === "failed"
          ? where.error
          : hold.kind === "loading" || where.kind === "loading"
            ? "Loading…"
            : "Git history is unavailable."
    return <p className={styles.note}>{note}</p>
  }
  const at = where.chosen
  if (!at) return <p className={styles.note}>No directory selected.</p>
  return (
    <Commits
      key={JSON.stringify([session, where.key, at.machine, at.folder])}
      api={hold.held.plain}
      at={at}
      session={session}
    />
  )
}

type Repository = {
  api: Pick<Reference<typeof History>, "recent" | "show">
  at: Location
}

// Both call sites are keyed by the repository; details are also keyed by commit.
// Dismissing a row while git is still reading its patch aborts the call.
function useRead<T>(load: (ctx: Context) => Promise<T>) {
  const action = useAction()
  const [generation, setGeneration] = useState(0)
  const [answer, setAnswer] = useState<{ data?: T; error?: string }>({})
  const ask = useEffectEvent((signal: AbortSignal) =>
    action.overlap((ctx) => load(withAbortSignal(signal, ctx)))
  )
  useEffect(() => {
    const request = new AbortController()
    void ask(request.signal).then((result) => {
      if (request.signal.aborted) return
      setAnswer(
        result.kind === "done"
          ? { data: result.value }
          : {
              error:
                result.kind === "failed" ? result.error : "Request cancelled.",
            }
      )
    })
    return () => request.abort()
  }, [generation])
  return {
    ...answer,
    refresh: () => {
      setGeneration((n) => n + 1)
    },
  }
}

function Commits({ api, at, session }: Repository & { session: SessionId }) {
  const [query, setQuery] = useState("")
  const [expanded, setExpanded] = useState<string>()
  const { data, error, refresh } = useRead((ctx) => api.recent({ at }, ctx))
  const again = useEffectEvent(refresh)
  useEffect(() => {
    const changed = () => again()
    window.addEventListener(gitEvent, changed)
    return () => window.removeEventListener(gitEvent, changed)
  }, [])
  const term = query.trim().toLowerCase()
  const rows = data?.filter((commit) =>
    [commit.subject, commit.author, commit.id].some((field) =>
      field.toLowerCase().includes(term)
    )
  )
  return (
    <div data-smith-ui="" className={styles.pane}>
      <GitBar session={session} location={at} />
      <div className={styles.tools}>
        <PaneSearch
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="Search recent commits by subject, author or hash"
          placeholder="Search commits"
        />
        <ToolButton
          onClick={() => {
            gitChanged()
            refresh()
          }}
          disabled={!data && !error}
          label="Refresh"
        >
          <RefreshCwIcon />
        </ToolButton>
      </div>
      <div className={styles.list}>
        {error ? (
          <p className={styles.note}>{error}</p>
        ) : !rows ? (
          <p className={styles.note}>Loading history…</p>
        ) : !rows.length ? (
          <p className={styles.note}>
            {term ? "No matching commits" : "No commits"}
          </p>
        ) : (
          rows.map(({ id, subject, author, at: time }) => {
            const open = expanded === id
            return (
              <div className={styles.commit} key={id}>
                <Button
                  variant="ghost"
                  size="sm"
                  className={`${styles.row} block h-auto w-full rounded-none py-2 pr-3 pl-7 text-left whitespace-normal text-foreground`}
                  aria-expanded={open}
                  onClick={() => setExpanded(open ? undefined : id)}
                >
                  <span className={styles.subject}>
                    {subject || "(no subject)"}
                  </span>
                  <span className={styles.meta}>
                    <code>{id.slice(0, 7)}</code> · {author} ·{" "}
                    <TimeAgo at={time} />
                  </span>
                </Button>
                {open && <CommitDetail api={api} at={at} id={id} />}
              </div>
            )
          })
        )}
        {data?.length === limit && (
          <p className={styles.note}>
            Search covers the latest {limit} commits.
          </p>
        )}
      </div>
    </div>
  )
}

function CommitDetail({ api, at, id }: Repository & { id: string }) {
  const { data, error, refresh } = useRead((ctx) => api.show({ at, id }, ctx))
  if (error)
    return (
      <p className={styles.note}>
        {error}{" "}
        <Button variant="outline" size="sm" onClick={refresh}>
          Try again
        </Button>
      </p>
    )
  if (!data) return <p className={styles.note}>Loading diff…</p>
  return (
    <div className={styles.detail}>
      <code className={styles.hash}>{id}</code>
      {data.body && <p className={styles.body}>{data.body}</p>}
      {data.patch.trim() ? (
        <pre aria-label="Commit diff" tabIndex={0}>
          {data.patch.split("\n").map((line, index) => (
            <span key={index} data-type={lineType(line)}>
              {line}
              {"\n"}
            </span>
          ))}
        </pre>
      ) : (
        !data.cut && <p className={styles.note}>No file changes.</p>
      )}
      {data.cut && (
        <p className={styles.note}>
          Large commit. Only the beginning is shown.
        </p>
      )}
    </div>
  )
}

function lineType(line: string) {
  if (line.startsWith("diff --git ")) return "file"
  if (line.startsWith("@@")) return "hunk"
  if (line.startsWith("+") && !line.startsWith("+++ ")) return "add"
  if (line.startsWith("-") && !line.startsWith("--- ")) return "delete"
  return undefined
}
