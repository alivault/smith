import * as React from "react"
import { SearchIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command"
import { Kbd } from "@/components/ui/kbd"
import { Spinner } from "@/components/ui/spinner"
import { TitleTooltip } from "@/components/ui/tooltip"
import { useMachineId } from "@/lib/smith/machine-context"
import { buildRequestUrl, fetchJson } from "./app-shell-utils"
import {
  formatShortcutLabel,
  isMacPlatform,
  matchesShortcutEvent,
} from "./keyboard-shortcuts"

const findShortcut = isMacPlatform ? "Meta+F" : "Control+F"

export type SearchHit = {
  id: string
  index: number
  role: "user" | "assistant" | "tool"
  snippet: string
  /** The tool call to show, when it is known; else the text finds it. */
  callId?: string
}
type Page = { items: SearchHit[]; total: number }
/** With the text that they are for: the old ones stay while the next load. */
type Results = Page & { query: string }

const PAGE_SIZE = 50
/** The item that loads more results. Not the ID of a hit. */
const MORE = "more-results"

const ROLE_LABELS = { user: "You", assistant: "Assistant", tool: "Tool" }

function Snippet({ text, query }: { text: string; query: string }) {
  const match = new RegExp(
    query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
    "iu"
  ).exec(text)
  if (!match) return text
  return (
    <>
      {text.slice(0, match.index)}
      <mark className="rounded-xs bg-yellow-300/50 text-inherit">
        {match[0]}
      </mark>
      {text.slice(match.index + match[0].length)}
    </>
  )
}

export function ConversationSearch({
  agentId,
  contextId,
  onJump,
}: {
  agentId: string
  contextId: string
  onJump: (hit: SearchHit, query: string, signal: AbortSignal) => Promise<void>
}) {
  const machineId = useMachineId()
  const [open, setOpen] = React.useState(false)
  const [input, setInput] = React.useState("")
  const query = input.trim()
  const [offset, setOffset] = React.useState(0)
  const [results, setResults] = React.useState<Results>()
  /** The highlighted item. */
  const [selected, setSelected] = React.useState("")
  /** The hit that you opened: the search starts there when it opens again. */
  const openedRef = React.useRef("")
  const [error, setError] = React.useState("")
  const [busy, setBusy] = React.useState(false)
  const trigger = React.useRef<HTMLButtonElement>(null)
  const field = React.useRef<HTMLInputElement>(null)
  React.useEffect(() => {
    function find(event: KeyboardEvent) {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        !matchesShortcutEvent(event, findShortcut)
      )
        return
      const button = trigger.current
      if (!button?.closest('[data-conversation-visible="true"]')) return
      // A page of the window is in front of the conversation.
      if (button.closest("[inert]")) return
      if (open) {
        event.preventDefault()
        field.current?.focus()
        field.current?.select()
        return
      }
      // The transcript often leaves focus on body. Keep browser and editor
      // Find intact when another pane or a dialog has focus.
      const target = event.target
      if (
        button.closest('[inert],[aria-hidden="true"]') ||
        (target instanceof Element &&
          target !== document.body &&
          !target.closest(
            '[data-tab-body="conversation"],[data-smith-agent-content]'
          ))
      )
        return
      event.preventDefault()
      button.click()
    }
    window.addEventListener("keydown", find)
    return () => window.removeEventListener("keydown", find)
  }, [open])
  const navigation = React.useRef<AbortController | null>(null)
  React.useEffect(() => () => navigation.current?.abort(), [])
  React.useEffect(() => {
    if (!open || !query) return
    const controller = new AbortController()
    const timer = window.setTimeout(
      () => {
        const url = buildRequestUrl("/api/agent/search", {
          machineId,
          contextId,
          agentId,
          searchParams: { q: query, offset, limit: PAGE_SIZE },
        })
        void fetchJson<Page>(url, { signal: controller.signal })
          .then((page) => {
            if (controller.signal.aborted) return
            if (!offset) {
              const opened = openedRef.current
              if (page.items.some(({ id }) => id === opened))
                setSelected(opened)
              setResults({ ...page, query })
              return
            }
            // Go on at the first new result.
            if (page.items[0]) setSelected(page.items[0].id)
            setResults((previous) => ({
              query,
              total: page.total,
              items: [
                ...new Map(
                  [...(previous?.items ?? []), ...page.items].map((item) => [
                    item.id,
                    item,
                  ])
                ).values(),
              ],
            }))
          })
          .catch(() => {
            if (controller.signal.aborted) return
            setResults(undefined)
            setOffset(0)
            setError(
              "Could not search this conversation. Check the connection and server version."
            )
          })
      },
      offset ? 0 : 180
    )
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [agentId, contextId, machineId, query, open, offset])
  function changeOpen(value: boolean) {
    navigation.current?.abort()
    setBusy(false)
    setOpen(value)
    setError("")
    setResults(undefined)
    setOffset(0)
  }
  const items = query ? (results?.items ?? []) : []
  const current = results?.query === query
  const more = current && results.items.length < results.total
  const highlighted =
    (more && selected === MORE) || items.some(({ id }) => id === selected)
      ? selected
      : (items[0]?.id ?? "")
  // The highlighted hit can be new in the list, and cmdk scrolls too early.
  const showHighlighted = React.useEffectEvent(() => {
    if (!highlighted) return
    field.current
      ?.closest("[cmdk-root]")
      ?.querySelector(`[cmdk-item][data-value="${CSS.escape(highlighted)}"]`)
      ?.scrollIntoView({ block: "nearest" })
  })
  React.useEffect(() => showHighlighted(), [results])
  const loadingMore = more && results.items.length <= offset
  const status = busy
    ? "Opening message…"
    : !current
      ? "Searching…"
      : !results.total
        ? "No matches"
        : `${results.total.toLocaleString()} ${results.total === 1 ? "match" : "matches"} · Newest first`
  async function choose(hit: SearchHit) {
    // The results of the text before this one: wait for the new ones.
    if (busy || !current) return
    const controller = new AbortController()
    navigation.current = controller
    setBusy(true)
    setError("")
    try {
      await onJump(hit, query, controller.signal)
      if (controller.signal.aborted) return
      openedRef.current = hit.id
      changeOpen(false)
    } catch {
      if (!controller.signal.aborted) {
        setError(
          "Could not load that message. Search again to refresh the results."
        )
        setBusy(false)
      }
    }
  }
  return (
    <>
      <TitleTooltip
        title="Search conversation"
        kbd={formatShortcutLabel(findShortcut)}
      >
        <Button
          ref={trigger}
          aria-keyshortcuts={findShortcut}
          size="icon"
          variant="ghost"
          className="shrink-0"
          aria-label="Search conversation"
          onClick={() => changeOpen(true)}
        >
          <SearchIcon />
        </Button>
      </TitleTooltip>
      <CommandDialog
        open={open}
        onOpenChange={changeOpen}
        title="Search conversation"
        description="Search the messages and the tool output of this conversation."
        // On a phone, at the top: the keyboard covers the bottom.
        className="max-md:top-[calc(1rem+env(safe-area-inset-top))] max-md:translate-y-0 sm:max-w-2xl"
        initialFocus={field}
      >
        <Command
          shouldFilter={false}
          loop
          value={highlighted}
          onValueChange={setSelected}
        >
          <CommandInput
            ref={field}
            aria-label="Search messages"
            placeholder="Search messages and tool output"
            className="text-base md:text-sm"
            value={input}
            readOnly={busy}
            onFocus={(event) => event.currentTarget.select()}
            onValueChange={(value) => {
              setInput(value)
              if (value.trim() === query) return
              setSelected("")
              openedRef.current = ""
              setOffset(0)
              setError("")
            }}
          />
          <span role="status" className="sr-only">
            {query ? error || status : ""}
          </span>
          <CommandList className="max-h-[45dvh] md:max-h-[min(70vh,32rem)]">
            {query && (error || !items.length) ? (
              <CommandEmpty className="px-3 text-muted-foreground">
                {error || status}
              </CommandEmpty>
            ) : null}
            {items.length ? (
              <CommandGroup heading={error || status}>
                {items.map((hit) => (
                  <CommandItem
                    key={hit.id}
                    value={hit.id}
                    onSelect={() => void choose(hit)}
                    className="items-start py-2"
                  >
                    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="text-xs font-medium text-muted-foreground">
                        {ROLE_LABELS[hit.role]} · #
                        {(hit.index + 1).toLocaleString()}
                      </span>
                      <span className="wrap-anywhere">
                        <Snippet text={hit.snippet} query={results!.query} />
                      </span>
                    </div>
                  </CommandItem>
                ))}
                {more ? (
                  <CommandItem
                    value={MORE}
                    onSelect={() => {
                      if (!busy && !loadingMore) setOffset(offset + PAGE_SIZE)
                    }}
                    className="justify-center py-2 text-muted-foreground"
                  >
                    {loadingMore ? <Spinner /> : null}
                    Load more results
                  </CommandItem>
                ) : null}
              </CommandGroup>
            ) : null}
          </CommandList>
          <div className="hidden flex-wrap items-center gap-x-3 gap-y-1 border-t border-border/70 px-3 py-2 text-xs text-muted-foreground md:flex">
            <span className="inline-flex items-center gap-1">
              <Kbd>Enter</Kbd> Open
            </span>
            <span className="inline-flex items-center gap-1">
              <Kbd>Esc</Kbd> Close
            </span>
          </div>
        </Command>
      </CommandDialog>
    </>
  )
}
