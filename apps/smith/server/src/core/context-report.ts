import { estimateTextTokens } from "@earendil-works/pi-ai/utils/estimate"
import type { Message } from "@earendil-works/pi-ai"
import type { EntryRecord } from "@earendil-works/pi-durable"

import { imageSize } from "../services/image-size.ts"
import { contextTokens, type UsageLike } from "./items.ts"
import type { PromptTokens } from "./prompt-tokens.ts"
import { titleOf, type SystemPromptSection } from "./system-prompt.ts"

export type ContextPartId =
  | "summary"
  | "instructions"
  | "tools"
  | "user"
  | "reports"
  | "replies"
  | "results"
  | "images"

export type ContextDetail = {
  label: string
  tokens: number
  count?: number
  entryId?: string
  section?: string
}

export type ContextPart = {
  id: ContextPartId
  tokens: number
  details: ContextDetail[]
}

const PART_ORDER: ContextPartId[] = [
  "instructions",
  "tools",
  "summary",
  "user",
  "reports",
  "replies",
  "results",
  "images",
]
const MAX_DETAILS = 11
const MIN_DETAIL_SHARE = 0.01
const DEFAULT_IMAGE_TOKENS = 1500
const MAX_IMAGE_TOKENS = 4800
type Block = {
  type: string
  text?: string
  thinking?: string
  thinkingSignature?: string
  name?: string
  arguments?: unknown
  data?: string
}

type AnyMessage = {
  role: string
  content?: string | Block[]
  toolName?: string
  sections?: Record<string, string | null>
  toolsAdded?: unknown[]
}

function blocksOf(message: AnyMessage): Block[] {
  if (typeof message.content === "string")
    return [{ type: "text", text: message.content }]
  return message.content ?? []
}

function imageTokens(block: Block) {
  const size = block.data ? imageSize(block.data) : undefined
  return size
    ? Math.min(MAX_IMAGE_TOKENS, Math.ceil((size.width * size.height) / 750))
    : DEFAULT_IMAGE_TOKENS
}

class Tally {
  readonly #details = new Map<string, ContextDetail>()

  add(label: string, tokens: number, entryId?: string) {
    if (tokens <= 0) return
    const detail = this.#details.get(label)
    if (!detail) {
      this.#details.set(label, {
        label,
        tokens,
        count: 1,
        ...(entryId ? { entryId } : {}),
      })
      return
    }
    detail.tokens += tokens
    detail.count = (detail.count ?? 0) + 1
    if (detail.entryId !== entryId) delete detail.entryId
  }

  get tokens() {
    let tokens = 0
    for (const detail of this.#details.values()) tokens += detail.tokens
    return tokens
  }

  details() {
    return [...this.#details.values()].sort(
      (left, right) => right.tokens - left.tokens
    )
  }
}

function firstLine(text: string) {
  const line = text.trim().split("\n", 1)[0]?.replace(/\s+/g, " ") ?? ""
  return line.length > 80 ? `${line.slice(0, 80).trimEnd()}…` : line
}

export function contextParts({
  contributions,
  entries,
  isReport,
  prompt,
  promptDetails,
  total,
}: {
  entries: readonly Pick<EntryRecord, "id" | "kind">[]
  contributions: readonly (readonly Message[])[]
  prompt: PromptTokens
  promptDetails: readonly ContextDetail[]
  total: number | null
  isReport: (text: string) => boolean
}): { parts: ContextPart[]; tokens: number } {
  const tallies = new Map<ContextPartId, Tally>()
  const tally = (id: ContextPartId) => {
    const found = tallies.get(id) ?? new Tally()
    tallies.set(id, found)
    return found
  }
  const marker = Number(entries[0]?.id ?? 0)
  const systems = entries.filter(({ kind }) => kind === "pi.system")
  const promptId = Number(
    (systems.find(({ id }) => Number(id) > marker) ?? systems[0])?.id ?? 0
  )
  entries.forEach((entry, index) => {
    const entryId = String(entry.id)
    for (const message of (contributions[index] ??
      []) as unknown as AnyMessage[]) {
      if (message.role === "system") {
        if (Number(entry.id) > promptId)
          for (const [key, text] of Object.entries(message.sections ?? {}))
            tally("instructions").add(
              `${key === "project_context" ? "AGENTS.md files" : titleOf(key)}, sent again`,
              estimateTextTokens(text ?? "")
            )
        continue
      }
      for (const block of blocksOf(message)) {
        if (block.type === "image") {
          tally("images").add(
            message.role === "user" ? "Yours" : (message.toolName ?? "Tool"),
            imageTokens(block)
          )
          continue
        }
        const text = block.text ?? ""
        if (message.role === "assistant") {
          if (block.type === "thinking")
            tally("replies").add(
              "Thinking",
              estimateTextTokens(
                block.thinking || (block.thinkingSignature ?? "")
              )
            )
          else if (block.type === "toolCall")
            tally("replies").add(
              "Tool calls",
              estimateTextTokens(
                `${block.name ?? ""}${JSON.stringify(block.arguments ?? {})}`
              )
            )
          else tally("replies").add("Text", estimateTextTokens(text))
        } else if (message.role === "toolResult") {
          tally("results").add(
            message.toolName ?? "Tool",
            estimateTextTokens(text)
          )
        } else if (entry.kind === "pi.compaction") {
          tally("summary").add(
            "The last compaction",
            estimateTextTokens(text),
            entryId
          )
        } else {
          tally(isReport(text) ? "reports" : "user").add(
            firstLine(text) || "Message",
            estimateTextTokens(text),
            entryId
          )
        }
      }
    }
  })

  const fixed = prompt.prompt.tokens + prompt.tools.total.tokens
  let messages = 0
  for (const { tokens } of tallies.values()) messages += tokens
  const scale =
    total === null || messages === 0 ? 1 : Math.max(0, total - fixed) / messages

  const parts = PART_ORDER.flatMap((id): ContextPart[] => {
    const scaled = (tallies.get(id)?.details() ?? []).map((detail) => ({
      ...detail,
      tokens: Math.round(detail.tokens * scale),
    }))
    const details = [
      ...(id === "instructions" ? promptDetails : []),
      ...(id === "tools" ? toolDetails(prompt.tools) : []),
      ...scaled,
    ].sort((left, right) => right.tokens - left.tokens)
    const tokens =
      (id === "instructions" ? prompt.prompt.tokens : 0) +
      (id === "tools" ? prompt.tools.total.tokens : 0) +
      scaled.reduce((sum, detail) => sum + detail.tokens, 0)
    if (tokens <= 0) return []
    const whole = id === "instructions" || id === "tools"
    return [{ id, tokens, details: whole ? details : shorten(details, tokens) }]
  })
  return {
    parts,
    tokens: parts.reduce((sum, part) => sum + part.tokens, 0),
  }
}

