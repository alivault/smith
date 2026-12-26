import {
  type Context,
  type FacetSelf,
  type SessionId,
  sessionOf,
  withAbortSignal,
} from "@earendil-works/pi-roam/v1"
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness"
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions"
import {
  command,
  pageHold,
  SearchIcon as CommandIcon,
  useAction,
  useCommand,
  useHeld,
  useLocate,
  usePageView,
} from "@earendil-works/pi-roam/v1/web"
import { useMainConversation } from "@earendil-works/pi-roam/v1/web/sessions"
import { TranscriptEntryLink } from "@earendil-works/pi-roam/v1/web/transcript"
import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  useSyncExternalStore,
} from "react"
import { smith } from "../plugin.ts"
import { Button } from "../ui/button.tsx"
import { Surface, SurfaceClose, SurfaceTitle } from "../ui/dialog.tsx"
import { Input } from "../ui/input.tsx"
import { Find, type Found, type Hit, queryMax } from "./contract.ts"
import { matcher } from "./scan-text.ts"

const labels = smith.messages({ en: { find: "Search conversation" } }, "find")
const find = {
  id: smith.id("find"),
  title: labels.message("find"),
  icon: CommandIcon,
  keys: ["mod+f"],
}

// One for the page: the button is in the title, the dialog above everything.
let shown: SessionId | undefined
const listeners = new Set<() => void>()
export function openFind(session: SessionId | undefined) {
  shown = session
  for (const each of listeners) each()
}
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

export function registerFind(self: FacetSelf) {
  command(self, find)
  pageHold(self, FindHold)
  return labels.translations
}

/** Another pane, a terminal or a dialog keeps its own Find, or the browser's. */
function useConversationFocus() {
  const [free, setFree] = useState(true)
  useEffect(() => {
    const read = () => {
      const at = document.activeElement
      setFree(
        !at ||
          at === document.body ||
          at.closest("[data-message], [data-transcript-scroller]") !== null ||
          at.closest(
            '[role="dialog"], [role="menu"], [data-pane-body]:not([data-pane="transcript"]), input, textarea, select, iframe, [contenteditable="true"]'
          ) === null
      )
    }
    const later = () => queueMicrotask(read)
    document.addEventListener("focusin", later)
    document.addEventListener("focusout", later)
    return () => {
      document.removeEventListener("focusin", later)
      document.removeEventListener("focusout", later)
    }
  }, [])
  return free
}

function FindHold() {
  const page = usePageView()
  const at = page.kind === "app" ? page.target?.workspace : undefined
  return at === undefined ? null : <OnSession key={at} workspace={at} />
}
function OnSession({
  workspace,
}: {
  workspace: Parameters<typeof sessionOf>[0]
}) {
  const located = useLocate({ kind: "workspace", workspace })
  const free = useConversationFocus()
  const open = useSyncExternalStore(subscribe, () => shown)
  const session =
    located.kind === "ready" &&
    located.placement === "workspace" &&
    located.row.kind === SessionWorkspace.name
      ? sessionOf(workspace)
      : undefined
  useCommand(find, session && free ? () => openFind(session) : undefined)
  // Another agent's page never shows this one's results.
  useEffect(() => () => openFind(undefined), [])
  return session !== undefined && open === session ? (
    <Dialog session={session} />
  ) : null
}

function Dialog({ session }: { session: SessionId }) {
  const field = useRef<HTMLInputElement>(null)
  const main = useMainConversation(session)
  const close = () => openFind(undefined)
  return (
    <Surface
      onClose={close}
      phone="full"
      initialFocus={field}
      className="h-[min(75dvh,40rem)] max-w-[min(36rem,calc(100vw-2rem))]"
      data={{ "data-smith-find": "" }}
    >
      <div className="flex shrink-0 items-center justify-between gap-2 px-4 pt-3">
        <SurfaceTitle>Search conversation</SurfaceTitle>
        <SurfaceClose onClick={close} />
      </div>
      <Search
        session={session}
        conversation={main.kind === "ready" ? main.main : undefined}
        failed={main.kind === "failed" || main.kind === "unavailable"}
        field={field}
        onChosen={close}
      />
    </Surface>
  )
}

