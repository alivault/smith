import { QUERY_MAX, withAbortSignal } from "@earendil-works/pi-roam/v1"
import {
  SessionSearch,
  type SearchHit,
} from "@earendil-works/pi-roam/v1/search"
import { useAction, useHeld } from "@earendil-works/pi-roam/v1/web"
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
        hits?.map((hit) => (
          <TranscriptEntryLink
            key={`${hit.session}/${hit.conversation}/${hit.entry}`}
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
        ))
      )}
    </section>
  )
}
