import { Markdown } from "@earendil-works/elanor-markdown/react"
import { type SessionId, withAbortSignal } from "@earendil-works/pi-roam/v1"
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness"
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions"
import {
  type ConversationView,
  useAction,
  useHeld,
} from "@earendil-works/pi-roam/v1/web"
import { type ReactNode, useEffect, useEffectEvent, useState } from "react"
import { formatTokens } from "../context/levels.ts"
import { Button } from "../ui/button.tsx"
import { Surface, SurfaceClose, SurfaceTitle } from "../ui/dialog.tsx"
import { CheckIcon, ChevronRightIcon, CopyIcon } from "../ui/icons.ts"
import { TitleTooltip } from "../ui/tooltip.tsx"
import { cn } from "../ui/utils.ts"
import { type Counts, type Prompt, PromptParts } from "./contract.ts"
import { type Named, named, visibleTags } from "./parts.ts"

type Answer = { prompt: Prompt; counts?: Counts }

/** What an agent is told and offered; read again when either changes. */
export function usePrompt(session: SessionId, conversation: ConversationKey) {
  const hold = useHeld(PromptParts, { session }, [])
  const api = hold.kind === "ready" ? hold.held : undefined
  const feed = useHeld(AgentConversation, { session, conversation }, ["view"])
  const view =
    feed.kind === "ready"
      ? (feed.held.data.view as ConversationView | null)
      : undefined
  // Each change of the prompt or its tools is an entry of its own.
  const change = view?.entries.findLast((entry) => entry.kind === "pi.system")
  const at = view ? (change?.id ?? 0) : undefined
  const action = useAction(api)
  const [answer, setAnswer] = useState<Answer>()
  const [error, setError] = useState<string>()
  const ask = useEffectEvent(async (signal: AbortSignal) => {
    if (!api) return
    // The provider may need a moment to count, so show estimates first.
    for (const count of [false, true]) {
      const result = await action.overlap((ctx) =>
        api.plain.read({ conversation, count }, withAbortSignal(signal, ctx))
      )
      if (signal.aborted) return
      if (result.kind === "done") {
        const { prompt, counts } = result.value
        setError(undefined)
        setAnswer({ prompt, ...(counts ? { counts } : {}) })
      } else {
        if (result.kind === "failed" && !count) setError(result.error)
        return
      }
    }
  })
  useEffect(() => {
    if (!api || at === undefined) return
    const request = new AbortController()
    void ask(request.signal)
    return () => request.abort()
  }, [api, at])
  return {
    answer,
    error: hold.kind === "failed" ? hold.error : error,
    unavailable: hold.kind === "unavailable",
  }
}

type Count = { tokens: number; exact: boolean }
const show = ({ tokens, exact }: Count) =>
  `${exact ? "" : "~"}${formatTokens(tokens)}`
// Near enough for text and JSON alike, and what Pi itself assumes.
const estimate = (text: string): Count => ({
  tokens: Math.ceil(text.length / 3.5),
  exact: false,
})
const counted = (tokens: number | undefined, text: string): Count =>
  tokens === undefined ? estimate(text) : { tokens, exact: true }
const sum = (counts: readonly Count[]): Count => ({
  tokens: counts.reduce((total, each) => total + each.tokens, 0),
  exact: counts.every((each) => each.exact),
})

const colors = [
  "bg-blue-500",
  "bg-violet-500",
  "bg-amber-500",
  "bg-emerald-500",
  "bg-pink-500",
  "bg-cyan-500",
  "bg-lime-500",
]
const gray = "bg-zinc-400 dark:bg-zinc-500"
type Row = Named & { count: Count; color: string }
type Tool = Prompt["tools"][number] & { count: Count; color: string }

function measured({ prompt, counts }: Answer) {
  const exact = new Map(
    prompt.parts.map((part, i) => [part.key, counts?.parts[i]])
  )
  const rows = named(prompt.parts).map((part, i): Row => ({
    ...part,
    count: sum(part.from.map(({ key, text }) => counted(exact.get(key), text))),
    color: colors[i % colors.length]!,
  }))
  const tools = prompt.tools
    .map((tool, i) => ({
      ...tool,
      count: counted(
        counts?.tools[i],
        tool.name + tool.description + tool.input
      ),
    }))
    .toSorted((a, b) => b.count.tokens - a.count.tokens)
    .map((tool, i): Tool => ({ ...tool, color: colors[i] ?? gray }))
  const listed = sum(tools.map((tool) => tool.count))
  return {
    rows,
    tools,
    system: counts
      ? { tokens: counts.prompt, exact: true }
      : sum(rows.map((row) => row.count)),
    offered: counts ? { tokens: counts.allTools, exact: true } : listed,
    // What the provider itself tells the model about having tools.
    hidden: counts ? Math.max(0, counts.allTools - listed.tokens) : 0,
  }
}

/** The total beside the section's title. */
export function promptSummary(answer: Answer | undefined) {
  if (!answer) return
  const { system, offered } = measured(answer)
  return `${show(sum([system, offered]))} tokens`
}

