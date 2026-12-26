import {
  AssistantEntry,
  ToolResultEntry,
  UserEntry,
} from "@earendil-works/pi-roam/v1"
import { INPUT_ENTRY, saidParts } from "@earendil-works/pi-roam/v1/harness"
import type { EntryId, EntryRecord } from "@earendil-works/pi-roam/v1/server"
import type {
  EntriesPage,
  EntriesQuery,
} from "@earendil-works/pi-roam/v1/sessions"
import type { Found, Hit } from "./contract.ts"
import { matcher } from "./scan-text.ts"

const pageSize = 100
const most = { hits: 50, pages: 10, looking: 30 }

/** What a reader sees of an entry as text. No thinking and no tool arguments. */
export function said(
  entry: EntryRecord
): { role: Hit["role"]; text: string } | undefined {
  const message = entry.model?.[0]
  if (!message || !("content" in message)) return
  const { content } = message
  const parts = (typeof content === "string"
    ? [{ type: "text", text: content }]
    : content) as unknown as { type: string; text?: unknown }[]
  if (!Array.isArray(parts)) return
  const text = (own: readonly (typeof parts)[number][], between: string) =>
    own
      .flatMap((part) =>
        part.type === "text" && typeof part.text === "string" ? [part.text] : []
      )
      .join(between)
  if (message.role === "user") {
    // Without what the agent gets around a message: its sender and mentions.
    if (entry.kind === INPUT_ENTRY)
      return { role: "user", text: text(saidParts(parts, entry), "") }
    return UserEntry.is(entry)
      ? { role: "user", text: text(parts, "") }
      : undefined
  }
  if (message.role === "assistant" && AssistantEntry.is(entry))
    return { role: "assistant", text: text(parts, "\n") }
  if (message.role === "toolResult" && ToolResultEntry.is(entry))
    return { role: "tool", text: text(parts, "\n") }
}

/** The line around a match, on one line. */
export function snippetOf(text: string, match: RegExp): string | undefined {
  const found = match.exec(text)
  if (!found) return
  const { index } = found
  const end = index + found[0].length
  const from = Math.max(0, index - 60)
  const to = Math.min(text.length, end + 120)
  const line = (part: string) =>
    part.replace(/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/g, "").replace(/\s+/g, " ")
  return `${from > 0 ? "…" : ""}${line(text.slice(from, index)).trimStart()}${line(found[0])}${line(text.slice(end, to)).trimEnd()}${to < text.length ? "…" : ""}`
}

/** One part of the search, from `before` (none: the end) back to the start. */
export async function scan(
  entries: (query: EntriesQuery) => Promise<EntriesPage>,
  query: string,
  before?: number
): Promise<Found> {
  const match = matcher(query)
  const hits: Hit[] = []
  // Tool output that waits for the message it came after.
  let open: Hit[] = []
  let at = before
  for (let page = 0; page < most.looking; page++) {
    const answer = await entries({
      order: "descending",
      limit: pageSize,
      ...(at === undefined ? {} : { maxEntry: at as EntryId }),
    })
    const items = answer.items as EntryRecord[]
    for (const entry of [...items].reverse()) {
      const own = said(entry)
      const next = entry.id > 1 ? entry.id - 1 : null
      if (own?.text.trim()) {
        if (own.role !== "tool" && open.length) {
          for (const hit of open) hit.target = entry.id
          open = []
        }
        const snippet = snippetOf(own.text, match)
        if (snippet !== undefined && hits.length < most.hits) {
          const hit = {
            entry: entry.id,
            target: entry.id,
            role: own.role,
            snippet,
          }
          hits.push(hit)
          if (own.role === "tool") open.push(hit)
        }
      }
      if (hits.length === most.hits && !open.length) return { hits, next }
    }
    const first = items[0]
    if (!first || !answer.more || first.id <= 1)
      return { hits: hits.filter((hit) => !open.includes(hit)), next: null }
    at = first.id - 1
    if (page + 1 >= most.pages && !open.length) return { hits, next: at }
  }
  return { hits: hits.filter((hit) => !open.includes(hit)), next: at ?? null }
}
