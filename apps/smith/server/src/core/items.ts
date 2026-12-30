/**
 * Turns a durable transcript into the web client's conversation items.
 *
 * One item per user input, per assistant message, and per compaction summary.
 * Tool results attach to the tool block of the assistant message that called
 * them. While a run works, `pi.live` adds the in-flight answer as a streaming
 * item and the running output of the current tool round.
 */
import type { EntryRecord, LiveState } from "@earendil-works/pi-durable"

import { isNarrationPart, visiblePartText } from "./narration.ts"
import type { EntryTimes, Span } from "./part-times.ts"
import { imageSize } from "../services/image-size.ts"

export type PromptImage = {
  type: "image"
  mimeType: string
  data: string
}

/**
 * An image of a saved message. `url` is a server path that answers with the
 * image bytes (see `imagePath`), so the items carry no base64 data.
 */
export type ConversationImage = {
  mimeType: string
  url: string
  /** Its size in pixels, so its space is there before it loads. */
  width?: number
  height?: number
}

/**
 * The server path of image `index` of history entry `entryId`. Index
 * `details` is the image of an image tool's details (see `detailsImage`).
 */
export function imagePath(
  agentId: string,
  entryId: string,
  index: number | "details"
) {
  return `/api/agent-image/${encodeURIComponent(agentId)}/${encodeURIComponent(entryId)}/${index}`
}

export type TextBlock = {
  type: "text"
  blockKey: string
  text: string
  isError?: boolean
  /**
   * The text came as a narration thinking block (see `narration.ts`): text
   * the model wrote between tool calls, summarized by the API. The model
   * context keeps the thinking block.
   */
  narration?: true
}

export type ThinkingBlock = {
  type: "thinking"
  blockKey: string
  text: string
  summaryLabel?: string
  /** Wall-clock milliseconds when the thinking started to stream. */
  startedAt?: number
  /** When it ended. Absent while it streams. */
  endedAt?: number
}

export type ToolBlock = {
  type: "tool"
  blockKey: string
  callId?: string
  name?: string
  args?: unknown
  output: string
  details?: unknown
  /** Images in the tool result, for example from reading an image file. */
  images?: ConversationImage[]
  isError: boolean
  running: boolean
  /**
   * Wall-clock milliseconds when the model started to write the call (its
   * part of the message started to stream). The whole call, arguments and
   * run, goes from here to `endedAt`.
   */
  callStartedAt?: number
  /**
   * Wall-clock milliseconds when the call started to run. A finished call with an
   * execution time started that long before its result; otherwise it started
   * when the assistant message that made it ended.
   */
  startedAt?: number
  /** Wall-clock milliseconds when the result arrived. Absent while it runs. */
  endedAt?: number
}

export type CompactionBlock = {
  type: "compaction"
  blockKey: string
  summary: string
  tokensBefore: number
  estimatedTokensAfter?: number
  /** Wall-clock milliseconds when the compaction started. */
  startedAt?: number
  /** When its summary was written. */
  endedAt?: number
}

export type AssistantBlock =
  | TextBlock
  | ThinkingBlock
  | ToolBlock
  | CompactionBlock

export type ModelOption = {
  id: string
  provider?: string
  name?: string
  reasoning?: boolean
}

export type UserItem = {
  kind: "user"
  itemKey: string
  forkEntryId?: string
  text: string
  images: ConversationImage[]
  /** Wall-clock milliseconds when the agent got the message. */
  receivedAt?: number
  /**
   * For a report of an agent, or a notice of a job, watch or timer: when the
   * agent gave that work, so `receivedAt` is its end.
   */
  workStartedAt?: number
}

export type AssistantItem = {
  kind: "assistant"
  itemKey: string
  renderKey?: string
  branchEntryId?: string
  blocks: AssistantBlock[]
  streaming: boolean
  done: boolean
  model?: ModelOption
  /** Wall-clock milliseconds when the response request started. */
  startedAt?: number
  /**
   * Wall-clock milliseconds when the response ended, or when the last result
   * of its tool calls arrived, if that is later.
   */
  endedAt?: number
}