type Results = Found & { query: string }
function Search({
  session,
  conversation,
  failed,
  field,
  onChosen,
}: {
  session: SessionId
  conversation: ConversationKey | undefined
  failed: boolean
  field: React.RefObject<HTMLInputElement | null>
  onChosen: () => void
}) {
  const hold = useHeld(
    Find,
    conversation === undefined ? undefined : { session, conversation },
    []
  )
  const api = hold.kind === "ready" ? hold.held : undefined
  const action = useAction(api)
  const [input, setInput] = useState("")
  const query = input.trim()
  const [results, setResults] = useState<Results>()
  const [error, setError] = useState(false)
  const [busy, setBusy] = useState(false)
  const list = useRef<HTMLDivElement>(null)
  const request = useRef<AbortController>(undefined)

  /** Goes on, part by part, until there is something new or the start. */
  const look = useEffectEvent(async (from: Results | undefined) => {
    if (!api) return
    request.current?.abort()
    const own = new AbortController()
    request.current = own
    setError(false)
    setBusy(true)
    const hits = from?.hits ?? []
    let next = from?.next ?? undefined
    for (;;) {
      const before = next
      const answer = await action.overlap((ctx: Context) =>
        api.plain.search(
          { query, ...(before === undefined ? {} : { before }) },
          withAbortSignal(own.signal, ctx)
        )
      )
      if (own.signal.aborted) return
      if (answer.kind !== "done") {
        setError(true)
        break
      }
      const found = answer.value
      next = found.next ?? undefined
      if (found.hits.length || next === undefined) {
        setResults({
          query,
          hits: [...hits, ...found.hits],
          next: found.next,
        })
        break
      }
    }
    setBusy(false)
  })
  useEffect(() => {
    if (!api || !query) return
    const timer = setTimeout(() => void look(undefined), 180)
    return () => {
      clearTimeout(timer)
      request.current?.abort()
    }
  }, [api, query])

  const current = results?.query === query ? results : undefined
  const count = current?.hits.length ?? 0
  const unavailable =
    failed || hold.kind === "failed" || hold.kind === "unavailable"
  return (
    <>
      <div className="shrink-0 px-4 py-3">
        <Input
          ref={field}
          type="search"
          aria-label="Search messages"
          placeholder="Search messages and tool output…"
          maxLength={queryMax}
          value={input}
          className="pointer-coarse:h-10"
          onChange={(event) => setInput(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.nativeEvent.isComposing) return
            event.preventDefault()
            list.current?.querySelector("a")?.click()
          }}
        />
        <p
          role="status"
          className="m-0 min-h-4 pt-2 text-xs text-muted-foreground"
        >
          {unavailable || error
            ? "Could not search this conversation. Try again."
            : !query
              ? ""
              : !current
                ? "Searching…"
                : count
                  ? `${count.toLocaleString()}${current.next === null ? "" : "+"} ${count === 1 ? "match" : "matches"} · Newest first`
                  : "No matches"}
        </p>
      </div>
      <div
        ref={list}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]"
      >
        {query !== "" &&
          conversation !== undefined &&
          current?.hits.map((hit) => (
            <Result
              key={hit.entry}
              hit={hit}
              query={query}
              session={session}
              conversation={conversation}
              onChosen={onChosen}
            />
          ))}
        {current && current.next !== null && (
          <Button
            variant="ghost"
            className="w-full pointer-coarse:h-11"
            disabled={busy}
            onClick={() => void look(current)}
          >
            {busy ? "Searching…" : "Show earlier matches"}
          </Button>
        )}
      </div>
    </>
  )
}

const who = { user: "Message", assistant: "Answer", tool: "Tool output" }
function Result({
  hit,
  query,
  session,
  conversation,
  onChosen,
}: {
  hit: Hit
  query: string
  session: SessionId
  conversation: ConversationKey
  onChosen: () => void
}) {
  const at = matcher(query).exec(hit.snippet)
  return (
    <TranscriptEntryLink
      session={session}
      conversation={conversation}
      entry={hit.target as Parameters<typeof TranscriptEntryLink>[0]["entry"]}
    >
      {(href) => (
        <a
          href={href}
          data-pi-roam-reactivate=""
          data-smith-find-hit={hit.role}
          className="flex flex-col gap-1 rounded-md px-2 py-2 text-foreground no-underline outline-none hover:bg-accent focus-visible:bg-accent"
          // After the page has followed the link.
          onClick={() => setTimeout(onChosen)}
        >
          <span className="text-xs font-medium text-muted-foreground">
            {who[hit.role]}
          </span>
          <span className="text-sm [overflow-wrap:anywhere]">
            {at ? (
              <>
                {hit.snippet.slice(0, at.index)}
                <mark className="rounded-xs bg-yellow-300/50 text-inherit">
                  {at[0]}
                </mark>
                {hit.snippet.slice(at.index + at[0].length)}
              </>
            ) : (
              hit.snippet
            )}
          </span>
        </a>
      )}
    </TranscriptEntryLink>
  )
}