function shorten(details: ContextDetail[], total: number) {
  const large = details
    .filter(({ tokens }) => tokens >= total * MIN_DETAIL_SHARE)
    .slice(0, MAX_DETAILS)
  const rest = details.slice(large.length)
  if (rest.length < 2) return details
  return [
    ...large,
    {
      label: `${rest.length} more`,
      tokens: rest.reduce((sum, detail) => sum + detail.tokens, 0),
    },
  ]
}

function toolDetails({ items, overhead }: PromptTokens["tools"]) {
  return [
    ...items,
    { name: "Added by Anthropic", tokens: overhead?.tokens ?? 0 },
  ]
    .filter(({ tokens }) => tokens > 0)
    .map(({ name, tokens }): ContextDetail => ({ label: name, tokens }))
}

export function promptDetails(
  sections: readonly SystemPromptSection[],
  prompt: PromptTokens
): ContextDetail[] {
  return sections.flatMap((section): ContextDetail[] => {
    const tokens = prompt.parts[section.id]?.tokens ?? 0
    if (tokens <= 0) return []
    const files = [
      ...section.text.matchAll(
        /<project_instructions path="([^"]+)">([\s\S]*?)<\/project_instructions>/g
      ),
    ]
    if (files.length === 0)
      return [{ label: section.title, tokens, section: section.id }]
    const length = files.reduce((sum, file) => sum + file[2]!.length, 0) || 1
    return files.map((file) => ({
      label: file[1]!,
      tokens: Math.round((tokens * file[2]!.length) / length),
    }))
  })
}

export type ContextPoint = [entryId: string, at: number, tokens: number]

export type ContextCompaction = {
  entryId: string
  at: number
  before: number | null
  after: number | null
}

export type ContextHistory = {
  points: ContextPoint[]
  compactions: ContextCompaction[]
  replies: number
}

const RECENT_REPLIES = 500
const MAX_POINTS = 1200

export function contextHistory(
  entries: readonly EntryRecord[],
  span: "recent" | "all"
): ContextHistory {
  const climbs: ContextPoint[][] = [[]]
  const compactions: ContextCompaction[] = []
  let last: number | null = null
  let open: ContextCompaction | undefined
  for (const entry of entries) {
    const message = entry.model?.[0] as
      | { timestamp?: number; usage?: UsageLike }
      | undefined
    if (entry.kind === "pi.compaction" || entry.kind === "pi.reset") {
      if (climbs.at(-1)!.length > 0) climbs.push([])
      open = undefined
      if (entry.kind === "pi.compaction") {
        open = {
          entryId: String(entry.id),
          at: message?.timestamp ?? 0,
          before: last,
          after: null,
        }
        compactions.push(open)
      }
      last = null
      continue
    }
    if (entry.kind !== "pi.assistant") continue
    const tokens = contextTokens(message?.usage)
    if (!tokens) continue
    climbs.at(-1)!.push([String(entry.id), message?.timestamp ?? 0, tokens])
    if (open) open.after = tokens
    open = undefined
    last = tokens
  }
  const replies = climbs.reduce((sum, climb) => sum + climb.length, 0)
  let shown = climbs.filter((climb) => climb.length > 0)
  if (span === "recent") {
    let count = 0
    const start = shown.findLastIndex(
      (climb) => (count += climb.length) >= RECENT_REPLIES
    )
    shown = shown.slice(Math.max(0, start))
  }
  const step = Math.ceil(
    shown.reduce((sum, climb) => sum + climb.length, 0) / MAX_POINTS
  )
  return {
    points: shown.flatMap((climb) =>
      step <= 1
        ? climb
        : climb.filter(
            (_, index) => index % step === 0 || index === climb.length - 1
          )
    ),
    compactions,
    replies,
  }
}