export type ConversationItem = UserItem | AssistantItem

type ContentPart = {
  type?: string
  text?: string
  thinking?: string
  summaryLabel?: string
  id?: string
  name?: string
  arguments?: unknown
  mimeType?: string
  data?: string
}

type MessageLike = {
  role?: string
  content?: unknown
  stopReason?: string
  errorMessage?: string
  provider?: string
  model?: string
  toolCallId?: string
  details?: unknown
  isError?: boolean
  usage?: UsageLike
  timestamp?: number
  durationMs?: number
}

export type UsageLike = {
  input?: number
  output?: number
  cacheRead?: number
  cacheWrite?: number
  totalTokens?: number
}

const SUMMARY_PREFIX =
  "The conversation history before this point was compacted into the following summary:\n\n<summary>\n"
const SUMMARY_SUFFIX = "\n</summary>"

function parts(content: unknown): ContentPart[] {
  return Array.isArray(content) ? (content as ContentPart[]) : []
}

/** The text of a message, with narration thinking blocks as text. */
export function messageText(message: MessageLike | undefined): string {
  const content = message?.content
  if (typeof content === "string") return content
  return parts(content)
    .flatMap((part) => {
      const text = visiblePartText(part)
      return text === undefined ? [] : [text]
    })
    .join("\n")
}

export function messageImages(message: MessageLike | undefined): PromptImage[] {
  return parts(message?.content).flatMap((part) => {
    if (part?.type !== "image" || !part.data || !part.mimeType) return []
    return [
      {
        type: "image" as const,
        mimeType: part.mimeType,
        data: part.data,
      },
    ]
  })
}

type ImageDetails = { kind: "image"; data: string; title?: string }

/**
 * The image in the details of an image tool result (`show`, browser and
 * preview screenshots): `{ kind: "image", data: "data:image/...;base64,..." }`.
 */
export function detailsImage(
  details: unknown
): { mimeType: string; data: string } | undefined {
  const value = details as Partial<ImageDetails> | null | undefined
  if (value?.kind !== "image" || typeof value.data !== "string")
    return undefined
  const match = /^data:(image\/[^;,]+);base64,/i.exec(value.data)
  if (!match) return undefined
  return { mimeType: match[1]!, data: value.data.slice(match[0].length) }
}

/** Tokens a response's request occupied in the context window. */
export function contextTokens(
  usage: UsageLike | undefined
): number | undefined {
  if (!usage) return undefined
  const total =
    usage.totalTokens ||
    (usage.input ?? 0) +
      (usage.output ?? 0) +
      (usage.cacheRead ?? 0) +
      (usage.cacheWrite ?? 0)
  return total > 0 ? total : undefined
}

function assistantModel(message: MessageLike): ModelOption | undefined {
  const id = typeof message.model === "string" ? message.model.trim() : ""
  if (!id) return undefined
  return {
    id,
    ...(typeof message.provider === "string" && message.provider
      ? { provider: message.provider }
      : {}),
  }
}

function validTime(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : undefined
}

function assistantTimes(message: MessageLike): {
  startedAt?: number
  endedAt?: number
} {
  const startedAt = validTime(message.timestamp)
  if (startedAt === undefined) return {}
  const duration = validTime(message.durationMs)
  return {
    startedAt,
    ...(duration !== undefined ? { endedAt: startedAt + duration } : {}),
  }
}

/**
 * When the tool calls of a finished assistant message start: when the message
 * ends, or when it started if its duration is unknown.
 */
function toolCallsStart(message: MessageLike): number | undefined {
  const { startedAt, endedAt } = assistantTimes(message)
  return endedAt ?? startedAt
}

function stopMessage(message: MessageLike): string {
  const error =
    typeof message.errorMessage === "string" ? message.errorMessage.trim() : ""
  if (message.stopReason === "aborted") {
    return error && error !== "Request was aborted"
      ? error
      : "Operation aborted"
  }
  if (message.stopReason === "error")
    return `Error: ${error || "Unknown error"}`
  return ""
}

