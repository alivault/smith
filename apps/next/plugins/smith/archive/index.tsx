import { type FacetSelf, type Reference } from "@earendil-works/pi-roam/v1"
import {
  ArchiveIcon,
  command,
  plugin,
  useAction,
  useCommand,
  useHeld,
} from "@earendil-works/pi-roam/v1/web"
import {
  sidePart,
  type SideCommandsProps,
} from "@earendil-works/pi-roam/v1/web/transcript"
import { useState } from "react"
import { Button } from "../ui/button.tsx"
import { PaneSearch } from "../ui/toolbar.tsx"
import {
  ArrowLeftIcon,
  ChevronRightIcon,
  HistoryIcon,
  MessageSquareIcon,
} from "../ui/icons.ts"
import { smith } from "../plugin.ts"
import { Archive, labels, type Sessions, type Messages } from "./contract.ts"
import { registerTarget, Thread, type Place } from "./draft.tsx"
import styles from "./archive.module.css"

export const ArchivePane = plugin(smith.name).sidePart<undefined>(
  "legacy-archive"
)
const browse = {
  id: smith.id("browse-legacy-archive"),
  title: labels.message("open"),
  icon: ArchiveIcon,
}
function Commands({ open }: SideCommandsProps<undefined>) {
  useCommand(browse, () => open())
  return null
}
export function registerArchive(self: FacetSelf) {
  command(self, browse)
  registerTarget(self)
  return {
    translations: labels.translations,
    part: sidePart({
      token: ArchivePane,
      title: labels.message("title"),
      icon: ArchiveIcon,
      commands: Commands,
      component: ArchiveView,
      keepMounted: false,
    }),
  }
}

function ArchiveView({ session, conversation }: Place) {
  const hold = useHeld(Archive, {}, [] as const)
  if (hold.kind !== "ready")
    return (
      <p className={styles.note}>
        {hold.kind === "loading"
          ? "Checking access…"
          : "Only the signed-in machine owner can read an archive."}
      </p>
    )
  return (
    <Browser
      key={`${session}/${conversation}`}
      session={session}
      conversation={conversation}
      api={hold.held.plain}
    />
  )
}

