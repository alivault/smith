import {
  AssistantEntry,
  bool,
  checkValue,
  type Ctx,
  int,
  obj,
  opt,
  type PiRoamPrincipal,
  type Reference,
  type Static,
  ToolResultEntry,
  UserEntry,
  withTicks,
} from "@earendil-works/pi-roam/v1"
import {
  INPUT_ENTRY,
  inputAuthor,
  saidParts,
} from "@earendil-works/pi-roam/v1/harness"
import type {
  ConversationView,
  EntryId,
  EntryRecord,
} from "@earendil-works/pi-roam/v1/server"
import type {
  AgentConversation,
  EntriesQuery,
} from "@earendil-works/pi-roam/v1/sessions"

export const transcriptOptions = {
  last: opt(int({ min: 1, max: 50 })),
  entry: opt(int({ min: 1, max: Number.MAX_SAFE_INTEGER })),
  includeTools: opt(bool()),
}
const Options = obj(transcriptOptions)
export type TranscriptOptions = Static<typeof Options>
type Message = {
  entry: number
  role: "user" | "assistant" | "tool"
  text: string
}
type Transcript = { messages: Message[]; truncated: boolean }
const unavailable = () =>
  new Error("Transcript unavailable. Check session, entry and read access.")

// Never expose tool arguments, raw results, plugin payloads, sender headers,
// provider metadata or arbitrary tool names. Tool results can be whole files.
const knownTools = new Set([
  "read",
  "write",
  "edit",
  "bash",
  "codemode",
  "ask_user",
  "subagent",
  "search",
  "grep",
  "find",
  "ls",
])
const maxMessage = 4096
const maxTotal = 24000
const pageSize = 32
const maxPagesPerDirection = 12