/** The span of a part as block fields, without an absent end. */
function spanFields(span: Span | undefined) {
  if (!span) return {}
  return span.endedAt === undefined
    ? { startedAt: span.startedAt }
    : { startedAt: span.startedAt, endedAt: span.endedAt }
}

/**
 * The blocks of an assistant message. `partTimes` gives when each content
 * part streamed, by content index (see `part-times.ts`).
 */
export function assistantBlocks(
  message: MessageLike,
  keyPrefix: string,
  partTimes?: Record<number, Span>
): AssistantBlock[] {
  const blocks: AssistantBlock[] = []
  parts(message.content).forEach((part, index) => {
    const partKey = `${keyPrefix}:part:${index}`
    const span = partTimes?.[index]
    if (part?.type === "text") {
      blocks.push({
        type: "text",
        blockKey: `${partKey}:text`,
        text: part.text ?? "",
      })
    } else if (part?.type === "thinking") {
      const text = part.thinking ?? ""
      if (!text.trim()) return
      // Narration is text: it keeps the key of its thinking block, so a
      // streaming block that turns out to be narration (its signature comes
      // at its end) is replaced in place.
      if (isNarrationPart(part)) {
        blocks.push({
          type: "text",
          blockKey: `${partKey}:thinking`,
          text,
          narration: true,
        })
        return
      }
      blocks.push({
        type: "thinking",
        blockKey: `${partKey}:thinking`,
        text,
        ...(typeof part.summaryLabel === "string"
          ? { summaryLabel: part.summaryLabel }
          : {}),
        ...spanFields(span),
      })
    } else if (part?.type === "toolCall") {
      const callId =
        typeof part.id === "string" && part.id ? part.id : undefined
      blocks.push({
        type: "tool",
        blockKey: callId ? `${keyPrefix}:tool:${callId}` : `${partKey}:tool`,
        ...(callId ? { callId } : {}),
        ...(typeof part.name === "string" ? { name: part.name } : {}),
        args: part.arguments,
        output: "",
        isError: false,
        running: true,
        ...(span ? { callStartedAt: span.startedAt } : {}),
      })
    }
  })
  const stop = stopMessage(message)
  if (stop) {
    const pendingTools = blocks.filter(
      (block): block is ToolBlock =>
        block.type === "tool" && !block.output.trim()
    )
    if (pendingTools.length > 0) {
      for (const block of pendingTools) {
        block.output = stop
        block.isError = true
        block.running = false
      }
    } else {
      blocks.push({
        type: "text",
        blockKey: `${keyPrefix}:stop`,
        text: stop,
        ...(message.stopReason === "error" || message.stopReason === "aborted"
          ? { isError: true }
          : {}),
      })
    }
  }
  return blocks
}

function compactionSummary(entry: EntryRecord): string {
  const text = messageText(entry.model?.[0] as MessageLike | undefined)
  if (text.startsWith(SUMMARY_PREFIX)) {
    const body = text.slice(SUMMARY_PREFIX.length)
    return body.endsWith(SUMMARY_SUFFIX)
      ? body.slice(0, -SUMMARY_SUFFIX.length)
      : body
  }
  return text
}

/** Whether an entry starts an item; history pages are counted in items. */
export function entryStartsItem(entry: EntryRecord) {
  return (
    isUserEntry(entry) ||
    entry.kind === "pi.assistant" ||
    entry.kind === "pi.compaction"
  )
}

/**
 * An input placed as a user message: `pi.user`, or an application kind whose
 * model is one user message.
 */
function isUserEntry(entry: EntryRecord) {
  if (entry.kind === "pi.user") return true
  if (entry.kind.startsWith("pi.")) return false
  const message = entry.model?.[0] as MessageLike | undefined
  return entry.model?.length === 1 && message?.role === "user"
}