type Page<T> = { data: T; starts: number[] }
// Local state only. Opening the pane, changing a route or typing a query
// never reads the export. Only an explicit user action asks for a page.
function Browser({
  api,
  session,
  conversation,
}: Place & {
  api: Pick<Reference<typeof Archive>, "sessions" | "messages" | "verify">
}) {
  const { run, pending } = useAction()
  const [draft, setDraft] = useState("")
  const [query, setQuery] = useState("")
  const [list, setList] = useState<Page<Sessions>>()
  const [thread, setThread] = useState<Page<Messages>>()
  const [error, setError] = useState("")
  function clear() {
    setThread(undefined)
    setList(undefined)
    setDraft("")
    setQuery("")
    setError("")
  }
  function unavailable(auth: boolean) {
    clear()
    setError(
      auth
        ? "Archive unavailable. Check your connection and owner sign-in."
        : "No readable archive, or the snapshot changed. Attach a standalone export on the Smith Next host, then browse again."
    )
  }
  async function search(term: string, starts: number[] = [], version?: string) {
    if (pending) return
    const before = starts.at(-1)
    const result = await run((ctx) =>
      api.sessions(
        {
          query: term,
          ...(before ? { before } : {}),
          ...(version ? { version } : {}),
        },
        ctx
      )
    )
    if (result.kind !== "done" || !result.value)
      return unavailable(result.kind !== "done")
    setQuery(term)
    setDraft(term)
    setError("")
    setList({ data: result.value, starts })
  }
  async function read(id: string, starts: number[] = []) {
    if (!list || pending) return
    const after = starts.at(-1)
    const result = await run((ctx) =>
      api.messages(
        { id, version: list.data.version, ...(after ? { after } : {}) },
        ctx
      )
    )
    if (result.kind !== "done" || !result.value)
      return unavailable(result.kind !== "done")
    setThread({ data: result.value, starts })
  }
  const page = thread ?? list
  const next = page?.data.next
  function move(starts: number[]) {
    if (thread) void read(thread.data.agent.id, starts)
    else if (list) void search(query, starts, list.data.version)
  }
  return (
    <div data-smith-ui="" className={styles.pane} aria-busy={pending}>
      <header>
        {thread ? (
          <Button
            size="sm"
            variant="ghost"
            disabled={pending}
            onClick={() => setThread(undefined)}
          >
            <ArrowLeftIcon aria-hidden="true" /> Sessions
          </Button>
        ) : (
          <strong className="flex min-w-0 items-center gap-2">
            <HistoryIcon
              className="size-4 shrink-0 text-muted-foreground"
              aria-hidden="true"
            />
            Legacy archive
          </strong>
        )}
        {page && (
          <Button variant="ghost" size="sm" disabled={pending} onClick={clear}>
            Clear view
          </Button>
        )}
      </header>
      {!page ? (
        <div className={styles.scroll}>
          <section className={styles.intro}>
            <strong>Read-only snapshot</strong>
            <p>
              Archived text may contain sensitive information. Nothing is copied
              unless you review and confirm an unsent draft.
            </p>
            <p>First, attach a standalone export on the Smith Next host:</p>
            <code>smith-next legacy attach /path/to/snapshot.sqlite</code>
            {error && (
              <p role="status" className="text-destructive">
                {error}
              </p>
            )}
            <Button disabled={pending} onClick={() => void search("")}>
              {pending ? "Opening…" : "Browse attached snapshot"}
            </Button>
          </section>
        </div>
      ) : (
        <>
          {thread ? (
            <div
              className={styles.scroll}
              key={`messages:${thread.starts.length}`}
            >
              <Thread
                api={api}
                session={session}
                conversation={conversation}
                data={thread.data}
                busy={pending}
              />
            </div>
          ) : (
            list && (
              <>
                <form
                  onSubmit={(e) => {
                    e.preventDefault()
                    void search(draft.trim(), [], list.data.version)
                  }}
                >
                  <PaneSearch
                    disabled={pending}
                    maxLength={120}
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    placeholder="Session name or ID"
                    aria-label="Session name or ID"
                  />
                  <Button type="submit" variant="secondary" disabled={pending}>
                    Search
                  </Button>
                </form>
                <div
                  className={styles.scroll}
                  key={`${query}:${list.starts.length}`}
                >
                  <small>
                    {query ? `Matches for “${query}”` : "Newest sessions first"}{" "}
                    · Up to 100 sessions searched per batch
                  </small>
                  {!list.data.agents.length && (
                    <p>
                      No matches in this batch.
                      {next ? " Try the next batch." : ""}
                    </p>
                  )}
                  {list.data.agents.map((row) => (
                    <Button
                      variant="ghost"
                      key={row.id}
                      className={styles.session}
                      disabled={pending}
                      onClick={() => void read(row.id)}
                    >
                      <MessageSquareIcon
                        className="size-4 text-muted-foreground"
                        aria-hidden="true"
                      />
                      <span className="min-w-0 flex-1">
                        <span dir="auto">{row.name}</span>
                        <small>
                          {row.id}
                          {row.createdAt
                            ? ` · ${new Date(row.createdAt).toLocaleString()}`
                            : ""}
                        </small>
                      </span>
                      <ChevronRightIcon
                        className="size-4 text-muted-foreground"
                        aria-hidden="true"
                      />
                    </Button>
                  ))}
                </div>
              </>
            )
          )}
          <footer>
            <Button
              variant="ghost"
              size="sm"
              disabled={pending || page.starts.length === 0}
              onClick={() => move(page.starts.slice(0, -1))}
            >
              Previous
            </Button>
            <small aria-live="polite">
              {pending ? "Loading…" : `Batch ${page.starts.length + 1}`}
            </small>
            <Button
              variant="ghost"
              size="sm"
              disabled={pending || !next}
              onClick={() => {
                if (next) move([...page.starts, next])
              }}
            >
              Next
            </Button>
          </footer>
        </>
      )}
    </div>
  )
}