type Open = { kind: "part"; key: string } | { kind: "all" } | { kind: "tools" }

export function PromptBreakdown({
  answer,
  size,
}: {
  answer: Answer
  size: number | undefined
}) {
  const [open, setOpen] = useState<Open>()
  const { prompt } = answer
  const { rows, tools, system, offered, hidden } = measured(answer)
  const total = sum([system, offered])
  const part =
    open?.kind === "part" ? rows.find((row) => row.key === open.key) : undefined
  const close = () => setOpen(undefined)
  return (
    <div className="grid min-w-0 gap-3 pt-0.5" data-smith-prompt="">
      <ShareBar
        parts={[
          ...rows.map((row) => ({ ...row, label: row.title })),
          {
            key: "tools",
            label: "Tools",
            count: offered,
            color: gray,
          },
        ]}
      />
      <Group title="System prompt" count={system}>
        {rows.map((row) => (
          <Line
            key={row.key}
            color={row.color}
            name={row.title}
            detail={row.detail}
            count={row.count}
            onClick={() => setOpen({ kind: "part", key: row.key })}
          />
        ))}
        <Line
          name="Full system prompt"
          onClick={() => setOpen({ kind: "all" })}
        />
      </Group>
      {tools.length > 0 && (
        <Group title="Tools" count={offered}>
          <Line
            color={gray}
            name={`${tools.length} ${tools.length === 1 ? "tool" : "tools"}`}
            detail={tools.map((tool) => tool.name).join(", ")}
            count={{ ...offered, tokens: offered.tokens - hidden }}
            onClick={() => setOpen({ kind: "tools" })}
          />
          {hidden > 0 && (
            <TitleTooltip title="The provider adds this once to each request that has tools">
              <Line
                color={cn(gray, "opacity-50")}
                name="Added by the provider"
                count={{ tokens: hidden, exact: true }}
              />
            </TitleTooltip>
          )}
        </Group>
      )}
      <p className="m-0 px-1.5 text-xs leading-relaxed text-muted-foreground tabular-nums">
        {[
          size &&
            `${share(total.tokens, size)} of the ${formatTokens(size)} context`,
          !prompt.sent
            ? "Not sent yet"
            : prompt.updates > 0 &&
              `${prompt.updates} ${prompt.updates === 1 ? "update" : "updates"} since the start`,
          !total.exact && "~ is an estimate",
        ]
          .filter(Boolean)
          .join(" · ")}
      </p>
      {part && (
        <TextDialog
          title={part.title}
          detail={part.path ?? part.detail}
          about={part.about}
          count={part.count}
          text={part.text}
          onClose={close}
        />
      )}
      {open?.kind === "all" && (
        <TextDialog
          title="Full system prompt"
          about="Everything the agent is told before the conversation. When a part changes, it gets only that part again."
          count={system}
          text={rows.map((row) => row.text).join("\n\n")}
          onClose={close}
        />
      )}
      {open?.kind === "tools" && (
        <Tools
          tools={tools}
          count={{ ...offered, tokens: offered.tokens - hidden }}
          onClose={close}
        />
      )}
    </div>
  )
}

function share(tokens: number, of: number) {
  const percent = (tokens / of) * 100
  return percent < 1 ? "<1%" : `${Math.round(percent)}%`
}

function ShareBar({
  parts,
}: {
  parts: readonly { key: string; label: string; count: Count; color: string }[]
}) {
  const total = parts.reduce((all, part) => all + part.count.tokens, 0)
  if (total === 0) return null
  return (
    <div aria-hidden="true" className="mx-1.5 flex gap-px">
      {parts
        .filter((part) => part.count.tokens > 0)
        .map((part) => (
          <TitleTooltip
            key={part.key}
            title={`${part.label} · ${show(part.count)} · ${share(part.count.tokens, total)}`}
          >
            <span
              className="group/part flex min-w-1 py-1"
              style={{ flex: `${part.count.tokens} 1 0%` }}
            >
              <span
                className={cn(
                  "h-1.5 w-full group-first/part:rounded-l-full group-last/part:rounded-r-full group-hover/part:brightness-125",
                  part.color
                )}
              />
            </span>
          </TitleTooltip>
        ))}
    </div>
  )
}

function Group({
  title,
  count,
  children,
}: {
  title: string
  count: Count
  children: ReactNode
}) {
  return (
    <section aria-label={title} className="min-w-0">
      <div className="flex items-baseline justify-between gap-2 px-1.5 pb-0.5 text-xs font-medium text-muted-foreground">
        <span>{title}</span>
        <span className="tabular-nums">{show(count)}</span>
      </div>
      {children}
    </section>
  )
}