/** The start of a notice about work that the agent gave away, and its ID. */
const WORK_NOTICES = [
  /^\[(?:Subagent|Agent) (\S+): (?:done|done, stopped|question)\]/,
  /^\[Job [^\]]+\][\s\S]*?\(job (\w+)[:)]/,
  /^\[Watch[^\]]*\][\s\S]*\n\(watch (\w+):/,
  /^\[Timer[^\]]*\][\s\S]*\n\(timer (\w+)/,
]

/** The ID of the work that a user message reports on. */
function reportedWork(text: string) {
  if (!text.startsWith("[")) return undefined
  for (const pattern of WORK_NOTICES) {
    const id = pattern.exec(text)?.[1]
    // After a question or a job that waits for input, the work goes on.
    if (id)
      return {
        id,
        ended:
          !/^\[(?:[^\]]*: question|Job (?:waits|input|changed)[^\]]*)\]/.test(
            text
          ),
      }
  }
  return undefined
}

/**
 * The IDs of the work that a tool call gave away. An agent on another machine
 * has the name `workbox:s12` in its report.
 */
function givenWork(block: ToolBlock): string[] {
  const details = block.details as
    | { agentId?: unknown; id?: unknown; machineLabel?: unknown }
    | null
    | undefined
  const args = block.args as { action?: unknown; id?: unknown } | undefined
  const ids =
    block.name === "spawn_subagent"
      ? [
          details?.machineLabel
            ? `${details.machineLabel}:${details.agentId}`
            : details?.agentId,
        ]
      : block.name === "agents" && args?.action === "send"
        ? [args.id, details?.agentId]
        : block.name === "job_start" ||
            block.name === "watch" ||
            block.name === "schedule"
          ? [details?.id]
          : []
  return ids.filter((id): id is string => typeof id === "string" && id !== "")
}

type ToolLocation = { item: AssistantItem; block: ToolBlock }

/** The images of a message as URLs: `imageUrl(index)` names image `index`. */
function messageImageUrls(
  message: MessageLike | undefined,
  imageUrl: (index: number) => string
): ConversationImage[] {
  return messageImages(message).map(({ mimeType, data }, index) => ({
    mimeType,
    url: imageUrl(index),
    ...imageSize(data),
  }))
}

/**
 * Builds the items of a history, oldest first, and adds the entries that
 * arrive later without a rebuild. Images become URLs of the agent `agentId`
 * (see `imagePath`). `times` gives the part and compaction times of an entry,
 * when Smith noted them.
 *
 * `items()` gives a snapshot. A later tool result changes a copy of its item,
 * never an item of a snapshot: the state syncs compare items by reference.
 */
export class ItemsBuilder {
  readonly #agentId: string
  readonly #times: ((entry: EntryRecord) => EntryTimes | undefined) | undefined
  readonly #items: ConversationItem[] = []
  /** Where the result of each tool call goes, by call ID. */
  readonly #tools = new Map<string, ToolLocation>()
  /** The items made after the last snapshot: they can change in place. */
  #fresh = new WeakSet<ConversationItem>()
  /**
   * When the work that each agent, job, watch or timer does now began: with
   * the first message to it after its last report, or with that report when
   * a message came while it still worked on the one before.
   */
  readonly #work = new Map<string, { startedAt: number; reported: boolean }>()
  #lastContextTokens = 0
  #entryCount = 0

  constructor(
    agentId: string,
    times?: (entry: EntryRecord) => EntryTimes | undefined
  ) {
    this.#agentId = agentId
    this.#times = times
  }

  /** How many entries the builder has read. */
  get entryCount() {
    return this.#entryCount
  }

  /** Read `entries` from index `from` on. */
  add(entries: readonly EntryRecord[], from = 0) {
    for (let index = from; index < entries.length; index += 1)
      this.#add(entries[index]!)
    this.#entryCount += Math.max(0, entries.length - from)
  }

  /** The items now. Later entries do not change this array or its items. */
  items(): ConversationItem[] {
    this.#fresh = new WeakSet()
    return this.#items.slice()
  }