// Additional best-effort defence for credentials pasted into *visible* text.
// Withhold the whole message (including multiline values), not a regex capture.
const sensitive = [
  /-----BEGIN [^\r\n-]{0,80}PRIVATE KEY-----|data:image\/|<\/?(?:think|thinking|reasoning|analysis)(?:\s|>)/i,
  /(?:password|passwd|passphrase|secret|api[_ -]?key|private[_ -]?key|token|authorization|cookie|credentials?)['"\s]*(?:[:=]|\bis\b)/i,
  /--(?:password|passphrase|secret|api[-_]key|token|access-token|client-secret)\s+\S|\bbearer\s+\S|\b[a-z][a-z0-9+.-]{0,20}:\/\/[^\s/@]{1,1024}@/i,
  /\b(?:sk-|gh[pousr]_|github_pat_|glpat-|xox[baprs]-|AKIA|ASIA|AIza|eyJ)[a-z0-9._-]{8,}|[a-z0-9+/_-]{80}/i,
]

function visible(entry: EntryRecord, tools: boolean): Message | undefined {
  const message = entry.model?.[0]
  if (!message || ("redacted" in message && message.redacted)) return
  const id = entry.id
  if (message.role === "toolResult" && ToolResultEntry.is(entry) && tools) {
    const name = knownTools.has(message.toolName) ? message.toolName : "Tool"
    return {
      entry: id,
      role: "tool",
      text: `${name}: ${message.isError ? "failed" : "completed"} (output omitted)`,
    }
  }
  let text: string
  if (message.role === "user" && entry.kind === INPUT_ENTRY) {
    if (
      !entry.data ||
      inputAuthor(entry)?.kind !== "person" ||
      !Array.isArray(message.content)
    )
      return
    // This is exactly the block the person sent. No earlier chat digest, sender
    // identity, expanded file mentions, attachments or hidden instructions.
    const parts = saidParts(message.content, entry)
    if (
      parts.length !== 1 ||
      parts[0]?.type !== "text" ||
      ("redacted" in parts[0] && parts[0].redacted)
    )
      return
    text = parts[0].text
  } else if (
    (message.role === "user" && UserEntry.is(entry)) ||
    (message.role === "assistant" && AssistantEntry.is(entry))
  ) {
    if (
      message.role === "assistant" &&
      (message.stopReason === "error" || message.stopReason === "aborted")
    )
      return
    text =
      typeof message.content === "string"
        ? message.content
        : message.content
            .flatMap((part) =>
              part.type === "text" && !("redacted" in part && part.redacted)
                ? [part.text]
                : []
            )
            .join("")
  } else return
  if (typeof text !== "string") return
  // Scan beyond the output limit so a secret at the cutoff is recognized.
  // Keep at least one extra character to mark a clipped message below.
  text = text.slice(0, maxMessage + 2048)
  // No terminal control sequences, clipboard escapes or bidi overrides.
  text = text.replace(
    /[\x00-\x08\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/gu,
    ""
  )
  if (!text.trim()) return
  if (sensitive.some((pattern) => pattern.test(text)))
    text = "[sensitive message omitted]"
  return { entry: id, role: message.role, text }
}

// Budget across the selected rows, not just the newest one. Even a long
// message around a search hit leaves space for every neighbour and the hit.
function bounded(messages: Message[], truncated: boolean): Transcript {
  let budget = maxTotal
  for (const [i, row] of messages.entries()) {
    const cap = Math.min(maxMessage, Math.floor(budget / (messages.length - i)))
    if (row.text.length > cap) {
      row.text =
        row.text.slice(0, cap - 1).replace(/[\uD800-\uDBFF]$/u, "") + "…"
      truncated = true
    }
    budget -= row.text.length
  }
  return { messages, truncated }
}

/** Borrow the reference opened as the person in act(). Don't open a privileged
 * SessionControl or another conversation to find a missing search result. */
export async function readTranscript(
  ctx: Ctx<PiRoamPrincipal>,
  ref: Reference<typeof AgentConversation>,
  options: TranscriptOptions = {}
): Promise<Transcript> {
  const { last = 6, entry, includeTools = false } = options
  if (
    checkValue(Options, {
      last,
      ...(entry !== undefined ? { entry } : {}),
      includeTools,
    }) !== undefined
  )
    throw unavailable()
  function allowed() {
    const read = withTicks(ref, "read")
    // An ended Chord reference retains its last synchronous values and grants.
    if (
      ctx.principal?.kind !== "person" ||
      ctx.abortSignal?.aborted ||
      ref.state.value.kind !== "live" ||
      !read ||
      !read.view.value
    )
      throw unavailable()
    return read
  }
  try {
    const view = allowed().view.value as ConversationView
    // Freeze the upper bound across pages, even while the agent is working.
    const end = view.entries.at(-1)?.id ?? 0
    if (entry !== undefined && entry > end) throw unavailable()
    let truncated = false
    async function scan(
      order: "descending" | "ascending",
      start: number,
      count: number
    ) {
      const result: Message[] = []
      let cursor = start
      for (
        let page = 0;
        cursor >= 1 && cursor <= end && result.length < count;
        page++
      ) {
        if (page === maxPagesPerDirection) {
          truncated = true
          break
        }
        const query: EntriesQuery = {
          order,
          limit: pageSize,
          maxEntry: (order === "descending" ? cursor : end) as EntryId,
          ...(order === "ascending" ? { minEntry: cursor as EntryId } : {}),
        }
        const answer = await allowed().entries(query, ctx)
        allowed()
        // EntriesPage is always in chronological order, including descending reads.
        const items = answer.items as EntryRecord[]
        if (!items.length) break
        for (const row of order === "ascending"
          ? items
          : [...items].reverse()) {
          if (
            !Number.isSafeInteger(row.id) ||
            row.id < 1 ||
            row.id > end ||
            (order === "ascending" ? row.id < cursor : row.id > cursor)
          )
            throw unavailable()
          cursor = row.id + (order === "ascending" ? 1 : -1)
          const message = visible(row, includeTools)
          if (message) {
            result.push(message)
            if (result.length === count) break
          }
        }
        if (!answer.more) break
      }
      return result
    }
    const before = await scan("descending", entry ?? end, last)
    allowed()
    if (entry === undefined) return bounded(before.reverse(), truncated)
    if (before[0]?.entry !== entry) throw unavailable()
    const after = await scan("ascending", entry + 1, last - 1)
    // Prefer the middle; at either edge, fill from the other side.
    const left = Math.min(
      before.length,
      Math.max(Math.floor(last / 2) + 1, last - after.length)
    )
    allowed()
    return bounded(
      [...before.slice(0, left).reverse(), ...after.slice(0, last - left)],
      truncated
    )
  } catch {
    // No upstream error detail crosses the CLI / MCP boundary.
    throw unavailable()
  }
}
