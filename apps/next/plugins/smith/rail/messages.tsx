import {
  QUERY_MAX,
  type WorkspaceId,
  withAbortSignal,
} from "@earendil-works/pi-roam/v1"
import {
  SessionSearch,
  type SearchHit,
} from "@earendil-works/pi-roam/v1/search"
import {
  useAction,
  useHeld,
  useWorkspace,
  useLinks,
} from "@earendil-works/pi-roam/v1/web"
import { TranscriptEntryLink } from "@earendil-works/pi-roam/v1/web/transcript"
import { useEffect, useState } from "react"
import styles from "./rail.module.css"

export function Messages({
  query,
  clear,
}: {
  query: string
  clear: () => void
}) {
  // Use the reader's permissions and the runtime's existing search index.
  // Never cache transcripts in the browser or open workers just for search.
  const hold = useHeld(SessionSearch, {}, [] as const)
  const held = hold.kind === "ready" ? hold.held : undefined
  const { overlap } = useAction(held)
  const [result, setResult] = useState<{
    owner: typeof held
    hits: SearchHit[] | null
  }>()
  const hits = held && result?.owner === held ? result.hits : undefined
  useEffect(() => {
    if (!held || query.length > QUERY_MAX) return
    const signal = new AbortController()
    const timer = setTimeout(() => {
      void overlap((ctx) =>
        held.plain.search(
          { query, limit: 30 },
          withAbortSignal(signal.signal, ctx)
        )
      ).then((answer) => {
        if (!signal.signal.aborted)
          setResult({
            owner: held,
            hits: answer.kind === "done" ? answer.value : null,
          })
      })
    }, 220)
    return () => {
      clearTimeout(timer)
      signal.abort()
    }
  }, [held, overlap, query])
  const note =
    query.length > QUERY_MAX
      ? "Query too long"
      : hold.kind === "loading"
        ? "Searching…"
        : !held || hits === null
          ? "Search unavailable"
          : !hits
            ? "Searching…"
            : !hits.length
              ? "No matching messages"
              : null
  return (
    <section className={styles.results} aria-label="Matching messages">
      <h3>Messages</h3>
      {note ? (
        <p role="status">{note}</p>
      ) : (
        hits?.map((hit) => {
          const key = `${hit.session}/${hit.conversation}/${hit.entry}`
          // The private runtime extends the pinned search contract.
          const placement: { kind: string; parent?: WorkspaceId } =
            hit.place.placement
          if (placement.kind === "archived" && placement.parent)
            return (
              <Archived
                key={key}
                parent={placement.parent}
                hit={hit}
                clear={clear}
              />
            )
          return (
            <TranscriptEntryLink
              key={key}
              session={hit.session}
              entry={hit.entry}
              conversation={hit.conversation}
            >
              {(href) => (
                <a href={href} onClick={clear}>
                  <strong>{hit.place.title || "Untitled agent"}</strong>
                  <span>{hit.snippet}</span>
                </a>
              )}
            </TranscriptEntryLink>
          )
        })
      )}
    </section>
  )
}

function Archived({
  parent,
  hit,
  clear,
}: {
  parent: WorkspaceId
  hit: SearchHit
  clear: () => void
}) {
  const place = useWorkspace(parent, ["info"])
  const held = place.kind === "ready" ? place.held : undefined
  const move = held?.can.move
  const action = useAction(held)
  const links = useLinks()
  return (
    <article>
      <strong>{hit.place.title || "Untitled agent"}</strong>
      <small>Archived</small>
      <span>{hit.snippet}</span>
      {move && (
        <button
          type="button"
          disabled={action.pending}
          onClick={async () => {
            const result = await action.run((ctx) =>
              move.archiveWorkspace(
                { workspace: hit.session, archived: false },
                ctx
              )
            )
            if (result.kind === "done") {
              clear()
              links.open({ kind: "workspace", workspace: hit.session })
            }
          }}
        >
          Restore and open
        </button>
      )}
      {action.error && <span role="alert">{action.error}</span>}
    </article>
  )
}