  /** The tool location in an item that no snapshot has: copy it if needed. */
  #own(location: ToolLocation): ToolLocation {
    const old = location.item
    if (this.#fresh.has(old)) return location
    const index = this.#items.lastIndexOf(old)
    const item: AssistantItem = {
      ...old,
      blocks: old.blocks.map((block) =>
        block.type === "tool" ? { ...block } : block
      ),
    }
    if (index >= 0) this.#items[index] = item
    this.#fresh.add(item)
    let own = location
    for (const block of item.blocks) {
      if (block.type !== "tool" || !block.callId) continue
      const current = this.#tools.get(block.callId)
      if (current?.item !== old) continue
      const moved = { item, block }
      this.#tools.set(block.callId, moved)
      if (current === location) own = moved
    }
    return own
  }

  /** When the work of a report began. The report can end that work. */
  #workStart(text: string, receivedAt: number | undefined) {
    const report = receivedAt === undefined ? undefined : reportedWork(text)
    const work = report && this.#work.get(report.id)
    if (!report || !work) return undefined
    if (report.ended)
      this.#work.set(report.id, { startedAt: receivedAt!, reported: true })
    return work.startedAt
  }

  #add(entry: EntryRecord) {
    const entryId = String(entry.id)
    const key = `entry:${entryId}`
    const imageUrl = (index: number | "details") =>
      imagePath(this.#agentId, entryId, index)
    if (isUserEntry(entry)) {
      const message = entry.model?.[0] as MessageLike | undefined
      const receivedAt = validTime(message?.timestamp)
      const text = messageText(message)
      const workStartedAt = this.#workStart(text, receivedAt)
      this.#items.push({
        kind: "user",
        itemKey: key,
        forkEntryId: entryId,
        text,
        images: messageImageUrls(message, imageUrl),
        ...(receivedAt !== undefined ? { receivedAt } : {}),
        ...(workStartedAt !== undefined ? { workStartedAt } : {}),
      })
      return
    }
    if (entry.kind === "pi.assistant") {
      const message = (entry.model?.[0] ?? {}) as MessageLike
      const blocks = assistantBlocks(message, key, this.#times?.(entry)?.parts)
      const toolsStart = toolCallsStart(message)
      if (toolsStart !== undefined) {
        for (const block of blocks) {
          if (block.type === "tool" && block.running)
            block.startedAt = toolsStart
        }
      }
      const tokens = contextTokens(message.usage)
      if (tokens) this.#lastContextTokens = tokens
      const item: AssistantItem = {
        kind: "assistant",
        itemKey: key,
        branchEntryId: entryId,
        blocks,
        streaming: false,
        done: true,
        ...(assistantModel(message) ? { model: assistantModel(message) } : {}),
        ...assistantTimes(message),
      }
      this.#fresh.add(item)
      for (const block of blocks) {
        if (block.type === "tool" && block.callId)
          this.#tools.set(block.callId, { item, block })
      }
      this.#items.push(item)
      return
    }
    if (entry.kind === "pi.tool-result") {
      const message = (entry.model?.[0] ?? {}) as MessageLike
      const found = message.toolCallId
        ? this.#tools.get(message.toolCallId)
        : undefined
      if (!found) return
      const location = this.#own(found)
      location.block.output = messageText(message)
      // The details image goes as a URL too, not as a second base64 copy.
      const shown = detailsImage(message.details)
      location.block.details = shown
        ? {
            ...(message.details as ImageDetails),
            data: imageUrl("details"),
            ...imageSize(shown.data),
          }
        : message.details
      const images = messageImageUrls(message, imageUrl)
      if (images.length > 0) location.block.images = images
      location.block.isError = Boolean(message.isError)
      location.block.running = false
      const resultAt = validTime(message.timestamp)
      // The result is written when the tool returns; `durationMs` is how long
      // it executed. Without it, the call started when its message ended.
      const ran = validTime(message.durationMs)
      const messageEnd = location.block.startedAt
      if (resultAt !== undefined && ran !== undefined) {
        location.block.startedAt = Math.max(
          resultAt - ran,
          location.item.startedAt ?? 0
        )
        location.block.endedAt = resultAt
      } else if (resultAt !== undefined && messageEnd !== undefined) {
        location.block.endedAt = Math.max(resultAt, messageEnd)
      }
      if (
        resultAt !== undefined &&
        resultAt > (location.item.endedAt ?? location.item.startedAt ?? 0)
      ) {
        location.item.endedAt = resultAt
      }
      const startedAt = location.block.startedAt ?? resultAt
      if (startedAt !== undefined && !location.block.isError) {
        for (const id of givenWork(location.block)) {
          const work = this.#work.get(id)
          if (!work || work.reported)
            this.#work.set(id, { startedAt, reported: false })
        }
      }
      return
    }
    if (entry.kind === "pi.compaction") {
      const span = this.#times?.(entry)?.compaction
      this.#items.push({
        kind: "assistant",
        itemKey: key,
        branchEntryId: entryId,
        blocks: [
          {
            type: "compaction",
            blockKey: `${key}:compaction`,
            summary: compactionSummary(entry),
            tokensBefore: this.#lastContextTokens,
            ...spanFields(span),
          },
        ],
        streaming: false,
        done: true,
      })
    }
  }
}

