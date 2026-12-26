import { PaneSearch, ToolButton } from "../ui/toolbar.tsx"
import { Button } from "../ui/button.tsx"
import { RefreshCwIcon } from "../ui/icons.ts"
import { smithKeys } from "../shortcuts.ts"
import type { FacetSelf, SessionId } from "@earendil-works/pi-roam/v1"
import {
  command,
  HistoryIcon,
  plugin,
  useCommand,
} from "@earendil-works/pi-roam/v1/web"
import { TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions"
import {
  sidePart,
  type SideCommandsProps,
  type SidePartProps,
} from "@earendil-works/pi-roam/v1/web/transcript"
import { useEffect, useEffectEvent, useState } from "react"
import { smith } from "../plugin.ts"
import { GitBar, gitChanged, gitEvent } from "./bar.tsx"
import { CommitDetail, commitPart } from "./commit.tsx"
import { limit, messages } from "./contract.ts"
import styles from "./history.module.css"
import { type Repository, useRead, useRepository } from "./read.ts"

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
    commit: commitPart,
  }
}

function HistoryView({ session, conversation }: SidePartProps<undefined>) {
  const found = useRepository(session, conversation)
  if ("note" in found) return <p className={styles.note}>{found.note}</p>
  const { key, api, at } = found
  return <Commits key={key} api={api} at={at} session={session} />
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
              <div
                className={styles.commit}
                data-open={open || undefined}
                key={id}
              >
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