function Line({
  color,
  name,
  detail,
  count,
  onClick,
  ...props
}: {
  color?: string
  name: string
  detail?: string | undefined
  count?: Count
  onClick?: () => void
}) {
  const content = (
    <>
      <span
        aria-hidden="true"
        className={cn("size-2 shrink-0 rounded-full", color)}
      />
      <span className="flex min-w-0 flex-1 items-baseline gap-1.5">
        <span className="max-w-full shrink-0 truncate">{name}</span>
        {detail && (
          <span className="min-w-0 truncate text-xs text-muted-foreground">
            {detail}
          </span>
        )}
      </span>
      {count && (
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
          {show(count)}
        </span>
      )}
      <ChevronRightIcon
        aria-hidden="true"
        className={cn(
          "size-3.5 shrink-0 text-muted-foreground",
          !onClick && "invisible"
        )}
      />
    </>
  )
  const row =
    "flex h-7 w-full min-w-0 items-center gap-2 rounded-md px-1.5 text-left text-sm font-normal pointer-coarse:h-11"
  if (!onClick)
    return (
      <div className={row} {...props}>
        {content}
      </div>
    )
  return (
    <Button
      type="button"
      variant="ghost"
      className={cn(
        row,
        "cursor-pointer justify-start border-0 bg-transparent text-foreground hover:bg-muted/50 focus-visible:ring-inset"
      )}
      onClick={onClick}
    >
      {content}
    </Button>
  )
}

function Header({
  title,
  detail,
  about,
  count,
  copy,
  onClose,
}: {
  title: string
  detail?: string | undefined
  about: string
  count: Count
  copy?: string
  onClose: () => void
}) {
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 1800)
    return () => clearTimeout(timer)
  }, [copied])
  return (
    <div className="flex shrink-0 items-start gap-1 border-0 border-b border-solid border-border/70 py-3 pr-3 pl-4">
      <div className="grid min-w-0 flex-1 gap-1">
        <SurfaceTitle>{title}</SurfaceTitle>
        <p className="m-0 text-xs leading-relaxed text-muted-foreground">
          {about}
        </p>
        <p className="m-0 text-xs [overflow-wrap:anywhere] text-muted-foreground tabular-nums select-text">
          {[`${show(count)} tokens`, detail].filter(Boolean).join(" · ")}
        </p>
      </div>
      {copy !== undefined && (
        <TitleTooltip title={copied ? "Copied" : "Copy"}>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={copied ? "Copied" : "Copy"}
            className="shrink-0 pointer-coarse:size-10"
            onClick={() =>
              void navigator.clipboard
                ?.writeText(copy)
                .then(() => setCopied(true))
            }
          >
            {copied ? <CheckIcon /> : <CopyIcon />}
          </Button>
        </TitleTooltip>
      )}
      <SurfaceClose onClick={onClose} />
    </div>
  )
}

const wide = "max-w-[min(46rem,calc(100vw-2rem))]"

function TextDialog({
  text,
  onClose,
  ...header
}: {
  title: string
  detail?: string | undefined
  about: string
  count: Count
  text: string
  onClose: () => void
}) {
  return (
    <Surface
      onClose={onClose}
      phone="full"
      className={wide}
      data={{ "data-smith-prompt-text": "" }}
    >
      <Header {...header} copy={text} onClose={onClose} />
      <div
        data-transcript-markdown=""
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3 text-sm [overflow-wrap:anywhere] select-text"
      >
        <Markdown text={visibleTags(text)} breaks />
      </div>
    </Surface>
  )
}

function Tools({
  tools,
  count,
  onClose,
}: {
  tools: readonly Tool[]
  count: Count
  onClose: () => void
}) {
  return (
    <Surface
      onClose={onClose}
      phone="full"
      className={wide}
      data={{ "data-smith-prompt-tools": "" }}
    >
      <Header
        title={`Tools (${tools.length})`}
        about="Each request sends the name, description and input of every tool."
        count={count}
        onClose={onClose}
      />
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2.5 py-3">
        <ShareBar
          parts={tools.map((tool) => ({
            ...tool,
            key: tool.name,
            label: tool.name,
          }))}
        />
        {tools.map((tool) => (
          <details key={tool.name} className="group/tool min-w-0">
            <summary className="flex h-7 min-w-0 cursor-pointer list-none items-center gap-2 rounded-md px-1.5 outline-none hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset pointer-coarse:h-11 [&::-webkit-details-marker]:hidden">
              <span
                aria-hidden="true"
                className={cn("size-2 shrink-0 rounded-full", tool.color)}
              />
              <span className="min-w-0 flex-1 truncate font-mono text-xs">
                {tool.name}
              </span>
              <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                {show(tool.count)}
              </span>
              <ChevronRightIcon
                aria-hidden="true"
                className="size-3.5 shrink-0 text-muted-foreground transition-transform group-open/tool:rotate-90 motion-reduce:transition-none"
              />
            </summary>
            <div className="mb-2 ml-4 grid min-w-0 gap-2 px-1.5 py-1 text-sm leading-relaxed [overflow-wrap:anywhere] select-text">
              <p className="m-0 whitespace-pre-wrap">{tool.description}</p>
              <pre className="m-0 min-w-0 rounded-md bg-muted/50 p-2 font-mono text-xs leading-relaxed whitespace-pre-wrap">
                {JSON.stringify(JSON.parse(tool.input), null, 2)}
              </pre>
            </div>
          </details>
        ))}
      </div>
    </Surface>
  )
}