/** Build items from history entries, oldest first (see `ItemsBuilder`). */
export function itemsFromEntries(
  entries: readonly EntryRecord[],
  agentId: string,
  times?: (entry: EntryRecord) => EntryTimes | undefined
): ConversationItem[] {
  const builder = new ItemsBuilder(agentId, times)
  builder.add(entries)
  return builder.items()
}

/**
 * Apply the current tool round's running output from `pi.live` to the items,
 * and finish tool blocks that can no longer run: no live slot and no result,
 * and the agent is idle or has a later assistant message.
 * `startedAt` gives the start of a running call whose message has no time.
 */
export function applyLiveTools(
  items: ConversationItem[],
  live: LiveState | undefined,
  busy: boolean,
  startedAt?: (callId: string) => number | undefined,
  /** The last assistant item of the history, when `items` is a part of it. */
  lastAssistant: ConversationItem | undefined = items.findLast(
    (item) => item.kind === "assistant"
  )
): ConversationItem[] {
  const slots = new Map((live?.tools ?? []).map((slot) => [slot.callId, slot]))
  let changed = false
  // Only the calls of the last assistant message can still start. After a
  // later message, an earlier call without a result never runs: for example
  // a question that the user closed with a chat message.
  const next = items.map((item) => {
    if (item.kind !== "assistant") return item
    let blocksChanged = false
    const blocks = item.blocks.map((block) => {
      if (block.type !== "tool" || !block.running) return block
      const slot = block.callId ? slots.get(block.callId) : undefined
      if (slot) {
        const output = slot.output ?? ""
        const start =
          block.startedAt === undefined && block.callId
            ? startedAt?.(block.callId)
            : undefined
        if (
          output === block.output &&
          slot.details === undefined &&
          start === undefined
        )
          return block
        blocksChanged = true
        return {
          ...block,
          output,
          ...(slot.details !== undefined ? { details: slot.details } : {}),
          ...(start !== undefined ? { startedAt: start } : {}),
        }
      }
      if (busy && item === lastAssistant) return block
      // The run ended without a result for this call.
      blocksChanged = true
      return {
        ...block,
        running: false,
        isError: true,
        output: block.output || "Interrupted",
      }
    })
    if (!blocksChanged) return item
    changed = true
    return { ...item, blocks }
  })
  return changed ? next : items
}

/**
 * The streaming assistant item for the in-flight answer, if a generation is
 * producing one. Its tool calls get a run start only from `startedAt`, the
 * start of a call that already runs. `partTimes` gives when each part started
 * to stream; the part that streams now has no end.
 */
