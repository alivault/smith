import * as React from "react"
import { SearchIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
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
type Results = { items: SearchHit[]; total: number }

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
          searchParams: { q: query, offset, limit: 50 },
        })
        void fetchJson<Results>(url, { signal: controller.signal })
          .then((page) => {
            if (controller.signal.aborted) return
            setResults((previous) =>
              offset && previous
                ? {
                    total: page.total,
                    items: [
                      ...new Map(
                        [...previous.items, ...page.items].map((item) => [
                          item.id,
                          item,
                        ])
                      ).values(),
                    ],
                  }
                : page
            )
          })
          .catch(() => {
            if (!controller.signal.aborted)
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
  async function choose(hit: SearchHit) {
    if (busy) return
    const controller = new AbortController()
    navigation.current = controller
    setBusy(true)
    setError("")
    try {
      await onJump(hit, query, controller.signal)
      if (!controller.signal.aborted) changeOpen(false)
    } catch {
      if (!controller.signal.aborted) {
        setError(
          "Could not load that message. Search again to refresh the results."
        )
        setBusy(false)
      }
    }
  }
  const more = results && offset + 50 < results.total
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
      <Dialog open={open} onOpenChange={changeOpen}>
        <DialogContent
          initialFocus={field}
          className="flex max-h-[75dvh] flex-col gap-3 overflow-hidden sm:max-w-xl"
        >
          <DialogTitle>Search conversation</DialogTitle>
          <Input
            ref={field}
            type="search"
            aria-label="Search messages"
            placeholder="Search messages and tool output…"
            value={input}
            readOnly={busy}
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => {
              const value = e.currentTarget.value
              setInput(value)
              if (value.trim() !== query) {
                setResults(undefined)
                setOffset(0)
                setError("")
              }
            }}
            onKeyDown={(event) => {
              const first = results?.items[0]
              if (
                event.key === "Enter" &&
                first &&
                !event.nativeEvent.isComposing
              ) {
                event.preventDefault()
                void choose(first)
              }
            }}
          />
          {query && (
            <div role="status" className="text-xs text-muted-foreground">
              {error ||
                (busy
                  ? "Opening message…"
                  : results
                    ? results.total
                      ? `${results.total.toLocaleString()} ${results.total === 1 ? "match" : "matches"} · Newest first`
                      : "No matches"
                    : "Searching…")}
            </div>
          )}
          {results?.items.length ? (
            <div className="-mx-1 min-h-0 overflow-y-auto overscroll-contain">
              {results.items.map((hit) => (
                <button
                  type="button"
                  key={hit.id}
                  disabled={busy}
                  className="flex w-full flex-col gap-1 rounded-md px-2 py-2 text-left hover:bg-accent focus-visible:bg-accent"
                  onClick={() => void choose(hit)}
                >
                  <span className="text-xs font-medium text-muted-foreground">
                    {hit.role === "user"
                      ? "You"
                      : hit.role === "tool"
                        ? "Tool"
                        : "Assistant"}{" "}
                    · #{(hit.index + 1).toLocaleString()}
                  </span>
                  <span className="text-sm wrap-anywhere">
                    <Snippet text={hit.snippet} query={query} />
                  </span>
                </button>
              ))}
              {more && (
                <Button
                  variant="ghost"
                  className="w-full"
                  disabled={busy || results.items.length <= offset}
                  onClick={() => setOffset(offset + 50)}
                >
                  Load more results
                </Button>
              )}
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  )
}