export function streamingItem(
  live: LiveState | undefined,
  startedAt?: (callId: string) => number | undefined,
  partTimes?: Record<number, Span>
): AssistantItem | undefined {
  const message = live?.generation?.message as MessageLike | undefined
  if (!message) return undefined
  const model = assistantModel(message)
  const blocks = assistantBlocks(
    { ...message, stopReason: undefined },
    "streaming",
    partTimes
  )
  if (startedAt) {
    for (const block of blocks) {
      const start =
        block.type === "tool" && block.callId
          ? startedAt(block.callId)
          : undefined
      if (block.type === "tool" && start !== undefined) block.startedAt = start
    }
  }
  return {
    kind: "assistant",
    itemKey: "streaming",
    renderKey: "streaming",
    blocks,
    streaming: true,
    done: false,
    ...(model ? { model } : {}),
  }
}

export type DeltaOperation =
  | { op: "replaceItem"; item: AssistantItem }
  | {
      op: "appendBlock"
      contentIndex: number
      blockKey: string
      blockType: "text" | "thinking"
      delta: string
    }
  | { op: "replaceBlock"; contentIndex: number; block: AssistantBlock }
  | ToolUpdateOperation

/** New running output or details of a tool block, found by its call ID in any item. */
export type ToolUpdateOperation = {
  op: "updateTool"
  callId: string
  output?: string
  details?: unknown
  running: boolean
}

/** The call IDs of the tool blocks that still run in the items. */
export function runningToolCalls(items: readonly ConversationItem[]) {
  const calls = new Set<string>()
  for (const item of items) {
    if (item.kind !== "assistant") continue
    for (const block of item.blocks) {
      if (block.type === "tool" && block.running && block.callId)
        calls.add(block.callId)
    }
  }
  return calls
}

/**
 * Operations that turn the client's streaming item `previous` into `next`:
 * text appends where possible, block replacements otherwise.
 */
export function streamingDelta(
  previous: AssistantItem | undefined,
  next: AssistantItem
): DeltaOperation[] {
  if (!previous || previous.blocks.length > next.blocks.length) {
    return [{ op: "replaceItem", item: next }]
  }
  const operations: DeltaOperation[] = []
  next.blocks.forEach((block, index) => {
    const before = previous.blocks[index]
    if (before && JSON.stringify(before) === JSON.stringify(block)) return
    if (
      (block.type === "text" || block.type === "thinking") &&
      (!before ||
        (before.type === block.type && before.blockKey === block.blockKey)) &&
      block.text.startsWith(before && "text" in before ? before.text : "") &&
      !(
        block.type === "thinking" &&
        (before?.type === "thinking" ? before.summaryLabel : undefined) !==
          block.summaryLabel
      ) &&
      // New times go in a whole block: an append keeps the block's fields.
      !(
        block.type === "thinking" &&
        ((before?.type === "thinking" ? before.startedAt : undefined) !==
          block.startedAt ||
          (before?.type === "thinking" ? before.endedAt : undefined) !==
            block.endedAt)
      ) &&
      !(block.type === "text" && block.isError) &&
      // An append makes a plain text block: narration goes in a whole block.
      !(
        block.type === "text" &&
        Boolean(block.narration) !==
          Boolean(before?.type === "text" && before.narration)
      )
    ) {
      const previousText = before && "text" in before ? before.text : ""
      operations.push({
        op: "appendBlock",
        contentIndex: index,
        blockKey: block.blockKey,
        blockType: block.type,
        delta: block.text.slice(previousText.length),
      })
      return
    }
    operations.push({ op: "replaceBlock", contentIndex: index, block })
  })
  if (JSON.stringify(previous.model) !== JSON.stringify(next.model)) {
    return [{ op: "replaceItem", item: next }]
  }
  return operations
}

/** First non-empty user text, for titles and previews. */
export function firstUserText(entries: readonly EntryRecord[]): string {
  for (const entry of entries) {
    if (!isUserEntry(entry)) continue
    const text = messageText(entry.model?.[0] as MessageLike | undefined).trim()
    if (text) return text
    if (messageImages(entry.model?.[0] as MessageLike | undefined).length > 0)
      return "Image"
  }
  return ""
}

export function isUserInputEntry(entry: EntryRecord) {
  return isUserEntry(entry)
}
