/**
 * Agents on durable conversations.
 *
 * A Smith agent is an ownerless durable conversation with a `smith.session`
 * document (`AgentMetaDoc`): its directory, project, name, summary, and
 * labels. Navigating the conversation tree forks the conversation and the
 * fork takes the agent's place, so an agent is a family of conversations of
 * which one is visible. Deleting an agent archives it; durable conversations
 * are never removed.
 *
 * Every commit is observed: new entries, `pi.live`, `pi.inbox`, and `pi.agent`
 * changes become state syncs, streaming deltas, sidebar updates, and
 * completion events for the clients that watch them.
 */
import { getHeapStatistics } from "node:v8"
import type { JsonValue } from "@earendil-works/chord/json"

import type { LinearIssueLink } from "../control/agent-route.ts"
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context"
import {
  getSupportedThinkingLevels,
  type Api,
  type ImageContent,
  type Model,
  type ModelThinkingLevel,
  type TextContent,
} from "@earendil-works/pi-ai"
import {
  AgentDoc,
  defineDoc,
  InboxDoc,
  LiveDoc,
  SystemEntry,
  type AgentState,
  type CommitPublication,
  type Conversation,
  type ConversationId,
  type EntryRecord,
  type InboxItem,
  type InboxState,
  type LiveState,
  type SubmissionId,
} from "@earendil-works/pi-durable"
import { resizeImage } from "@earendil-works/pi-coding-agent"
import type { OriginalImages } from "../services/original-images.ts"
import type { ImageAnswer } from "../services/thumbnails.ts"

import {
  cleanupCandidate,
  generateAgentName,
  heuristicAgentName,
} from "./auto-name.ts"
import type {
  HostCreateOptions,
  HostAgents,
  HostAgentSummary,
} from "../extensions/host.ts"
import { loadUsedDeferredTools } from "./deferred.ts"
import { parseAgentNotice } from "../../../src/lib/smith/agent-notice.ts"
import { activeReports, isReport, updateReports } from "./reports.ts"
import {
  agentFeatures,
  agentFeatureKinds,
  agentJobsSignature,
  joinWaiting,
  type AgentFeatureAnswer,
  type AgentFeatureImage,
  type AgentJob,
} from "./agent-features.ts"
import {
  allProfiles,
  applyProfile,
  findProfile,
  removedNames,
  type ToolLimits,
} from "./profiles.ts"
import { removeWorktree } from "../services/worktree.ts"
import { stateKinds, stateProviders } from "./agent-state.ts"
import { badRequest, conflict, notFound } from "../http.ts"
import type { EventHub } from "../events.ts"
import {
  applyLiveTools,
  contextTokens,
  entryStartsItem,
  isUserInputEntry,
  detailsImage,
  ItemsBuilder,
  messageImages,
  messageText,
  runningToolCalls,
  streamingDelta,
  streamingItem,
  type AssistantItem,
  type ConversationItem,
  type DeltaOperation,
  type ToolUpdateOperation,
  type ModelOption,
  type UsageLike,
} from "./items.ts"
import { compactionLevels } from "./compaction.ts"
import {
  contextHistory,
  contextParts,
  promptDetails,
} from "./context-report.ts"
import type { PromptTokens } from "./prompt-tokens.ts"
import { PartTimesStore, StreamTimes } from "./part-times.ts"
import {
  queueOrigins,
  queuedItems,
  recordQueueOrigin,
  withdrawInboxReports,
  type HeldQueueItem,
  type QueueOrigin,
  type QueuedItem,
} from "./queue.ts"
import { expandPromptTemplate, expandSkillCommand } from "./resources.ts"
import type { Runtime } from "./runtime.ts"
import { executionEnv } from "./env.ts"
import { SYSTEM_PROMPT_KIND, systemPromptOf } from "./system-prompt.ts"
import type { DraftSelection, Viewers } from "./viewers.ts"

const ctx = BACKGROUND_CONTEXT
const INITIAL_HISTORY_ITEMS = 100
const PREVIEW_CHARS = 160
const ALL_THINKING_LEVELS: ModelThinkingLevel[] = [
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
]

export type AgentMeta = {
  cwd: string
  name?: string
  /** `auto` names may be refined; `user` names are never replaced. */
  nameSource?: "user" | "auto"
  createdAt: number
  modifiedAt: number
  /** Archived by the user. The agent stays on disk and can be restored. */
  archived?: boolean
  /** When the user archived the agent. */
  archivedAt?: number
  /** Replaced by a tree navigation fork, which is the agent now. */
  replacedBy?: string
  /** First conversation of the agent's family. */
  family?: string
  firstMessage: string
  lastMessagePreview?: string
  /** Not the reports of agents and jobs, which are user messages too. */
  lastUserMessageAt?: number
  lastMessageAt?: number
  /**
   * When the agent last started a turn. The sidebar stops showing job
   * failures from before it (see `agentJobs`).
   */
  turnStartedAt?: number
  messageCount: number
  labels?: Record<string, { label: string; timestamp: number }>
  /** The agent that spawned this one with `spawn_subagent`. */
  parent?: string
  /** The `spawn_subagent` call that made this agent. */
  spawnedByCall?: string
  /** How many `spawn_subagent` levels are above this agent. */
  depth?: number
  /** Tool profile name; absent uses the default profile. */
  profile?: string
  /** Tool limits that the parent set for a subagent. */
  limits?: ToolLimits
  /** The sidebar project, when it is not `cwd` (worktree agents). */
  group?: string
  /** The git worktree that this agent made and works in. */
  worktree?: { repoRoot: string; path: string; branch: string }
  /** The Linear issue that the agent works on. */
  linearIssue?: LinearIssueLink
}

export const AgentMetaDoc = defineDoc<AgentMeta>({
  // Stored name: do not change.
  kind: "smith.session",
  checkpointWhen: () => false,
  version: 1,
  scope: "conversation",
  history: "latest",
  fork: "initial",
  initial: () => ({
    cwd: "",
    createdAt: 0,
    modifiedAt: 0,
    firstMessage: "",
    messageCount: 0,
  }),
})

export type AgentListEntry = {
  path: string
  id: string
  cwd: string
  name?: string
  title: string
  modified: string
  lastUserMessageAt?: string
  lastMessageAt?: string
  lastMessagePreview?: string
  messageCount: number
  streaming: boolean
  /** While the agent works: when its current run started. */
  turnStartedAt?: string
  unread: boolean
  parent?: string
  worktreeBranch?: string
  /** The identifier of the agent's Linear issue, such as ABC-123. */
  linearIssue?: string
  /** The agent waits for an answer from the user. */
  needsInput?: boolean
  /** The start of what the agent asks the user. */
  question?: string
  /** What an idle agent waits on: timers, watches, jobs or subagents. */
  waiting?: string
  /** The agent's jobs that the sidebar shows as dots. */
  jobs?: AgentJob[]
}

export type PendingMessage = {
  pendingId: string
  text: string
  images: Array<{ type: "image"; mimeType: string; data: string }>
  streamingBehavior: "steer" | "followUp"
}

type Transcript = {
  entries: EntryRecord[]
  /** The items of `entries`; undefined after an entry arrived. */
  items?: ConversationItem[]
  /** Builds `items`, and adds the entries that arrive later. */
  builder?: ItemsBuilder
  /** About how much memory the entries use (string lengths). */
  bytes: number
}

/** Cached transcripts: at most this many, */
const MAX_TRANSCRIPTS = 24
/** and at most this many bytes. Images make one transcript 100 MB or more. */
const MAX_TRANSCRIPT_BYTES = 512 * 1024 * 1024
/** Drop transcripts when the heap uses more than this share of its limit. */
const HEAP_HIGH = 0.6

/** The heap use and limit, in bytes. Tests replace it. */
export type HeapUsage = () => { used: number; limit: number }

function v8HeapUsage() {
  const heap = getHeapStatistics()
  return { used: heap.used_heap_size, limit: heap.heap_size_limit }
}

/** About how much memory a parsed JSON value uses: string lengths and a little for each node. */
export function approximateBytes(value: unknown): number {
  let bytes = 0
  const stack: unknown[] = [value]
  while (stack.length > 0) {
    const item = stack.pop()
    if (typeof item === "string") bytes += item.length + 16
    else if (Array.isArray(item)) {
      bytes += 16 + item.length * 8
      for (const child of item) stack.push(child)
    } else if (item && typeof item === "object") {
      bytes += 32
      for (const key in item) {
        bytes += 8
        stack.push((item as Record<string, unknown>)[key])
      }
    } else bytes += 8
  }
  return bytes
}

type Docs = {
  live?: LiveState
  inbox?: InboxState
  agent?: AgentState
}

type Dirty = {
  entries?: boolean
  live?: boolean
  inbox?: boolean
  agent?: boolean
  usage?: boolean
  /** Documents that the Agent panel shows. */
  extensions?: boolean
}

type PromptImageInput = { mimeType?: string; data?: string }

/**
 * Public agent IDs are `s<conversation id>`: the client's router reads a
 * numeric search value as a number, not an agent ID.
 */
export function publicId(conversationId: ConversationId) {
  return `s${conversationId}`
}

export function conversationIdOf(id: string): ConversationId {
  return Number(
    id.startsWith("s") ? id.slice(1) : id
  ) as unknown as ConversationId
}

export function agentPath(id: string) {
  return `smith:${id}`
}

/**
 * The key of an agent in the sidebar and in the pinned agents. Stored name:
 * do not change the `session:` prefix. Pins keep it.
 */
export function agentKey(id: string) {
  return `session:${id}`
}

/** An agent ID from an agent ID, key, or path. */
export function parseAgentId(value: string | undefined): string | undefined {
  const trimmed = value?.trim()
  if (!trimmed) return undefined
  if (trimmed.startsWith("smith:")) return trimmed.slice(6)
  if (trimmed.startsWith("session:")) return trimmed.slice(8)
  return trimmed
}

function iso(time: number | undefined) {
  return time ? new Date(time).toISOString() : undefined
}

function preview(text: string) {
  const normalized = text.replace(/\s+/g, " ").trim()
  return normalized.length > PREVIEW_CHARS
    ? `${normalized.slice(0, PREVIEW_CHARS - 1)}…`
    : normalized
}

function fnv1a(parts: string[]) {
  let hash = 0xcbf29ce484222325n
  for (const part of parts) {
    for (const byte of Buffer.from(part)) {
      hash ^= BigInt(byte)
      hash = (hash * 0x100000001b3n) & 0xffffffffffffffffn
    }
  }
  return hash.toString(16).padStart(16, "0")
}

/**
 * Shrink a prompt image to the model limits (2000 px, 4.5 MB). The API refuses
 * images larger than this when a request has many images, so a large pasted
 * screenshot would break the agent later. The full-size image goes to
 * `originals`, for the user's image viewer.
 */
async function fitImage(
  image: ImageContent,
  originals: OriginalImages | undefined
): Promise<ImageContent> {
  try {
    const bytes = Buffer.from(image.data, "base64")
    const resized = await resizeImage(bytes, image.mimeType)
    if (!resized?.wasResized) return image
    const fitted: ImageContent = {
      type: "image",
      mimeType: resized.mimeType,
      data: resized.data,
    }
    await originals?.keep(fitted, { bytes, mimeType: image.mimeType })
    return fitted
  } catch {
    return image
  }
}

/** The valid images of a request, fitted to the model limits. */
async function promptImages(
  images: PromptImageInput[],
  originals: OriginalImages | undefined
): Promise<ImageContent[]> {
  const valid = images.flatMap((image) => {
    let data = typeof image.data === "string" ? image.data.trim() : ""
    let mimeType =
      typeof image.mimeType === "string" ? image.mimeType.trim() : ""
    const match = data.match(/^data:([^;,]+);base64,(.+)$/i)
    if (match) {
      mimeType ||= match[1] ?? ""
      data = match[2] ?? ""
    }
    if (!data || !/^image\//i.test(mimeType)) return []
    return [{ type: "image" as const, mimeType, data }]
  })
  return Promise.all(valid.map((image) => fitImage(image, originals)))
}

async function userContent(
  text: string,
  images: PromptImageInput[],
  originals?: OriginalImages
): Promise<string | (TextContent | ImageContent)[]> {
  const fitted = await promptImages(images, originals)
  if (fitted.length === 0) return text
  return [...(text ? [{ type: "text" as const, text }] : []), ...fitted]
}

function pendingMessageOf(
  pendingId: string,
  mode: "steer" | "followUp",
  content: unknown
): PendingMessage {
  const message = { content }
  return {
    pendingId,
    text: messageText(message as never),
    images: messageImages(message as never).map(({ mimeType, data }) => ({
      type: "image",
      mimeType,
      data,
    })),
    streamingBehavior: mode,
  }
}

function inboxMessage(item: InboxItem): PendingMessage | undefined {
  if (item.mode === "write") return undefined
  return pendingMessageOf(`pending:${item.id}`, item.mode, item.content)
}

/**
 * A queued prompt that Smith holds out of the inbox while the queue is paused.
 * `requestId`: a follow-up from another agent, held only one time. `from` and
 * `at`: who queued it and when (see `core/queue.ts`).
 */
type HeldItem = HeldQueueItem

/**
 * The paused queue. An abort, or an open queue edit, moves the queued prompts
 * here, so the agent does not get them. Resume submits them again.
 */
export const HeldQueueDoc = defineDoc<{ items: HeldItem[] }>({
  kind: "smith.queue",
  checkpointWhen: () => false,
  version: 1,
  scope: "conversation",
  history: "latest",
  fork: "initial",
  initial: () => ({ items: [] }),
})

function heldMessage(item: HeldItem): PendingMessage {
  return pendingMessageOf(`held:${item.id}`, item.mode, item.content)
}

/** Steering prompts first: a resumed queue starts with a steer, like Pi. */
function heldInDeliveryOrder(items: HeldItem[]) {
  return [
    ...items.filter((item) => item.mode === "steer"),
    ...items.filter((item) => item.mode !== "steer"),
  ]
}

/**
 * One row of a queue edit: an existing prompt (`pendingId`) or a new one.
 * `images` replaces the images of an existing prompt.
 */
export type PendingEdit = {
  pendingId?: string
  text?: string
  images?: PromptImageInput[]
  streamingBehavior?: "steer" | "followUp"
}

/** Put new text in queued content and keep its images. */
function replaceContentText(content: unknown, text: string) {
  if (!Array.isArray(content)) return text
  const rest = (content as Array<{ type?: string }>).filter(
    (part) => part?.type !== "text"
  )
  if (rest.length === 0) return text
  return [...(text ? [{ type: "text" as const, text }] : []), ...rest]
}

/** The content of a queued prompt after an edit of its text or images. */
async function editedContent(
  content: JsonValue,
  edit: PendingEdit,
  originals: OriginalImages | undefined
) {
  if (edit.images) {
    const text = edit.text ?? messageText({ content } as never)
    return (await userContent(text, edit.images, originals)) as JsonValue
  }
  if (edit.text === undefined) return content
  return replaceContentText(content, edit.text) as JsonValue
}

function contentIsEmpty(content: unknown) {
  if (typeof content === "string") return !content.trim()
  if (!Array.isArray(content)) return true
  return !(content as Array<{ type?: string; text?: string }>).some(
    (part) => part?.type !== "text" || Boolean(part.text?.trim())
  )
}

function submissionIdFromPending(pendingId: string): SubmissionId {
  const raw = pendingId.startsWith("pending:") ? pendingId.slice(8) : pendingId
  const id = Number(raw)
  if (!Number.isFinite(id)) throw badRequest("Unknown pending prompt")
  return id as unknown as SubmissionId
}

export class Agents implements HostAgents {
  readonly #runtime: Runtime
  readonly #hub: EventHub
  readonly #viewers: Viewers
  readonly #metas = new Map<string, AgentMeta>()
  readonly #docs = new Map<string, Docs>()
  readonly #transcripts = new Map<string, Transcript>()
  /** Projected tree items of conversations, for `tree()`. */
  readonly #treeItems = new Map<string, TreeItem[]>()
  /** Reads of tree items in progress; a new entry cancels the copy. */
  readonly #treeReads = new Map<string, symbol>()
  readonly #loading = new Map<string, Promise<Transcript>>()
  readonly #arrivals = new Map<string, EntryRecord[]>()
  readonly #watchers = new Map<string, number>()
  readonly #streaming = new Map<string, AssistantItem | undefined>()
  readonly #busy = new Map<string, boolean>()
  readonly #compacting = new Map<string, boolean>()
  readonly #dirty = new Map<string, Dirty>()
  readonly #metaWrites = new Map<string, NodeJS.Timeout>()
  readonly #naming = new Set<string>()
  /** Agents whose agent waits for the user. */
  readonly #needsInput = new Set<string>()
  /** The start of what each of these agents asks the user. */
  readonly #questions = new Map<string, string>()
  /** Agents whose used deferred tools were loaded in this process. */
  readonly #usedToolsLoaded = new Set<string>()
  /** What each agent waits on, combined from its features and reports. */
  readonly #waiting = new Map<string, string>()
  /** Each feature's state for an agent, by feature ID. */
  readonly #featureStates = new Map<string, Map<string, unknown>>()
  /** The report tasks that each agent still waits on. */
  readonly #reports = new Map<string, Set<number>>()
  /** The jobs of each agent that the sidebar shows, from its features. */
  readonly #jobs = new Map<string, AgentJob[]>()
  readonly #held = new Map<string, HeldItem[]>()
  /** When each part of a message and each compaction streamed, saved. */
  readonly #partTimes: PartTimesStore
  /** The same times while they stream, before their entry arrives. */
  readonly #streamTimes = new StreamTimes()
  #stateKinds: Set<string> | undefined
  readonly #heapUsage: HeapUsage
  #flushScheduled = false
  #agentsTimer: NodeJS.Timeout | undefined

  constructor(
    runtime: Runtime,
    hub: EventHub,
    viewers: Viewers,
    partTimes: PartTimesStore = new PartTimesStore(),
    heapUsage: HeapUsage = v8HeapUsage
  ) {
    this.#heapUsage = heapUsage
    this.#runtime = runtime
    this.#hub = hub
    this.#viewers = viewers
    this.#partTimes = partTimes
    // Read state is global: tell every tab and client about a change.
    viewers.onReadChange((id, unread) => {
      if (!this.#metas.has(id)) return
      this.#hub.push({
        type: "agent_status",
        agentId: id,
        agentKey: agentKey(id),
        agentPath: agentPath(id),
        streaming: this.isBusy(id),
        unread,
        ...(unread ? this.#lastMessage(id) : {}),
      })
      this.#parentSubagentsChanged(id)
      this.#scheduleAgentsBroadcast()
    })
  }

  get #harness() {
    return this.#runtime.harness
  }

  /** Read every agent and start observing commits. */
  async load() {
    let cursor: Parameters<Conversation["entries"]>[2]
    const ids: ConversationId[] = []
    do {
      const page = await this.#harness.commit(
        (tx) => tx.scanConversations({}, 500, cursor),
        ctx
      )
      for (const record of page.items) if (!record.owner) ids.push(record.id)
      cursor = page.next
    } while (cursor)

    const outstanding = await activeReports(this.#harness, ctx)
    await Promise.all(
      ids.map(async (conversationId) => {
        const meta = await this.#harness.snapshot(
          AgentMetaDoc,
          conversationId,
          ctx
        )
        if (!meta || !meta.cwd) return
        const id = publicId(conversationId)
        this.#metas.set(id, { ...meta })
        const live = await this.#harness.snapshot(LiveDoc, conversationId, ctx)
        this.#docs.set(id, live ? { live: live as LiveState } : {})
        this.#busy.set(id, live?.run !== undefined)
        this.#streamTimes.seed(id, live as LiveState | undefined)
        await this.#loadFeatures(id, conversationId, live?.run !== undefined)
        const reports = outstanding.get(conversationId)
        if (reports) this.#reports.set(id, reports)
        this.#updateWaiting(id, false)
        this.#updateNeedsInput(id, false)
        this.#updateJobs(id, false)
      })
    )
    await this.#reapplyStaleProfiles()
    this.#harness.observeCommits({
      advance: (publication) => this.#observe(publication),
      end: () => {},
    })
    // Continue turns an earlier process left unfinished.
    this.#harness.resume()
  }

  /**
   * Apply the profile again where an agent still has a tool that its profile
   * or limits remove. A conversation stores its removed tools by name, so a
   * renamed tool (for example `spawn_session`, now `spawn_subagent`) comes
   * back until the profile is applied again.
   */
  async #reapplyStaleProfiles() {
    for (const [id, meta] of this.#metas) {
      if (!meta.parent && !meta.profile && !meta.limits) continue
      const profile = findProfile(
        meta.profile,
        this.#runtime.settings.data.profiles
      )
      const removed = removedNames(
        profile?.name === "full" ? undefined : profile,
        this.#toolOptions(meta)
      )
      const conversation = await this.#harness.conversation(
        conversationIdOf(id),
        ctx
      )
      if (!conversation) continue
      const agentState = await conversation.agent(ctx)
      if (!agentState.tools.some((tool) => removed.has(tool.name))) continue
      await applyProfile(
        conversation,
        this.#runtime.registry,
        profile?.name === "full" ? undefined : profile,
        ctx,
        this.#toolOptions(meta)
      )
    }
  }

  // ---------------------------------------------------------------------------
  // Lookup

  has(id: string | undefined): id is string {
    return id !== undefined && this.#metas.has(id)
  }

  meta(id: string): AgentMeta {
    const meta = this.#metas.get(id)
    if (!meta) throw notFound(`Unknown agent: ${id}`)
    return meta
  }

  /** The visible agent for an ID, following tree navigation replacements. */
  current(id: string | undefined): string | undefined {
    let current = parseAgentId(id)
    for (let hops = 0; current && hops < 100; hops += 1) {
      const meta = this.#metas.get(current)
      if (!meta) return undefined
      if (!meta.replacedBy) return current
      current = meta.replacedBy
    }
    return current
  }

  isVisible(id: string) {
    const meta = this.#metas.get(id)
    return Boolean(meta && !meta.archived && !meta.replacedBy)
  }

  isBusy(id: string) {
    return this.#busy.get(id) === true
  }

  async conversation(id: string): Promise<Conversation> {
    const conversation = await this.#harness.conversation(
      conversationIdOf(id),
      ctx
    )
    if (!conversation || !this.#metas.has(id))
      throw notFound(`Unknown agent: ${id}`)
    return conversation
  }

  activeTurnCount() {
    let count = 0
    for (const busy of this.#busy.values()) if (busy) count += 1
    return count
  }

  // ---------------------------------------------------------------------------
  // Watching

  /** An event stream shows this agent; keep its transcript and send its updates. */
  watch(id: string) {
    this.#watchers.set(id, (this.#watchers.get(id) ?? 0) + 1)
    return () => {
      const count = (this.#watchers.get(id) ?? 1) - 1
      if (count <= 0) this.#watchers.delete(id)
      else this.#watchers.set(id, count)
    }
  }

  #watched(id: string) {
    return (this.#watchers.get(id) ?? 0) > 0
  }

  // ---------------------------------------------------------------------------
  // Transcripts and documents

  async transcript(id: string): Promise<Transcript> {
    const loaded = this.#transcripts.get(id)
    if (loaded) {
      // Keep the map in least-recently-used order for eviction.
      this.#transcripts.delete(id)
      this.#transcripts.set(id, loaded)
      return loaded
    }
    let loading = this.#loading.get(id)
    if (!loading) {
      loading = this.#loadTranscript(id)
      this.#loading.set(id, loading)
    }
    return loading
  }

  async #loadTranscript(id: string): Promise<Transcript> {
    this.#arrivals.set(id, [])
    try {
      const conversation = await this.conversation(id)
      const entries: EntryRecord[] = []
      let bytes = 0
      let cursor: Parameters<Conversation["entries"]>[2]
      do {
        const page = await conversation.entries(
          { order: "ascending" },
          1000,
          cursor,
          ctx
        )
        for (const entry of page.items) {
          entries.push(entry)
          bytes += approximateBytes(entry)
        }
        cursor = page.next
      } while (cursor)
      const last = entries.at(-1)?.id ?? -1
      for (const entry of this.#arrivals.get(id) ?? []) {
        if ((entry.id as unknown as number) > (last as unknown as number)) {
          entries.push(entry)
          bytes += approximateBytes(entry)
        }
      }
      const transcript: Transcript = { entries, bytes }
      this.#transcripts.set(id, transcript)
      // Keep the transcript that this load is for: a request waits for it.
      this.#evictTranscripts(id)
      return transcript
    } finally {
      this.#arrivals.delete(id)
      this.#loading.delete(id)
    }
  }

  /** Free memory under pressure: drop transcripts that no client watches. */
  dropUnwatchedTranscripts() {
    let dropped = 0
    for (const id of this.#transcripts.keys()) {
      if (this.#watched(id) || this.isBusy(id)) continue
      this.#transcripts.delete(id)
      dropped += 1
    }
    return dropped
  }

  /**
   * Keep the cache inside its count and byte limits, and drop more when the
   * heap is near its limit. The least recently used go first; transcripts that
   * a client watches or an agent turn uses stay, and so does `keep` (the
   * transcript that a request uses now).
   */
  #evictTranscripts(keep?: string) {
    let bytes = 0
    for (const transcript of this.#transcripts.values())
      bytes += transcript.bytes
    // A dropped transcript frees its memory only at the next garbage
    // collection, so the heap does not show it yet. Count its bytes as freed,
    // and stop when the heap is back under the line.
    const heap = this.#heapUsage()
    let heapOver = heap.used - heap.limit * HEAP_HIGH
    const over = () =>
      this.#transcripts.size > MAX_TRANSCRIPTS ||
      bytes > MAX_TRANSCRIPT_BYTES ||
      heapOver > 0
    if (!over()) return
    for (const [id, transcript] of this.#transcripts) {
      if (!over()) break
      if (id === keep || this.#watched(id) || this.isBusy(id)) continue
      this.#transcripts.delete(id)
      bytes -= transcript.bytes
      heapOver -= transcript.bytes
    }
  }

  async #doc<K extends keyof Docs>(id: string, key: K): Promise<Docs[K]> {
    const docs = this.#docs.get(id) ?? {}
    this.#docs.set(id, docs)
    if (key in docs) return docs[key]
    const conversationId = conversationIdOf(id)
    const token =
      key === "live" ? LiveDoc : key === "inbox" ? InboxDoc : AgentDoc
    const value = (await this.#harness.snapshot(
      token as typeof LiveDoc,
      conversationId,
      ctx
    )) as Docs[K]
    if (!(key in docs)) docs[key] = value
    return docs[key]
  }

  // ---------------------------------------------------------------------------
  // Observation

  #observe(publication: CommitPublication) {
    for (const change of publication.changes) {
      if (change.type === "task" && isReport(change.value)) {
        const id = publicId(change.value.conversationId)
        if (!this.#metas.has(id)) continue
        const reports = this.#reports.get(id) ?? new Set<number>()
        this.#reports.set(id, reports)
        updateReports(reports, change.value)
        this.#updateWaiting(id)
      } else if (
        change.type === "submission" &&
        change.value.type === "input" &&
        change.value.status === "placed"
      ) {
        void this.#noteQueuedTurn(change.value).catch((error: unknown) =>
          console.error("[smith] could not time a queued message:", error)
        )
      } else if (change.type === "entry") {
        const entry = change.value
        const id = publicId(entry.conversationId)
        if (!this.#metas.has(id)) continue
        this.#treeItems.delete(id)
        this.#treeReads.delete(id)
        const transcript = this.#transcripts.get(id)
        if (transcript) {
          transcript.entries.push(entry)
          transcript.bytes += approximateBytes(entry)
          delete transcript.items
          this.#evictTranscripts(id)
        } else {
          this.#arrivals.get(id)?.push(entry)
        }
        this.#noteEntryTimes(id, entry)
        this.#noteEntry(id, entry)
        this.#noteToolResult(id, entry)
        this.#markDirty(id, { entries: true })
        // A changed system prompt: the Agent panel shows it.
        if (SystemEntry.is(entry))
          this.extensionStateChanged(id, SYSTEM_PROMPT_KIND)
      } else if (change.type === "document") {
        if (
          change.conversationId === undefined &&
          this.#isStateKind(change.record.kind)
        ) {
          // A store-wide document (pi-durable scope `session`): every agent may show it.
          this.#hub.push({
            type: "agent_extensions",
            agentId: "*",
            kind: change.record.kind,
          })
          continue
        }
        const id =
          change.conversationId === undefined
            ? undefined
            : publicId(change.conversationId)
        if (!id || !this.#metas.has(id)) continue
        const kind = change.record.kind
        const docs = this.#docs.get(id) ?? {}
        this.#docs.set(id, docs)
        const value = change.kind === "change" ? change.value : undefined
        if (kind === "pi.live") {
          docs.live = value as LiveState | undefined
          this.#noteRunningTools(id, docs.live)
          this.#streamTimes.observe(id, docs.live)
          this.#markDirty(id, { live: true })
        } else if (kind === "pi.inbox") {
          docs.inbox = value as InboxState | undefined
          this.#markDirty(id, { inbox: true })
        } else if (kind === "pi.agent") {
          docs.agent = value as AgentState | undefined
          this.#markDirty(id, { agent: true })
        } else if (kind === "pi.usage") {
          this.#markDirty(id, { usage: true })
        } else if (this.#isStateKind(kind)) {
          let changed = false
          for (const feature of agentFeatures()) {
            if (!feature.kinds.includes(kind)) continue
            const states = this.#featureStates.get(id) ?? new Map()
            this.#featureStates.set(id, states)
            const previous = states.get(feature.id)
            let next: unknown = value
            if (feature.observe) {
              try {
                next = feature.observe({
                  kind,
                  value,
                  previous,
                  conversationId: change.conversationId!,
                })
              } catch (error) {
                console.warn(`[smith] could not observe ${feature.id}:`, error)
                continue
              }
            }
            states.set(feature.id, next)
            changed = true
          }
          if (changed) {
            this.#updateWaiting(id)
            this.#updateNeedsInput(id)
            this.#updateJobs(id)
          }
          this.#markDirty(id, { extensions: true })
        }
      }
    }
  }

  readonly #runningTools = new Map<
    string,
    Map<string, { name: string; startedAt: number }>
  >()

  /** Note when each tool call of the current round started to run. */
  #noteRunningTools(id: string, live: LiveState | undefined) {
    const before = this.#runningTools.get(id)
    const next = new Map<string, { name: string; startedAt: number }>()
    for (const slot of live?.tools ?? []) {
      if (slot.status !== "running") continue
      next.set(
        slot.callId,
        before?.get(slot.callId) ?? { name: slot.name, startedAt: Date.now() }
      )
    }
    if (next.size > 0) this.#runningTools.set(id, next)
    else this.#runningTools.delete(id)
  }

  /** When a running tool call of an agent started, by call ID. */
  #toolStart(id: string) {
    return (callId: string) =>
      this.#runningTools.get(id)?.get(callId)?.startedAt
  }

  /** The tool calls that run now in an agent, oldest first. */
  runningTools(id: string) {
    return [...(this.#runningTools.get(id) ?? new Map()).entries()]
      .map(([callId, value]) => ({ callId, ...value }))
      .sort((left, right) => left.startedAt - right.startedAt)
  }

  /**
   * A queued message of the user that a working agent takes up starts a new
   * turn: its time counts from here, not from when the agent got to work. A
   * notice, a report or a message of another agent does not.
   */
  async #noteQueuedTurn({
    conversationId,
    id: submission,
  }: {
    conversationId: ConversationId
    id: SubmissionId
  }) {
    const id = publicId(conversationId)
    // An idle agent starts to work with it; that sets the time.
    if (!this.#metas.has(id) || !this.#busy.get(id)) return
    const at = Date.now()
    const origins = await queueOrigins(this.#harness, conversationId)
    if (origins[String(submission)]?.from === "user")
      this.#startTurnTime(id, at)
  }

  /**
   * Count the time of the turn from `at`. Clients get it at once: they do not
   * load the agent list while the shown agent works.
   */
  #startTurnTime(id: string, at = Date.now()) {
    this.#updateMeta(id, { turnStartedAt: at })
    this.#updateJobs(id)
    this.#hub.push(
      {
        type: "agent_status",
        agentId: id,
        agentKey: agentKey(id),
        agentPath: agentPath(id),
        streaming: true,
        turnStartedAt: iso(at),
      },
      { agentId: id }
    )
    this.#scheduleAgentsBroadcast()
  }

  /** Save when the parts of a new answer, or a new compaction, streamed. */
  #noteEntryTimes(id: string, entry: EntryRecord) {
    const entryId = String(entry.id)
    if (entry.kind === "pi.assistant") {
      const content = (entry.model?.[0] as { content?: unknown } | undefined)
        ?.content
      const parts = this.#streamTimes.takeAssistant(id, content)
      if (parts) this.#partTimes.set(id, entryId, { parts })
    } else if (entry.kind === "pi.compaction") {
      const compaction = this.#streamTimes.takeCompaction(id)
      if (compaction) this.#partTimes.set(id, entryId, { compaction })
    }
  }

  /** The saved times of an entry, from the conversation that wrote it. */
  #entryTimes = (entry: EntryRecord) =>
    this.#partTimes.get(publicId(entry.conversationId), String(entry.id))

  /** Keep the sidebar summary current as entries arrive. */
  #noteEntry(id: string, entry: EntryRecord) {
    if (!entryStartsItem(entry) || entry.kind === "pi.compaction") return
    const meta = this.#metas.get(id)
    if (!meta) return
    const message = entry.model?.[0] as { timestamp?: number } | undefined
    const time =
      typeof message?.timestamp === "number" ? message.timestamp : Date.now()
    const text = messageText(message as never)
    const change: Partial<AgentMeta> = {
      messageCount: meta.messageCount + 1,
      lastMessageAt: time,
      modifiedAt: Date.now(),
    }
    if (isUserInputEntry(entry)) {
      if (!isNotice(text)) change.lastUserMessageAt = time
      if (!meta.firstMessage) change.firstMessage = preview(text) || "Image"
    }
    if (text.trim()) change.lastMessagePreview = preview(text)
    this.#updateMeta(id, change, { persistAfterMs: 1500 })
  }

  /**
   * A tool call that ended no longer waits for its question: close it. A
   * browser handoff that a restart interrupts ends without an answer, and
   * its question must not stay open.
   */
  /** A tool call ended: let the features close the wait of that call. */
  #noteToolResult(id: string, entry: EntryRecord) {
    if (entry.kind !== "pi.tool-result") return
    const callId = (entry.model?.[0] as { toolCallId?: unknown } | undefined)
      ?.toolCallId
    if (typeof callId !== "string") return
    const states = this.#featureStates.get(id)
    const hooks = agentFeatures()
      .filter((feature) => feature.toolResult)
      .map((feature) => ({
        feature,
        toolResult: feature.toolResult!,
        state: states?.get(feature.id),
      }))
    // Commit after this publication, not in it.
    queueMicrotask(() => {
      for (const { feature, toolResult, state } of hooks)
        void toolResult({
          conversationId: entry.conversationId,
          callId,
          state,
          context: ctx,
        }).catch((error: unknown) =>
          console.warn(
            `[smith] could not close ${feature.id} for a tool result:`,
            error
          )
        )
    })
  }

  /** Run one lifecycle hook of every feature for an agent. */
  async #runFeatureHook(id: string, name: "idle" | "interrupt" | "archive") {
    const conversationId = conversationIdOf(id)
    const states = this.#featureStates.get(id)
    for (const feature of agentFeatures()) {
      const hook = feature[name]
      if (!hook) continue
      try {
        await hook({
          conversationId,
          state: states?.get(feature.id),
          context: ctx,
        })
      } catch (error) {
        console.warn(`[smith] could not run ${name} for ${feature.id}:`, error)
      }
    }
  }

  /** Read every feature's state and let it clean up a load without a run. */
  async #loadFeatures(
    id: string,
    conversationId: ConversationId,
    live: boolean
  ) {
    const states = new Map<string, unknown>()
    for (const feature of agentFeatures()) {
      let state: unknown
      try {
        state = await feature.read(this.#harness, conversationId, ctx)
        if (feature.onLoad)
          state = await feature.onLoad({
            conversationId,
            state,
            live,
            context: ctx,
          })
      } catch (error) {
        console.warn(`[smith] could not load ${feature.id}:`, error)
        continue
      }
      states.set(feature.id, state)
    }
    this.#featureStates.set(id, states)
  }

  /** Let a feature take a message as the answer it waits for. */
  async #answerFeatures(
    id: string,
    answer: Omit<AgentFeatureAnswer, "questionId" | "via" | "images"> & {
      questionId?: string
      via: AgentFeatureAnswer["via"]
      images: readonly AgentFeatureImage[]
    }
  ) {
    const conversationId = conversationIdOf(id)
    const states = this.#featureStates.get(id)
    for (const feature of agentFeatures()) {
      if (!feature.answer) continue
      try {
        const answered = await feature.answer({
          ...answer,
          conversationId,
          state: states?.get(feature.id),
          context: ctx,
        })
        if (answered) return true
      } catch (error) {
        console.warn(`[smith] could not answer for ${feature.id}:`, error)
      }
    }
    return false
  }

  #isStateKind(kind: string) {
    this.#stateKinds ??= new Set([...stateKinds(), ...agentFeatureKinds()])
    return this.#stateKinds.has(kind)
  }

  /** Tell clients to read an agent's Agent panel state again. */
  extensionStateChanged(id: string, kind: string) {
    this.#hub.push(
      { type: "agent_extensions", agentId: id, ...(kind ? { kind } : {}) },
      { agentId: id }
    )
  }

  /** The state that the Agent panel shows, one value for each provider. */
  async extensionState(id: string) {
    this.meta(id)
    const conversationId = conversationIdOf(id)
    const state: Record<string, unknown> = {}
    for (const provider of stateProviders()) {
      try {
        const value = await provider.read(this.#harness, conversationId, ctx)
        if (value !== undefined) state[provider.key] = value
      } catch (error) {
        console.warn(`[smith] could not read ${provider.key} state:`, error)
      }
    }
    const subagents = this.list({ parent: id })
    if (subagents.length > 0) state.subagents = subagents
    const meta = this.meta(id)
    const instructions = await this.instructionFiles(id).catch(
      (error: unknown) => {
        console.warn("[smith] could not read the instruction files:", error)
        return []
      }
    )
    if (instructions.length > 0)
      state.instructions = { cwd: meta.cwd, files: instructions }
    state.profile = meta.profile ?? "full"
    if (meta.parent || meta.worktree || meta.linearIssue) {
      state.agent = {
        ...(meta.parent && this.#metas.has(meta.parent)
          ? { parent: { id: meta.parent, title: this.#title(meta.parent) } }
          : {}),
        ...(meta.worktree ? { worktree: meta.worktree } : {}),
        ...(meta.linearIssue ? { linearIssue: meta.linearIssue } : {}),
      }
    }
    return state
  }

  /** The context files (AGENTS.md) that the agent of an agent loads. */
  async instructionFiles(id: string) {
    const files = (await this.#runtime.resources.get(this.meta(id).cwd))
      .agentsFiles
    return files.map(({ path }) => ({ path }))
  }

  /**
   * The system prompt of an agent, section by section: as the model got it,
   * or, before the first request, as the next request renders it.
   */
  async systemPrompt(id: string) {
    const meta = this.meta(id)
    const conversation = await this.conversation(id)
    const [view, agent] = await Promise.all([
      conversation.context(ctx),
      conversation.agent(ctx),
    ])
    const cwd = agent.cwd ?? meta.cwd
    const resources = await this.#runtime.resources
      .get(cwd)
      .catch((error: unknown) => {
        console.warn("[smith] could not read the prompt resources:", error)
        return undefined
      })
    const prompt = await systemPromptOf({
      cwd,
      messages: view.messages,
      agent,
      env: () => executionEnv(agent.cwd),
      read: this.#harness,
      conversationId: conversation.id,
      resources,
      agentDir: this.#runtime.agentDir,
      context: ctx,
    })
    const agentState = await this.#doc(id, "agent")
    const model = this.#model(
      agentState?.model ?? agent.model ?? this.defaultModel()
    )
    return { ...prompt, model }
  }

  /** What fills the context of an agent (`context-report.ts`). */
  async contextReport(
    id: string,
    count: (
      prompt: Awaited<ReturnType<Agents["systemPrompt"]>>
    ) => Promise<PromptTokens>
  ) {
    const conversation = await this.conversation(id)
    const [view, transcript, prompt] = await Promise.all([
      conversation.context(ctx),
      this.transcript(id),
      this.systemPrompt(id),
    ])
    return this.#contextReportOf(prompt, view, transcript.entries, count)
  }

  /** What a new agent starts with; the input is that of `previewSystemPrompt`. */
  async previewContextReport(
    input: Parameters<Agents["previewSystemPrompt"]>[0],
    count: (
      prompt: Awaited<ReturnType<Agents["systemPrompt"]>>
    ) => Promise<PromptTokens>
  ) {
    const { profile: _, ...prompt } = await this.previewSystemPrompt(input)
    return this.#contextReportOf(
      prompt,
      { entries: [], contributions: [] },
      [],
      count
    )
  }

  async #contextReportOf(
    prompt: Awaited<ReturnType<Agents["systemPrompt"]>>,
    view: Pick<Parameters<typeof contextParts>[0], "entries" | "contributions">,
    entries: readonly EntryRecord[],
    count: (
      prompt: Awaited<ReturnType<Agents["systemPrompt"]>>
    ) => Promise<PromptTokens>
  ) {
    const { model } = prompt
    const usage = this.#contextUsage(
      entries,
      model && { provider: model.provider, modelId: model.id }
    )
    const counts = await count(prompt)
    return {
      ...contextParts({
        entries: view.entries,
        contributions: view.contributions,
        isReport: isNotice,
        prompt: counts,
        promptDetails: promptDetails(prompt.sections, counts),
        total: usage?.tokens ?? null,
      }),
      /** Tools that a request sends only after the agent loads them. */
      deferredTools: prompt.deferred,
      /** The provider counted the whole; else it is an estimate too. */
      exact: usage?.tokens != null,
      ...(usage && "compactAt" in usage && usage.compactAt
        ? { compactAt: usage.compactAt }
        : {}),
      ...(model?.contextWindow ? { contextWindow: model.contextWindow } : {}),
    }
  }

  /** How the context of an agent grew, with its compactions. */
  async contextHistory(id: string, span: "recent" | "all") {
    return contextHistory((await this.transcript(id)).entries, span)
  }

  /**
   * The system prompt that a new agent in `cwd` would get, with `profile`
   * and `model` (default: the default ones). The agent is made as `create`
   * makes it, but in an empty Harness in memory, so nothing is written to
   * the database. Sections without text are left out: they need a
   * conversation.
   */
  async previewSystemPrompt(input: {
    cwd: string
    profile?: string
    model?: { provider: string; modelId: string }
  }) {
    const { cwd } = input
    const modelRef = input.model ?? this.defaultModel()
    const profile =
      input.profile && input.profile !== "full"
        ? findProfile(input.profile, this.#runtime.settings.data.profiles)
        : undefined
    if (input.profile && input.profile !== "full" && !profile)
      throw badRequest(`Unknown profile: ${input.profile}`)
    const harness = await this.#runtime.openPreviewHarness()
    try {
      const conversation = await harness.createConversation(
        {
          ownership: { kind: "ownerless" },
          agent: {
            ...(modelRef ? { model: modelRef } : {}),
            thinkingLevel: this.defaultThinkingLevel(),
            cwd,
          },
        },
        ctx
      )
      if (profile && profile.name !== "full")
        await applyProfile(conversation, this.#runtime.registry, profile, ctx)
      const agent = await conversation.agent(ctx)
      const resources = await this.#runtime.resources
        .get(cwd)
        .catch((error: unknown) => {
          console.warn("[smith] could not read the prompt resources:", error)
          return undefined
        })
      const prompt = await systemPromptOf({
        cwd,
        messages: [],
        agent,
        env: () => executionEnv(cwd),
        read: harness,
        conversationId: conversation.id,
        resources,
        agentDir: this.#runtime.agentDir,
        context: ctx,
      })
      const sections = prompt.sections.filter(
        (section) =>
          section.text.trim() !== "" &&
          section.text.trim() !== `<${section.id}>\n\n</${section.id}>`
      )
      return {
        ...prompt,
        sections,
        profile: profile?.name ?? "full",
        model: this.#model(modelRef),
      }
    } finally {
      await harness.close(ctx)
    }
  }

  /** The content of one context file that the agent of an agent loads. */
  async instructionFile(id: string, path: string) {
    const files = (await this.#runtime.resources.get(this.meta(id).cwd))
      .agentsFiles
    return files.find((file) => file.path === path)?.content
  }

  /** A feature that needs the user makes an agent need input. */
  #updateNeedsInput(id: string, notify = true) {
    const states = this.#featureStates.get(id)
    let waiting = false
    let job: { jobId: string; name: string; prompt: string } | undefined
    let question: string | undefined
    for (const feature of agentFeatures()) {
      const state = states?.get(feature.id)
      if (!feature.needsInput?.(state)) continue
      waiting = true
      question = feature.needsInputText?.(state)
      const details = feature.needsInputJob?.(state)
      // A feature that only says "needs input" hides the job details, as an
      // open question does when a job also waits.
      if (details) job = details
      else job = undefined
    }
    const before = this.#questions.get(id)
    const after = question?.trim() ? preview(question) : undefined
    if (after) this.#questions.set(id, after)
    else this.#questions.delete(id)
    const stillWaiting = waiting && this.#needsInput.has(id)
    this.setNeedsInput(id, waiting, waiting ? job : undefined, notify)
    // The next question of an agent that waited already. Without
    // `needsInput`, this event is not a new notification.
    if (stillWaiting && notify && before !== after) {
      this.#scheduleAgentsBroadcast()
      this.#hub.push(
        {
          type: "agent_status",
          agentId: id,
          agentKey: agentKey(id),
          agentPath: agentPath(id),
          question: after ?? "",
        },
        { agentId: id }
      )
    }
  }

  /**
   * Mark that the agent of an agent waits, or no longer waits, for the
   * user. `job` names a job that needs the user, for the notification.
   */
  setNeedsInput(
    id: string,
    waiting: boolean,
    job?: { jobId: string; name: string; prompt: string },
    notify = true
  ) {
    if (!this.#metas.has(id)) return
    if (waiting === this.#needsInput.has(id)) return
    if (waiting) this.#needsInput.add(id)
    else this.#needsInput.delete(id)
    if (!notify) return
    this.#scheduleAgentsBroadcast()
    this.#parentSubagentsChanged(id)
    this.#hub.push(
      {
        type: "agent_status",
        agentId: id,
        agentKey: agentKey(id),
        agentPath: agentPath(id),
        streaming: this.isBusy(id),
        needsInput: waiting,
        // An empty string: there is no question to show.
        question: this.#questions.get(id) ?? "",
        ...(waiting ? this.#lastMessage(id) : {}),
        ...(waiting && job
          ? {
              reason: "job",
              jobId: job.jobId,
              jobName: job.name,
              prompt: job.prompt,
            }
          : {}),
      },
      { agentId: id }
    )
    void this.publishStateIfWatched(id)
  }

  needsInput(id: string) {
    return this.#needsInput.has(id)
  }

  /** The start of what an agent asks the user. */
  question(id: string) {
    return this.#questions.get(id)
  }

  /**
   * The last message of an agent, for the status events that put it into
   * the inbox: clients do not read the agent list while the agent that they
   * show works.
   */
  #lastMessage(id: string) {
    const meta = this.#metas.get(id)
    return {
      ...(meta?.lastMessageAt
        ? { lastMessageAt: iso(meta.lastMessageAt) }
        : {}),
      ...(meta?.lastMessagePreview
        ? { lastMessagePreview: meta.lastMessagePreview }
        : {}),
    }
  }

  /** What an agent waits on: timers, watches, jobs and subagent reports. */
  waiting(id: string) {
    return this.#waiting.get(id)
  }

  /** Keep `#waiting` current when a feature or report changes. */
  #updateWaiting(id: string, notify = true) {
    const states = this.#featureStates.get(id)
    const parts = agentFeatures().map((feature) =>
      feature.waiting?.(states?.get(feature.id))
    )
    if (this.#reports.get(id)?.size) parts.push("subagents")
    const waiting = joinWaiting(parts)
    if (waiting === this.#waiting.get(id)) return
    if (waiting) this.#waiting.set(id, waiting)
    else this.#waiting.delete(id)
    if (!notify) return
    this.#scheduleAgentsBroadcast()
    this.#parentSubagentsChanged(id)
    this.#hub.push(
      {
        type: "agent_status",
        agentId: id,
        agentKey: agentKey(id),
        agentPath: agentPath(id),
        streaming: this.isBusy(id),
        // An empty string tells clients that it waits on nothing.
        waiting: waiting ?? "",
      },
      { agentId: id }
    )
  }

  /** The parent shows this agent in its subagents list: update it. */
  #parentSubagentsChanged(id: string) {
    const parent = this.#metas.get(id)?.parent
    if (parent && this.#metas.has(parent))
      this.extensionStateChanged(parent, "subagents")
  }

  /** Keep `#jobs` current when a feature's jobs change. */
  #updateJobs(id: string, notify = true) {
    const states = this.#featureStates.get(id)
    const turnStartedAt = this.#metas.get(id)?.turnStartedAt
    const jobs: AgentJob[] = []
    for (const feature of agentFeatures()) {
      const shown = feature.jobs?.(states?.get(feature.id), turnStartedAt)
      if (shown) jobs.push(...shown)
    }
    this.#showJobs(id, jobs.length > 0 ? jobs : undefined, notify)
  }

  /** Set the jobs that the sidebar shows for an agent, and tell clients. */
  #showJobs(id: string, shown: AgentJob[] | undefined, notify = true) {
    const before = this.#jobs.get(id)
    if (agentJobsSignature(shown) === agentJobsSignature(before)) return
    if (shown) this.#jobs.set(id, shown)
    else this.#jobs.delete(id)
    if (!notify) return
    this.#scheduleAgentsBroadcast()
    // Clients do not read the agent list while their agent works, so they
    // get the jobs in a status event too.
    this.#hub.push(
      {
        type: "agent_status",
        agentId: id,
        agentKey: agentKey(id),
        agentPath: agentPath(id),
        streaming: this.isBusy(id),
        // An empty list tells clients that the agent has no jobs to show.
        jobs: shown ?? [],
      },
      { agentId: id }
    )
  }

  list(filter: { parent?: string; project?: string }): HostAgentSummary[] {
    return [...this.#metas.entries()]
      .filter(
        ([id, meta]) =>
          this.isVisible(id) &&
          (filter.parent === undefined || meta.parent === filter.parent) &&
          (filter.project === undefined ||
            (meta.group ?? meta.cwd) === filter.project ||
            meta.cwd === filter.project)
      )
      .sort((left, right) => activity(right[1]) - activity(left[1]))
      .map(([id, meta]) => ({
        id,
        title: this.#title(id),
        cwd: meta.cwd,
        busy: this.isBusy(id),
        needsInput: this.#needsInput.has(id),
        ...(this.#waiting.has(id) ? { waiting: this.#waiting.get(id) } : {}),
        ...(this.#jobs.has(id) ? { jobs: this.#jobs.get(id) } : {}),
        unread: this.#viewers.isUnread(id),
        ...(meta.parent ? { parent: meta.parent } : {}),
        ...(meta.worktree ? { worktreeBranch: meta.worktree.branch } : {}),
        messageCount: meta.messageCount,
        ...(meta.lastMessagePreview
          ? { lastMessagePreview: meta.lastMessagePreview }
          : {}),
        ...(meta.lastMessageAt ? { lastMessageAt: meta.lastMessageAt } : {}),
      }))
  }

  /** Visible agents that `spawn_subagent` made for an agent, oldest first. */
  subagents(id: string): string[] {
    return [...this.#metas.entries()]
      .filter(
        ([subagentId, meta]) => meta.parent === id && this.isVisible(subagentId)
      )
      .sort((left, right) => left[1].createdAt - right[1].createdAt)
      .map(([subagentId]) => subagentId)
  }

  /**
   * Every agent that an agent, or one of its subagents, made: also the
   * archived ones, but not those that an edit replaced.
   */
  descendants(id: string): Array<{ id: string; title: string }> {
    const children = new Map<string, string[]>()
    for (const [agentId, meta] of this.#metas) {
      if (!meta.parent || meta.replacedBy) continue
      const siblings = children.get(meta.parent)
      if (siblings) siblings.push(agentId)
      else children.set(meta.parent, [agentId])
    }
    const found = new Set<string>()
    const add = (parent: string) => {
      for (const child of children.get(parent) ?? []) {
        if (found.has(child) || child === id) continue
        found.add(child)
        add(child)
      }
    }
    add(id)
    return [...found].map((agentId) => ({
      id: agentId,
      title: this.#title(agentId),
    }))
  }

  #markDirty(id: string, dirty: Dirty) {
    const current = this.#dirty.get(id) ?? {}
    this.#dirty.set(id, { ...current, ...dirty })
    if (this.#flushScheduled) return
    this.#flushScheduled = true
    setImmediate(() => {
      this.#flushScheduled = false
      void this.#flush()
    })
  }

  async #flush() {
    const dirty = [...this.#dirty.entries()]
    this.#dirty.clear()
    for (const [id, changes] of dirty) {
      try {
        await this.#flushAgent(id, changes)
      } catch (error) {
        console.error(`[smith] could not publish agent ${id}:`, error)
      }
    }
  }

  async #flushAgent(id: string, changes: Dirty) {
    const docs = this.#docs.get(id) ?? {}
    const busy = docs.live?.run !== undefined
    const wasBusy = this.#busy.get(id) === true
    const compacting = (docs.live?.compactions?.length ?? 0) > 0
    const wasCompacting = this.#compacting.get(id) === true
    this.#busy.set(id, busy)
    this.#compacting.set(id, compacting)

    // A turn that ended has no tool that waits for an answer.
    if (!busy && wasBusy) await this.#runFeatureHook(id, "idle")
    if (busy && !wasBusy) {
      this.#parentSubagentsChanged(id)
      this.#startTurnTime(id)
    }
    if (!busy && wasBusy) {
      this.#parentSubagentsChanged(id)
      this.#hub.push(
        {
          type: "agent_status",
          agentId: id,
          agentKey: agentKey(id),
          agentPath: agentPath(id),
          streaming: false,
        },
        { agentId: id }
      )
      this.#scheduleAgentsBroadcast()
    }
    if ((wasBusy && !busy) || (wasCompacting && !compacting && !busy)) {
      await this.#finished(id, wasBusy && !busy ? "agent" : "manual_compaction")
    }
    if (changes.entries) this.#scheduleAgentsBroadcast()
    if (changes.extensions) this.extensionStateChanged(id, "")

    if (!this.#watched(id)) return
    const structural =
      changes.entries ||
      changes.inbox ||
      changes.agent ||
      changes.usage ||
      busy !== wasBusy ||
      compacting !== wasCompacting
    const toolsChanged = changes.live && this.#toolsSignature(id, docs.live)
    if (structural || toolsChanged) {
      this.#rememberToolOutputs(id, docs.live)
      await this.publishState(id)
      return
    }
    if (changes.live) {
      const toolOperations = this.#toolUpdates(id, docs.live)
      if (!toolOperations) {
        // A tool the client does not show as running: send all of it.
        this.#rememberToolOutputs(id, docs.live)
        await this.publishState(id)
        return
      }
      const next = streamingItem(
        docs.live,
        this.#toolStart(id),
        this.#streamTimes.streaming(id)
      )
      const previous = this.#streaming.get(id)
      if (!next && previous) {
        this.#rememberToolOutputs(id, docs.live)
        await this.publishState(id)
        return
      }
      const operations: DeltaOperation[] = next
        ? streamingDelta(previous, next)
        : []
      if (next) this.#streaming.set(id, next)
      operations.push(...toolOperations)
      this.#rememberToolOutputs(id, docs.live)
      if (operations.length === 0) return
      this.#hub.push(
        { type: "conversation_delta", agentId: id, operations },
        { agentId: id }
      )
    }
  }

  readonly #toolSignatures = new Map<string, string>()

  /**
   * Whether the tool round changed other than in running output: a slot came
   * or went, or its status, result entry, or details presence changed.
   */
  #toolsSignature(id: string, live: LiveState | undefined) {
    const signature = JSON.stringify(
      (live?.tools ?? []).map((slot) => [
        slot.callId,
        slot.status,
        slot.details === undefined ? 0 : 1,
        slot.entry ?? 0,
      ])
    )
    const changed = this.#toolSignatures.get(id) !== signature
    this.#toolSignatures.set(id, signature)
    return changed
  }

  /** The running output and details of each tool slot, as last sent to clients. */
  readonly #toolOutputs = new Map<
    string,
    Map<string, { output: string; details: string | undefined }>
  >()

  #rememberToolOutputs(id: string, live: LiveState | undefined) {
    const slots = live?.tools ?? []
    if (slots.length === 0) {
      this.#toolOutputs.delete(id)
      return
    }
    this.#toolOutputs.set(
      id,
      new Map(
        slots.map((slot) => [
          slot.callId,
          {
            output: slot.output ?? "",
            details:
              slot.details === undefined
                ? undefined
                : JSON.stringify(slot.details),
          },
        ])
      )
    )
  }

  /**
   * `updateTool` operations for the slots whose running output or details
   * changed since the last send, or undefined when one of them is not a
   * running tool block in the items: then only a full state is right.
   */
  #toolUpdates(
    id: string,
    live: LiveState | undefined
  ): ToolUpdateOperation[] | undefined {
    const slots = live?.tools ?? []
    if (slots.length === 0) return []
    const sent = this.#toolOutputs.get(id)
    const changed = slots.filter((slot) => {
      const before = sent?.get(slot.callId)
      const details =
        slot.details === undefined ? undefined : JSON.stringify(slot.details)
      return (
        !before ||
        before.output !== (slot.output ?? "") ||
        before.details !== details
      )
    })
    if (changed.length === 0) return []
    const items = this.#transcripts.get(id)?.items
    if (!items) return undefined
    const running = runningToolCalls(items)
    if (changed.some((slot) => !running.has(slot.callId))) return undefined
    return changed.map((slot) => {
      const before = sent?.get(slot.callId)
      const details =
        slot.details === undefined ? undefined : JSON.stringify(slot.details)
      return {
        op: "updateTool",
        callId: slot.callId,
        output: slot.output ?? "",
        ...(slot.details !== undefined && before?.details !== details
          ? { details: slot.details }
          : {}),
        running: true,
      }
    })
  }

  async #finished(id: string, reason: "agent" | "manual_compaction") {
    if (!this.#waiting.has(id)) this.#viewers.markDone(id)
    const meta = this.#metas.get(id)
    const transcript = this.#transcripts.get(id)
    const lastAssistant = transcript?.entries.findLast(
      (entry) => entry.kind === "pi.assistant"
    )
    const stopReason = (
      lastAssistant?.model?.[0] as { stopReason?: string } | undefined
    )?.stopReason
    this.#persistMetaNow(id)
    this.#hub.push(
      {
        type: "agent_done",
        id: `done:${id}:${this.#hub.currentSequence + 1}`,
        agentId: id,
        agentKey: agentKey(id),
        agentPath: agentPath(id),
        cwd: meta?.cwd,
        title: this.#title(id),
        reason,
        outcome: stopReason === "error" ? "error" : "success",
        completedAt: new Date().toISOString(),
        ...(meta?.parent ? { parent: meta.parent } : {}),
        // This turn ended, but the agent will continue when a wait ends.
        ...(this.#waiting.has(id) ? { waiting: this.#waiting.get(id) } : {}),
      },
      { agentId: id }
    )
    this.#scheduleAgentsBroadcast()
  }

  #scheduleAgentsBroadcast() {
    if (this.#agentsTimer) return
    this.#agentsTimer = setTimeout(() => {
      this.#agentsTimer = undefined
      this.#hub.push(this.agentsPayload({ unread: this.#viewers.unread() }))
    }, 200)
  }

  // ---------------------------------------------------------------------------
  // Metadata

  #updateMeta(
    id: string,
    change: Partial<AgentMeta>,
    options: { persistAfterMs?: number } = {}
  ) {
    const meta = this.#metas.get(id)
    if (!meta) return
    const next: AgentMeta = { ...meta, ...change }
    for (const [key, value] of Object.entries(change)) {
      if (value === undefined) delete (next as Record<string, unknown>)[key]
    }
    this.#metas.set(id, next)
    const delay = options.persistAfterMs ?? 0
    const pending = this.#metaWrites.get(id)
    if (pending) clearTimeout(pending)
    const timer = setTimeout(() => {
      this.#metaWrites.delete(id)
      void this.#writeMeta(id)
    }, delay)
    this.#metaWrites.set(id, timer)
  }

  #persistMetaNow(id: string) {
    const pending = this.#metaWrites.get(id)
    if (!pending) return
    clearTimeout(pending)
    this.#metaWrites.delete(id)
    void this.#writeMeta(id)
  }

  async #writeMeta(id: string) {
    const meta = this.#metas.get(id)
    if (!meta) return
    const conversationId = conversationIdOf(id)
    try {
      await this.#harness.commit(async (tx) => {
        const draft = (await tx.doc(
          AgentMetaDoc,
          conversationId
        )) as unknown as Record<string, unknown>
        for (const key of Object.keys(draft)) {
          if (!(key in meta)) delete draft[key]
        }
        Object.assign(draft, JSON.parse(JSON.stringify(meta)))
      }, ctx)
    } catch (error) {
      console.error(`[smith] could not save agent ${id}:`, error)
    }
  }

  /** Save every pending metadata change, for shutdown. */
  async flushMeta() {
    this.#partTimes.flush()
    const ids = [...this.#metaWrites.keys()]
    for (const id of ids) {
      clearTimeout(this.#metaWrites.get(id))
      this.#metaWrites.delete(id)
    }
    await Promise.all(ids.map((id) => this.#writeMeta(id)))
  }

  #title(id: string) {
    const meta = this.#metas.get(id)
    return meta?.name?.trim() || meta?.firstMessage?.trim() || "New agent"
  }

  // ---------------------------------------------------------------------------
  // Lists

  summary(id: string, unread: Set<string>): AgentListEntry {
    const meta = this.meta(id)
    return {
      path: agentPath(id),
      id,
      cwd: meta.cwd,
      ...(meta.name ? { name: meta.name } : {}),
      title: this.#title(id),
      modified: iso(meta.modifiedAt) ?? new Date(0).toISOString(),
      ...(meta.lastUserMessageAt
        ? { lastUserMessageAt: iso(meta.lastUserMessageAt) }
        : {}),
      ...(meta.lastMessageAt ? { lastMessageAt: iso(meta.lastMessageAt) } : {}),
      ...(meta.lastMessagePreview
        ? { lastMessagePreview: meta.lastMessagePreview }
        : {}),
      messageCount: meta.messageCount,
      streaming: this.isBusy(id),
      // While the agent works: when the run started (the sidebar counts up).
      ...(this.isBusy(id) && meta.turnStartedAt
        ? { turnStartedAt: iso(meta.turnStartedAt) }
        : {}),
      unread: unread.has(id),
      ...(meta.parent ? { parent: meta.parent } : {}),
      ...(meta.worktree ? { worktreeBranch: meta.worktree.branch } : {}),
      ...(meta.linearIssue ? { linearIssue: meta.linearIssue.identifier } : {}),
      ...(this.#needsInput.has(id) ? { needsInput: true } : {}),
      ...(this.#questions.has(id) ? { question: this.#questions.get(id) } : {}),
      ...(this.#waiting.has(id) ? { waiting: this.#waiting.get(id) } : {}),
      ...(this.#jobs.has(id) ? { jobs: this.#jobs.get(id) } : {}),
    }
  }

  /** The sidebar project of an agent. */
  projectOf(id: string) {
    const meta = this.meta(id)
    return meta.group ?? meta.cwd
  }

  /** Visible agents of a project, most recently active first. */
  projectAgents(project: string): string[] {
    return [...this.#metas.entries()]
      .filter(
        ([id, meta]) =>
          (meta.group ?? meta.cwd) === project && this.isVisible(id)
      )
      .sort((left, right) => activity(right[1]) - activity(left[1]))
      .map(([id]) => id)
  }

  /** Archived agents with a running job, by sidebar project. */
  archivedJobAgentCounts() {
    const counts = new Map<string, number>()
    for (const [id, meta] of this.#metas) {
      if (!meta.archived || meta.replacedBy) continue
      if (!this.#jobs.get(id)?.some((job) => job.state !== "failed")) continue
      const project = meta.group ?? meta.cwd
      counts.set(project, (counts.get(project) ?? 0) + 1)
    }
    return counts
  }

  projects(): string[] {
    const projects = new Set<string>()
    for (const [id, meta] of this.#metas)
      if (this.isVisible(id)) projects.add(meta.group ?? meta.cwd)
    return [...projects].sort()
  }

  #revision(project: string, ids: string[], unread: Set<string>) {
    return fnv1a([
      project,
      ...ids.flatMap((id) => {
        const meta = this.#metas.get(id)!
        return [
          id,
          String(meta.modifiedAt),
          meta.name ?? "",
          String(meta.messageCount),
          this.isBusy(id) ? "1" : "0",
          unread.has(id) ? "1" : "0",
          this.#needsInput.has(id) ? "1" : "0",
          this.#questions.get(id) ?? "",
          this.#waiting.get(id) ?? "",
          agentJobsSignature(this.#jobs.get(id)),
        ]
      }),
    ])
  }

  projectIndex(project: string, unread: Set<string>) {
    const ids = this.projectAgents(project)
    return {
      project,
      totalCount: ids.length,
      revision: this.#revision(project, ids, unread),
      agents: ids.map((id) => this.summary(id, unread)),
    }
  }

  agentsPayload(options: {
    activeAgentId?: string
    projects?: string[]
    unread?: Set<string>
  }) {
    const unread = options.unread ?? new Set<string>()
    const projects = this.projects()
    const archivedJobs = this.archivedJobAgentCounts()
    const indexProjects = new Set(options.projects ?? [])
    if (options.activeAgentId && this.#metas.has(options.activeAgentId)) {
      indexProjects.add(this.projectOf(options.activeAgentId))
    }
    const projectIndexes: Record<
      string,
      ReturnType<Agents["projectIndex"]>
    > = {}
    for (const project of indexProjects)
      projectIndexes[project] = this.projectIndex(project, unread)
    return {
      type: "agents",
      projects,
      projectStates: projects.map((path) => {
        const ids = this.projectAgents(path)
        const archivedJobAgents = archivedJobs.get(path)
        return {
          path,
          totalCount: ids.length,
          revision: this.#revision(path, ids, unread),
          ...(archivedJobAgents ? { archivedJobAgents } : {}),
        }
      }),
      projectIndexes,
      ...(options.activeAgentId && this.#metas.has(options.activeAgentId)
        ? {
            activeAgentPath: agentPath(options.activeAgentId),
            activeAgentId: options.activeAgentId,
            activeAgentKey: agentKey(options.activeAgentId),
          }
        : {}),
    }
  }

  // ---------------------------------------------------------------------------
  // Models

  availableModels(): ModelOption[] {
    return this.#runtime.models.getAvailableSnapshot().map((model) => ({
      id: model.id,
      provider: model.provider,
      name: model.name,
      reasoning: model.reasoning,
    }))
  }

  defaultModel(): { provider: string; modelId: string } | undefined {
    const settings = this.#runtime.piSettings()
    const available = this.#runtime.models.getAvailableSnapshot()
    const provider = settings.getDefaultProvider()
    const modelId = settings.getDefaultModel()
    const preferred = available.find(
      (model) => model.provider === provider && model.id === modelId
    )
    const fallback =
      preferred ??
      available.find((model) => model.provider === provider) ??
      available[0]
    return fallback
      ? { provider: fallback.provider, modelId: fallback.id }
      : undefined
  }

  defaultThinkingLevel(): ModelThinkingLevel {
    const level = this.#runtime.piSettings().getDefaultThinkingLevel()
    return (level as ModelThinkingLevel | undefined) ?? "medium"
  }

  #model(
    ref: { provider: string; modelId: string } | undefined
  ): Model<Api> | undefined {
    return ref
      ? this.#runtime.models.getModel(ref.provider, ref.modelId)
      : undefined
  }

  #modelOption(
    ref: { provider: string; modelId: string } | undefined
  ): ModelOption | undefined {
    if (!ref) return undefined
    const model = this.#model(ref)
    return {
      id: ref.modelId,
      provider: ref.provider,
      ...(model ? { name: model.name, reasoning: model.reasoning } : {}),
    }
  }

  thinkingLevels(
    ref: { provider: string; modelId: string } | undefined
  ): string[] {
    const model = this.#model(ref)
    if (!model) return ALL_THINKING_LEVELS.filter((level) => level !== "max")
    return getSupportedThinkingLevels(model)
  }

  validateThinkingLevel(level: string) {
    if (!ALL_THINKING_LEVELS.includes(level as ModelThinkingLevel)) {
      throw badRequest(`Invalid thinking level: ${level}`)
    }
    return level as ModelThinkingLevel
  }

  // ---------------------------------------------------------------------------
  // State sync

  async #skills(cwd: string) {
    try {
      const skills = (await this.#runtime.resources.get(cwd)).skills
      return skills.map((skill) => ({
        name: skill.name,
        ...(skill.description ? { description: skill.description } : {}),
        ...(skill.sourceInfo?.scope
          ? { scope: String(skill.sourceInfo.scope) }
          : {}),
        ...(skill.sourceInfo?.source
          ? { source: skill.sourceInfo.source }
          : {}),
      }))
    } catch {
      return []
    }
  }

  #contextUsage(
    entries: readonly EntryRecord[],
    ref: { provider: string; modelId: string } | undefined
  ) {
    const model = this.#model(ref)
    const contextWindow = model?.contextWindow
    let tokens: number | null = null
    for (let index = entries.length - 1; index >= 0; index -= 1) {
      const entry = entries[index]!
      if (entry.kind === "pi.compaction" || entry.kind === "pi.reset") break
      if (entry.kind !== "pi.assistant") continue
      const usage = (entry.model?.[0] as { usage?: UsageLike } | undefined)
        ?.usage
      const value = contextTokens(usage)
      if (value) {
        tokens = value
        break
      }
    }
    let compactions = 0
    for (const entry of entries) {
      if (entry.kind === "pi.compaction") compactions += 1
    }
    if (!contextWindow)
      return tokens === null && compactions === 0
        ? undefined
        : { tokens, percent: null, compactions }
    const levels =
      ref &&
      compactionLevels(this.#runtime.compactionPolicy(ref), contextWindow)
    return {
      tokens,
      contextWindow,
      compactions,
      ...levels,
      percent:
        tokens === null ? null : Math.min(100, (tokens / contextWindow) * 100),
    }
  }

  /**
   * The committed items. The builder adds the entries that arrived since the
   * last call, so a long history is not built again for each new entry.
   */
  async #committedItems(id: string) {
    const transcript = await this.transcript(id)
    if (!transcript.items) {
      const builder = (transcript.builder ??= new ItemsBuilder(
        id,
        this.#entryTimes
      ))
      builder.add(transcript.entries, builder.entryCount)
      transcript.items = builder.items()
    }
    return transcript.items
  }

  /**
   * The committed items from `start` to `end` (`range` picks them from the
   * total; default all) with the current tool round applied, and the
   * in-flight answer. Only the picked items get the tool round: a page of a
   * long history does not copy all of it.
   */
  async items(
    id: string,
    range: (total: number) => { start: number; end: number } = (total) => ({
      start: 0,
      end: total,
    })
  ) {
    const all = await this.#committedItems(id)
    const total = all.length
    const { start, end } = range(total)
    const live = await this.#doc(id, "live")
    const busy = live?.run !== undefined
    const toolStart = this.#toolStart(id)
    const lastAssistant = all.findLast((item) => item.kind === "assistant")
    const withTools = applyLiveTools(
      all.slice(start, end),
      live,
      busy,
      toolStart,
      lastAssistant
    )
    const streaming = streamingItem(
      live,
      toolStart,
      this.#streamTimes.streaming(id)
    )
    this.#streaming.set(id, streaming)
    return { committed: withTools, start, end, total, streaming }
  }

  async stateSync(id: string, options: EditorContent = {}) {
    const meta = this.meta(id)
    const transcript = await this.transcript(id)
    const {
      committed: items,
      start: offset,
      total,
      streaming,
    } = await this.items(id, (count) => ({
      start: Math.max(0, count - INITIAL_HISTORY_ITEMS),
      end: count,
    }))
    const live = await this.#doc(id, "live")
    const inbox = await this.#doc(id, "inbox")
    const agentState = await this.#doc(id, "agent")
    const busy = live?.run !== undefined
    if (streaming) items.push(streaming)
    const modelRef = agentState?.model ?? this.defaultModel()
    const contextUsage = this.#contextUsage(transcript.entries, modelRef)
    // While it compacts: when the compaction started (the client counts up).
    const compactionStartedAt =
      (live?.compactions?.length ?? 0) > 0
        ? this.#streamTimes.compactionStartedAt(id)
        : undefined
    return {
      type: "state_sync",
      agentKey: agentKey(id),
      agentId: id,
      agentFile: agentPath(id),
      ...(meta.name ? { agentName: meta.name } : {}),
      ...(meta.parent && this.#metas.has(meta.parent)
        ? {
            parentAgent: { id: meta.parent, title: this.#title(meta.parent) },
          }
        : {}),
      ...(meta.worktree ? { worktree: meta.worktree } : {}),
      ...(meta.archived ? { archived: true } : {}),
      firstMessage: meta.firstMessage,
      cwd: meta.cwd,
      project: meta.group ?? meta.cwd,
      modified: iso(meta.modifiedAt),
      draft: false,
      streaming: busy,
      compacting: (live?.compactions?.length ?? 0) > 0,
      ...(compactionStartedAt !== undefined ? { compactionStartedAt } : {}),
      pendingUserMessages: [
        ...(await this.#heldItems(id)).map(heldMessage),
        ...(inbox?.items ?? []).flatMap((item) => inboxMessage(item) ?? []),
      ],
      items,
      historyOffset: offset,
      historyTotalCount: total,
      hideThinkingBlock: this.#runtime.settings.data.hideThinkingBlock,
      ...(modelRef ? { model: this.#modelOption(modelRef) } : {}),
      thinkingLevel: agentState?.thinkingLevel ?? this.defaultThinkingLevel(),
      availableThinkingLevels: this.thinkingLevels(modelRef),
      availableSkills: await this.#skills(meta.cwd),
      availableModels: this.availableModels(),
      ...(contextUsage ? { contextUsage } : {}),
      uiState: {
        statuses: {},
        ...(options.editorText !== undefined
          ? { editorText: options.editorText }
          : {}),
        ...(options.editorImages !== undefined
          ? { editorImages: options.editorImages }
          : {}),
        ...(busy
          ? {
              workingMessage:
                retryMessage(live) ??
                (this.#needsInput.has(id)
                  ? "Waiting for your answer…"
                  : "Working…"),
            }
          : {}),
      },
    }
  }

  async draftStateSync(draft: DraftSelection) {
    const modelRef = draft.model ?? this.defaultModel()
    return {
      type: "state_sync",
      agentKey: draft.agentKey,
      cwd: draft.cwd,
      draft: true,
      streaming: false,
      compacting: false,
      pendingUserMessages: [],
      items: [],
      historyOffset: 0,
      historyTotalCount: 0,
      hideThinkingBlock: this.#runtime.settings.data.hideThinkingBlock,
      ...(modelRef ? { model: this.#modelOption(modelRef) } : {}),
      thinkingLevel: draft.thinkingLevel ?? this.defaultThinkingLevel(),
      availableThinkingLevels: this.thinkingLevels(modelRef),
      availableSkills: await this.#skills(draft.cwd),
      availableModels: this.availableModels(),
      firstMessage: "",
      uiState: { statuses: {} },
    }
  }

  /**
   * Tell the clients that write a new agent about new defaults. A draft with
   * its own model or thinking level keeps it.
   */
  publishDraftDefaults(
    drafts: ReadonlyArray<{ contextId: string; draft: DraftSelection }>
  ) {
    for (const { contextId, draft } of drafts) {
      const modelRef = draft.model ?? this.defaultModel()
      this.#hub.push(
        {
          type: "state_sync",
          agentKey: draft.agentKey,
          cwd: draft.cwd,
          draft: true,
          ...(modelRef ? { model: this.#modelOption(modelRef) } : {}),
          thinkingLevel: draft.thinkingLevel ?? this.defaultThinkingLevel(),
          availableThinkingLevels: this.thinkingLevels(modelRef),
          availableModels: this.availableModels(),
        },
        { contextId }
      )
    }
  }

  /** Send the agent's state to the clients that show it. */
  async publishState(id: string, options: EditorContent = {}) {
    if (!this.#metas.has(id)) return
    this.#hub.push(await this.stateSync(id, options), { agentId: id })
  }

  /**
   * A page of the committed items. With `after`, the page starts at that
   * index and goes forward (a jump to the first message loads it). Else it
   * ends before `before` (or at the end) and goes back.
   */
  async history(
    id: string,
    page: { before?: number; after?: number },
    limit: number
  ) {
    const {
      committed,
      start: offset,
      end,
      total,
    } = await this.items(id, (total) => {
      if (page.after !== undefined) {
        const start = Math.min(Math.max(0, Math.floor(page.after)), total)
        return { start, end: Math.min(start + limit, total) }
      }
      const end = Math.min(Math.max(0, page.before ?? total), total)
      return { start: Math.max(0, end - limit), end }
    })
    return {
      ok: true,
      offset,
      end,
      limit,
      totalCount: total,
      hasMoreBefore: offset > 0,
      hasMoreAfter: end < total,
      items: committed,
    }
  }

  // ---------------------------------------------------------------------------
  // Creation and prompts

  async create(cwd: string, options: HostCreateOptions = {}) {
    const model = options.model ?? this.defaultModel()
    if (!model)
      throw badRequest("No model is available. Sign in to a provider first.")
    const thinkingLevel = options.thinkingLevel
      ? this.validateThinkingLevel(options.thinkingLevel)
      : this.defaultThinkingLevel()
    const now = Date.now()
    const parent = options.parent ? this.#metas.get(options.parent) : undefined
    const meta: AgentMeta = {
      cwd,
      createdAt: now,
      modifiedAt: now,
      firstMessage: "",
      messageCount: 0,
      ...(options.name
        ? { name: options.name.slice(0, 48), nameSource: "user" as const }
        : {}),
      ...(options.parent
        ? { parent: options.parent, depth: (parent?.depth ?? 0) + 1 }
        : {}),
      ...(options.spawnedByCall
        ? { spawnedByCall: options.spawnedByCall }
        : {}),
      ...(options.profile ? { profile: options.profile } : {}),
      ...(options.limits ? { limits: options.limits } : {}),
      ...(options.group && options.group !== cwd
        ? { group: options.group }
        : {}),
      ...(options.worktree ? { worktree: options.worktree } : {}),
      ...(options.linearIssue ? { linearIssue: options.linearIssue } : {}),
    }
    const conversation = await this.#harness.createConversation(
      {
        ownership: { kind: "ownerless" },
        agent: { model, thinkingLevel, cwd },
        init: async (tx, conversationId) => {
          Object.assign(await tx.doc(AgentMetaDoc, conversationId), meta)
        },
      },
      ctx
    )
    const id = publicId(conversation.id)
    meta.family = id
    this.#metas.set(id, meta)
    this.#docs.set(id, {})
    this.#transcripts.set(id, { entries: [], bytes: 0 })
    this.#updateMeta(id, { family: id })
    if (options.parent || (options.profile && options.profile !== "full")) {
      const profile = findProfile(
        options.profile,
        this.#runtime.settings.data.profiles
      )
      await applyProfile(
        conversation,
        this.#runtime.registry,
        profile?.name === "full" ? undefined : profile,
        ctx,
        this.#toolOptions(meta)
      )
    }
    this.#scheduleAgentsBroadcast()
    if (options.parent) this.extensionStateChanged(options.parent, "subagents")
    return id
  }

  /** Remove the worktree that an agent made. The agent keeps its history. */
  async removeWorktree(id: string, force: boolean) {
    const meta = this.meta(id)
    if (!meta.worktree) return false
    if (this.isBusy(id)) throw badRequest("Wait for the agent to finish first.")
    // Another agent, for example a reviewer, can work in the same worktree.
    const { path } = meta.worktree
    const other = [...this.#metas].find(
      ([otherId, { cwd }]) =>
        (cwd === path || cwd.startsWith(`${path}/`)) && this.isBusy(otherId)
    )
    if (other)
      throw badRequest(`"${this.#title(other[0])}" works in this worktree.`)
    try {
      await removeWorktree(meta.worktree, { force })
    } catch (error) {
      throw conflict(error instanceof Error ? error.message : String(error))
    }
    return true
  }

  /**
   * Load the deferred tools that an agent from before deferred tools used,
   * so they stay offered (see `deferred.ts`). One check for each
   * agent in this process; a used tool is loaded, so later checks find
   * nothing.
   */
  async #loadUsedTools(id: string, conversation: Conversation) {
    if (this.#usedToolsLoaded.has(id)) return
    this.#usedToolsLoaded.add(id)
    try {
      await loadUsedDeferredTools(conversation, ctx)
    } catch (error) {
      console.warn("[smith] could not load the used deferred tools:", error)
    }
  }

  async prompt(
    id: string,
    input: {
      message: string
      images: PromptImageInput[]
      streamingBehavior?: "steer" | "followUp"
      thinkingLevel?: string
      requestId?: string
      /** Who sends it, for the queue (see `QueueOrigin`); default the user. */
      from?: string
      /**
       * A message from another agent (`agents send`): it answers an open
       * `ask_user` question also as a follow-up.
       */
      fromAgent?: boolean
      /**
       * For a queue that Smith holds. `resume`: the next message of the user
       * starts a paused queue. `wait`: the user edits the queue, so a
       * follow-up waits in it. Without it, the held prompts stay held and
       * this one goes its way: only the user starts the queue.
       */
      heldQueue?: "resume" | "wait"
    }
  ) {
    const meta = this.meta(id)
    if (meta.archived) throw badRequest("This agent was archived")
    const conversation = await this.conversation(id)
    if (input.thinkingLevel) {
      const level = this.validateThinkingLevel(input.thinkingLevel)
      const agentState = await this.#doc(id, "agent")
      if (agentState?.thinkingLevel !== level)
        await conversation.configure({ thinkingLevel: level }, ctx)
    }
    const resources = await this.#runtime.resources.get(meta.cwd)
    const expanded = expandPromptTemplate(
      expandSkillCommand(input.message, resources.skills),
      resources.prompts
    )
    const busy = this.isBusy(id)
    // A steer answers an open question, with its images. The answer reaches
    // the model as the result of ask_user, so it is not sent again as a
    // message. A follow-up of the user waits for the turn to end, so it does
    // not answer the question. A message from another agent (`agents send`)
    // answers it in both modes: in the queue, it would wait behind the
    // question until the user answers.
    const fromAgent = Boolean(input.fromAgent)
    if (
      busy &&
      (fromAgent || input.streamingBehavior !== "followUp") &&
      this.#needsInput.has(id) &&
      expanded.trim()
    ) {
      const answered = await this.#answerFeatures(id, {
        value: expanded.trim(),
        via: fromAgent ? "agent" : "chat",
        images: await promptImages(input.images, this.#runtime.originals),
      })
      if (answered) {
        if (!fromAgent) this.#startTurnTime(id)
        return { queued: false, pendingId: undefined, answered: true }
      }
    }
    // An idle agent has no tool that waits for an answer: the open
    // questions are left over, so the new prompt closes them.
    if (!busy) await this.#runFeatureHook(id, "idle")
    if (input.heldQueue && this.isBusy(id)) {
      const held = await this.#heldItems(id)
      // The held prompts go ahead of the new one.
      if (held.length > 0 && input.heldQueue === "resume")
        await this.requeue(id)
      else if (held.length > 0 && input.streamingBehavior === "followUp")
        return {
          queued: true,
          pendingId: await this.#addHeld(id, {
            content: await userContent(
              expanded,
              input.images,
              this.#runtime.originals
            ),
            requestId: input.requestId,
            from: input.from ?? "user",
          }),
        }
    }
    await this.#loadUsedTools(id, conversation)
    const submission = await conversation.submit(
      {
        type: "input",
        content: await userContent(
          expanded,
          input.images,
          this.#runtime.originals
        ),
        whenBusy: input.streamingBehavior ?? (busy ? "steer" : "followUp"),
        ...(input.requestId ? { requestId: input.requestId } : {}),
      },
      ctx
    )
    const record = await submission.status(ctx)
    const queued = record.status === "queued"
    if (queued)
      await recordQueueOrigin(
        this.#harness,
        conversationIdOf(id),
        submission.id,
        {
          from: input.from ?? "user",
          at: Date.now(),
        }
      )
    // The agent took it up before its sender was saved.
    if (
      busy &&
      (input.from ?? "user") === "user" &&
      (await submission.status(ctx)).status !== "queued" &&
      this.#busy.get(id)
    )
      this.#startTurnTime(id)
    if (!meta.name) this.#autoName(id, input.message, input.images.length)
    return {
      queued,
      pendingId: queued ? `pending:${submission.id}` : undefined,
    }
  }

  /** Name an unnamed agent from its first prompt: a heuristic now, the model's name soon. */
  #autoName(id: string, text: string, imageCount: number) {
    const heuristic = heuristicAgentName(text, imageCount)
    if (heuristic) {
      this.#updateMeta(id, { name: heuristic, nameSource: "auto" })
      this.#scheduleAgentsBroadcast()
      void this.publishStateIfWatched(id)
    }
    if (this.#naming.has(id)) return
    this.#naming.add(id)
    void this.#refineName(id, text, imageCount)
      .catch((error: unknown) => {
        this.#hub.push(
          {
            type: "auto_agent_naming_error",
            agentId: id,
            cwd: this.#metas.get(id)?.cwd,
            promptPreview: preview(text),
            imageCount,
            refinementReason: `${error instanceof Error ? error.message : String(error)}. Kept the current title.`,
          },
          { agentId: id }
        )
      })
      .finally(() => this.#naming.delete(id))
  }

  async #refineName(id: string, text: string, imageCount: number) {
    const agentState = await this.#doc(id, "agent")
    const model = this.#model(agentState?.model ?? this.defaultModel())
    if (!model) throw new Error("No model selected")
    const name = await generateAgentName(this.#runtime.models, model, {
      text,
      imageCount,
      cwd: this.meta(id).cwd,
    })
    const meta = this.#metas.get(id)
    if (!meta || (meta.name && meta.nameSource === "user")) return
    this.#updateMeta(id, { name, nameSource: "auto" })
    this.#scheduleAgentsBroadcast()
    await this.publishStateIfWatched(id)
  }

  async publishStateIfWatched(id: string) {
    if (this.#watched(id)) await this.publishState(id)
  }

  /** Publish the state of every watched agent, after a setting changed. */
  async publishWatchedStates() {
    for (const id of this.#watchers.keys()) await this.publishState(id)
  }

  async abort(id: string) {
    // Pause the queue: hold the queued prompts before the abort withdraws them.
    const withdrawn = await this.#withdrawInbox(id)
    if (withdrawn.length > 0)
      await this.#setHeld(id, [...(await this.#heldItems(id)), ...withdrawn])
    await this.#runFeatureHook(id, "interrupt")
    const conversation = await this.conversation(id)
    const done = conversation.abort(ctx)
    await Promise.race([
      done,
      new Promise((resolve) => setTimeout(resolve, 5000)),
    ])
  }

  /** Answer an open `ask_user` question from the web client. */
  async answer(
    id: string,
    questionId: string | undefined,
    value: unknown,
    images: PromptImageInput[] = []
  ) {
    this.meta(id)
    const answered = await this.#answerFeatures(id, {
      ...(questionId !== undefined ? { questionId } : {}),
      value,
      via: "ui",
      images: await promptImages(images, this.#runtime.originals),
    })
    if (!answered) throw conflict("The question is already closed")
  }

  profiles() {
    return allProfiles(this.#runtime.settings.data.profiles)
  }

  /** Give an agent a tool profile; `full` clears it. */
  async setProfile(id: string, name: string) {
    this.meta(id)
    const profile = findProfile(name, this.#runtime.settings.data.profiles)
    if (!profile) throw badRequest(`Unknown profile: ${name}`)
    const conversation = await this.conversation(id)
    await applyProfile(
      conversation,
      this.#runtime.registry,
      profile.name === "full" ? undefined : profile,
      ctx,
      this.#toolOptions(this.meta(id))
    )
    this.#updateMeta(id, {
      profile: profile.name === "full" ? undefined : profile.name,
    })
    this.extensionStateChanged(id, "profile")
    void this.publishStateIfWatched(id)
    return profile.name
  }

  /** Give tools to an agent or take them away, and apply its profile again. */
  async changeLimits(
    id: string,
    change: { add?: string[]; remove?: string[] }
  ): Promise<ToolLimits> {
    const meta = this.meta(id)
    const add = new Set(meta.limits?.add ?? [])
    const remove = new Set(meta.limits?.remove ?? [])
    for (const name of change.add ?? []) {
      add.add(name)
      remove.delete(name)
    }
    for (const name of change.remove ?? []) {
      remove.add(name)
      add.delete(name)
    }
    const limits: ToolLimits = {
      ...(add.size > 0 ? { add: [...add] } : {}),
      ...(remove.size > 0 ? { remove: [...remove] } : {}),
      ...(meta.limits?.denyCommands
        ? { denyCommands: meta.limits.denyCommands }
        : {}),
    }
    this.#updateMeta(id, { limits })
    const profile = findProfile(
      meta.profile,
      this.#runtime.settings.data.profiles
    )
    await applyProfile(
      await this.conversation(id),
      this.#runtime.registry,
      profile?.name === "full" ? undefined : profile,
      ctx,
      this.#toolOptions({ ...meta, limits })
    )
    this.extensionStateChanged(id, "profile")
    return limits
  }

  /** The subagent limits of an agent, for `applyProfile`. */
  #toolOptions(meta: AgentMeta) {
    return {
      ...(meta.parent ? { subagent: { parent: meta.parent } } : {}),
      ...(meta.limits ? { limits: meta.limits } : {}),
    }
  }

  /**
   * Put a message from another agent in the follow-up queue, after the
   * user's queued prompts. It never steers. A paused queue holds it with the
   * user's prompts, so it keeps its place.
   */
  async followUp(
    id: string,
    message: string,
    requestId: string,
    from = "smith"
  ) {
    const target = this.current(id) ?? id
    const meta = this.meta(target)
    if (meta.archived) return
    const held = await this.#heldItems(target)
    if (held.length > 0) {
      await this.#addHeld(target, {
        content: await userContent(message, []),
        requestId,
        from,
      })
      return
    }
    const conversation = await this.conversation(target)
    await this.#loadUsedTools(target, conversation)
    const submission = await conversation.submit(
      {
        type: "input",
        content: await userContent(message, []),
        whenBusy: "followUp",
        requestId,
      },
      ctx
    )
    if ((await submission.status(ctx)).status === "queued")
      await recordQueueOrigin(
        this.#harness,
        conversationIdOf(target),
        submission.id,
        {
          from,
          at: Date.now(),
          ...(requestId.startsWith("report:") ? { reportId: requestId } : {}),
        }
      )
  }

  async withdrawReports(id: string, matches: (request: string) => boolean) {
    const target = this.current(id) ?? id
    if (!this.#metas.has(target)) return
    const held = await this.#heldItems(target)
    const keep = held.filter(
      (item) =>
        !item.requestId?.startsWith("report:") || !matches(item.requestId)
    )
    if (keep.length !== held.length) await this.#setHeld(target, keep)
    await withdrawInboxReports(this.#harness, conversationIdOf(target), matches)
  }

  /**
   * Compact the conversation and wait until compaction ends. `compacted` is false
   * when there was nothing to compact.
   */
  async compact(id: string, instructions: string | undefined) {
    const conversation = await this.conversation(id)
    const taskId = await conversation.compact(instructions, ctx)
    this.#markDirty(id, { live: true })
    const { outcome } = (await this.#harness.waitForTask(taskId, ctx)).state
    if (outcome.status === "completed") {
      const { entryId, submissionId } = outcome.result
      return { compacted: entryId !== undefined || submissionId !== undefined }
    }
    if (outcome.status === "aborted") throw conflict("Compaction cancelled")
    throw conflict(
      outcome.error?.message ?? outcome.reason ?? "Compaction failed"
    )
  }

  // ---------------------------------------------------------------------------
  // Queued prompts

  /** The prompts that wait in an agent's queue, with who queued them. */
  async queue(id: string): Promise<QueuedItem[]> {
    const target = this.current(id) ?? id
    this.meta(target)
    return queuedItems(
      this.#harness,
      conversationIdOf(target),
      await this.#heldItems(target)
    )
  }

  /**
   * Take one prompt out of an agent's queue, as the composer does. Returns
   * it. Throws when it is not in the queue now, for example when the agent
   * already got it.
   */
  async unqueue(id: string, itemId: string): Promise<QueuedItem> {
    const target = this.current(id) ?? id
    const item = (await this.queue(target)).find(
      (entry) => entry.itemId === itemId
    )
    if (!item) throw notFound("The message is not in the queue now")
    await this.removePending(target, itemId)
    return item
  }

  async pendingMessages(id: string): Promise<PendingMessage[]> {
    const inbox = await this.#doc(id, "inbox")
    return [
      ...(await this.#heldItems(id)).map(heldMessage),
      ...(inbox?.items ?? []).flatMap((item) => inboxMessage(item) ?? []),
    ]
  }

  async #heldItems(id: string): Promise<HeldItem[]> {
    const cached = this.#held.get(id)
    if (cached) return cached
    const state = await this.#harness.snapshot(
      HeldQueueDoc,
      conversationIdOf(id),
      ctx
    )
    if (!this.#held.has(id)) this.#held.set(id, state?.items ?? [])
    return this.#held.get(id)!
  }

  async #setHeld(id: string, items: HeldItem[]) {
    this.#held.set(id, items)
    await this.#harness.commit(async (tx) => {
      const draft = await tx.doc(HeldQueueDoc, conversationIdOf(id))
      draft.items = JSON.parse(JSON.stringify(items)) as typeof draft.items
    }, ctx)
    void this.publishStateIfWatched(id)
  }

  /** Put a follow-up at the end of a held queue, one time for a request. */
  async #addHeld(
    id: string,
    input: { content: unknown; requestId?: string | undefined; from: string }
  ) {
    const held = await this.#heldItems(id)
    const known = input.requestId
      ? held.find((item) => item.requestId === input.requestId)
      : undefined
    if (known) return `held:${known.id}`
    const item: HeldItem = {
      id: Math.max(Date.now(), ...held.map((other) => other.id + 1)),
      mode: "followUp",
      content: input.content as JsonValue,
      ...(input.requestId ? { requestId: input.requestId } : {}),
      from: input.from,
      at: Date.now(),
    }
    await this.#setHeld(id, [...held, item])
    return `held:${item.id}`
  }

  /** Take the queued prompts out of the inbox, in order. */
  async #withdrawInbox(id: string): Promise<HeldItem[]> {
    const inbox = await this.#doc(id, "inbox")
    const origins = await queueOrigins(this.#harness, conversationIdOf(id))
    const withdrawn: HeldItem[] = []
    for (const item of inbox?.items ?? []) {
      if (item.mode === "write") continue
      const result = await this.#harness.abortSubmission(
        item.id,
        ctx,
        conversationIdOf(id)
      )
      const origin = origins[String(item.id)]
      if (result === "aborted")
        withdrawn.push({
          id: Number(item.id),
          mode: item.mode,
          content: item.content,
          ...(origin ? { from: origin.from, at: origin.at } : {}),
          ...(origin?.reportId ? { requestId: origin.reportId } : {}),
        })
    }
    return withdrawn
  }

  /** True when Smith holds queued prompts: the queue is paused. */
  async isQueuePaused(id: string) {
    return (await this.#heldItems(id)).length > 0
  }

  /**
   * Hold the queue while the user edits it, so that no prompt is sent with
   * old text. Returns whether the queue was already paused.
   */
  async holdQueue(id: string) {
    const held = await this.#heldItems(id)
    const wasPaused = held.length > 0
    const withdrawn = await this.#withdrawInbox(id)
    if (withdrawn.length > 0) await this.#setHeld(id, [...held, ...withdrawn])
    return { wasPaused }
  }

  /** Edit a paused queue in place. Nothing reaches the agent. */
  async #editHeld(
    id: string,
    held: HeldItem[],
    edits: PendingEdit[],
    remove: string[]
  ) {
    // The client can still name a held prompt by its inbox ID.
    const key = (pendingId: string) => pendingId.replace(/^(pending|held):/, "")
    const byPending = new Map(held.map((item) => [String(item.id), item]))
    const named = new Set(remove.map(key))
    const next: HeldItem[] = []
    let nextId = Math.max(Date.now(), ...held.map((item) => item.id + 1))
    let missed = 0
    for (const edit of edits) {
      if (edit.pendingId) {
        const pendingKey = key(edit.pendingId)
        if (named.has(pendingKey)) continue
        const item = byPending.get(pendingKey)
        if (!item) {
          missed += 1
          continue
        }
        named.add(pendingKey)
        const content = await editedContent(
          item.content,
          edit,
          this.#runtime.originals
        )
        if (contentIsEmpty(content)) continue
        next.push({
          ...item,
          content,
          mode: edit.streamingBehavior ?? item.mode,
        })
        continue
      }
      const content = await userContent(
        edit.text ?? "",
        edit.images ?? [],
        this.#runtime.originals
      )
      if (contentIsEmpty(content)) continue
      next.push({
        id: nextId++,
        mode: edit.streamingBehavior ?? "followUp",
        content: content as unknown as JsonValue,
        from: "user",
        at: Date.now(),
      })
    }
    for (const item of held) {
      if (!named.has(String(item.id))) next.push(item)
    }
    // A steer or a message of an agent can wait next to a held queue.
    for (const pendingId of remove) {
      if (!pendingId.startsWith("pending:") || byPending.has(key(pendingId)))
        continue
      await this.#harness.abortSubmission(
        submissionIdFromPending(pendingId),
        ctx,
        conversationIdOf(id)
      )
    }
    await this.#setHeld(id, next)
    return { missed }
  }

  async removePending(id: string, pendingId: string) {
    if (pendingId.startsWith("held:")) {
      const held = await this.#heldItems(id)
      const next = held.filter((item) => `held:${item.id}` !== pendingId)
      if (next.length === held.length)
        throw notFound("Pending prompt not found")
      await this.#setHeld(id, next)
      return
    }
    const result = await this.#harness.abortSubmission(
      submissionIdFromPending(pendingId),
      ctx,
      conversationIdOf(id)
    )
    if (result === "not_found") throw notFound("Pending prompt not found")
    if (result !== "aborted") throw conflict("The prompt was already sent")
  }

  /**
   * Write the queue again: withdraw the queued prompts and submit them in the
   * new order, with new text, lanes, and new rows from `edits`. Prompts in
   * `remove` are withdrawn only. Queued prompts that `edits` does not name
   * keep their content and go to the end. Rows whose prompt was already sent
   * count as `missed`. On an idle conversation the first one starts a turn.
   */
  async requeue(
    id: string,
    edits?: PendingEdit[],
    remove: string[] = [],
    options: { resume?: boolean } = {}
  ): Promise<{ missed: number }> {
    const held = await this.#heldItems(id)
    if (edits && held.length > 0) {
      const result = await this.#editHeld(id, held, edits, remove)
      if (options.resume) await this.requeue(id)
      return result
    }
    const inbox = await this.#doc(id, "inbox")
    const queued = (inbox?.items ?? []).filter(
      (item): item is Extract<InboxItem, { mode: "steer" | "followUp" }> =>
        item.mode !== "write"
    )
    const byPending = new Map(
      queued.map((item) => [`pending:${item.id}`, item])
    )
    const origins = await queueOrigins(this.#harness, conversationIdOf(id))
    const originOf = (item: (typeof queued)[number]) => origins[String(item.id)]
    type Planned = {
      item?: (typeof queued)[number]
      content: unknown
      mode: "steer" | "followUp"
      /** Who queued it: a requeued prompt keeps its sender and time. */
      origin?: QueueOrigin | undefined
    }
    const plan: Planned[] = []
    const withdraw: (typeof queued)[number][] = []
    const named = new Set<string>()
    let missed = 0

    for (const pendingId of remove) {
      const item = byPending.get(pendingId)
      if (!item || named.has(pendingId)) continue
      named.add(pendingId)
      withdraw.push(item)
    }
    for (const edit of edits ?? []) {
      if (edit.pendingId) {
        if (named.has(edit.pendingId)) continue
        const item = byPending.get(edit.pendingId)
        if (!item) {
          missed += 1
          continue
        }
        named.add(edit.pendingId)
        withdraw.push(item)
        const content = await editedContent(
          item.content,
          edit,
          this.#runtime.originals
        )
        if (contentIsEmpty(content)) continue
        plan.push({
          item,
          content,
          mode: edit.streamingBehavior ?? item.mode,
          origin: originOf(item),
        })
        continue
      }
      const content = await userContent(
        edit.text ?? "",
        edit.images ?? [],
        this.#runtime.originals
      )
      if (contentIsEmpty(content)) continue
      plan.push({
        content,
        mode: edit.streamingBehavior ?? "followUp",
        origin: { from: "user", at: Date.now() },
      })
    }
    for (const item of queued) {
      if (named.has(`pending:${item.id}`)) continue
      withdraw.push(item)
      plan.push({
        item,
        content: item.content,
        mode: item.mode,
        origin: originOf(item),
      })
    }
    // Resume a paused queue: its prompts go first.
    if (!edits && held.length > 0) {
      plan.unshift(
        ...heldInDeliveryOrder(held).map((item) => ({
          content: item.content,
          mode: item.mode,
          origin:
            item.from && item.at
              ? {
                  from: item.from,
                  at: item.at,
                  ...(item.requestId?.startsWith("report:")
                    ? { reportId: item.requestId }
                    : {}),
                }
              : undefined,
        }))
      )
      await this.#setHeld(id, [])
    }

    const conversation = await this.conversation(id)
    const withdrawn = new Set<SubmissionId>()
    for (const item of withdraw) {
      const result = await this.#harness.abortSubmission(
        item.id,
        ctx,
        conversationIdOf(id)
      )
      if (result === "aborted") withdrawn.add(item.id)
      else if (edits) missed += 1
    }
    for (const planned of plan) {
      if (planned.item && !withdrawn.has(planned.item.id)) continue
      const submission = await conversation.submit(
        {
          type: "input",
          content: planned.content as never,
          whenBusy: planned.mode,
        },
        ctx
      )
      if (planned.origin && (await submission.status(ctx)).status === "queued")
        await recordQueueOrigin(
          this.#harness,
          conversationIdOf(id),
          submission.id,
          planned.origin
        )
    }
    return { missed }
  }

  // ---------------------------------------------------------------------------
  // Agent settings

  async setModel(id: string, provider: string, modelId: string) {
    if (!this.#runtime.models.getModel(provider, modelId))
      throw badRequest(`Unknown model: ${provider}/${modelId}`)
    const conversation = await this.conversation(id)
    await conversation.configure({ model: { provider, modelId } }, ctx)
    const agentState = await conversation.agent(ctx)
    const levels = this.thinkingLevels({ provider, modelId })
    if (!levels.includes(agentState.thinkingLevel)) {
      const level = levels.includes("medium")
        ? "medium"
        : (levels.at(-1) ?? "off")
      await conversation.configure(
        { thinkingLevel: level as ModelThinkingLevel },
        ctx
      )
    }
  }

  async setThinking(id: string, level: string) {
    const conversation = await this.conversation(id)
    await conversation.configure(
      { thinkingLevel: this.validateThinkingLevel(level) },
      ctx
    )
  }

  async agentState(id: string) {
    const agentState = await this.#doc(id, "agent")
    const model = agentState?.model ?? this.defaultModel()
    return {
      model: this.#modelOption(model),
      thinkingLevel: agentState?.thinkingLevel ?? this.defaultThinkingLevel(),
      availableThinkingLevels: this.thinkingLevels(model),
    }
  }

  // ---------------------------------------------------------------------------
  // Agent mutations

  rename(id: string, name: string) {
    const trimmed = name.trim().slice(0, 48)
    if (!trimmed) throw badRequest("name is required")
    this.meta(id)
    this.#updateMeta(id, { name: trimmed, nameSource: "user" })
    this.#parentSubagentsChanged(id)
    this.#scheduleAgentsBroadcast()
    void this.publishStateIfWatched(id)
    return trimmed
  }

  /** Generate a name with the agent's model, as Pi's `/auto-name` does. */
  async generateName(id: string) {
    const meta = this.meta(id)
    const transcript = await this.transcript(id)
    const first = transcript.entries.find(isUserInputEntry)
    const message = first?.model?.[0] as never
    const text = message ? messageText(message) : meta.firstMessage
    const imageCount = message ? messageImages(message).length : 0
    if (!text.trim() && imageCount === 0) {
      throw badRequest(
        "Could not generate an agent name from an empty conversation"
      )
    }
    let name: string
    let source: "llm" | "heuristic" = "llm"
    let reason: string | undefined
    try {
      const agentState = await this.#doc(id, "agent")
      const model = this.#model(agentState?.model ?? this.defaultModel())
      if (!model) throw new Error("No model selected")
      name = await generateAgentName(this.#runtime.models, model, {
        text,
        imageCount,
        cwd: meta.cwd,
      })
    } catch (error) {
      reason = error instanceof Error ? error.message : String(error)
      source = "heuristic"
      const fallback =
        heuristicAgentName(text, imageCount) ?? cleanupCandidate(text)
      if (!fallback) throw badRequest(reason)
      name = fallback
    }
    this.#updateMeta(id, { name, nameSource: "auto" })
    this.#parentSubagentsChanged(id)
    this.#scheduleAgentsBroadcast()
    void this.publishStateIfWatched(id)
    return { name, source, ...(reason ? { reason } : {}) }
  }

  setRead(id: string, read: boolean) {
    this.meta(id)
    this.#viewers.setRead(id, read)
  }

  archive(id: string) {
    this.meta(id)
    if (this.isBusy(id))
      throw badRequest("Wait for the agent to finish before archiving it.")
    this.#updateMeta(id, { archived: true, archivedAt: Date.now() })
    this.#parentSubagentsChanged(id)
    this.#viewers.forget(id)
    this.#scheduleAgentsBroadcast()
    // Nobody works in an archived agent: the features stop their waits. Its
    // jobs keep running (see `archivedJobAgentCounts`).
    void this.#runFeatureHook(id, "archive").catch((error: unknown) =>
      console.warn("[smith] could not stop the waits of", id, error)
    )
    // An open view shows at once that the agent is archived.
    void this.publishStateIfWatched(id)
  }

  /** Make an archived agent visible again. */
  restore(id: string) {
    const meta = this.meta(id)
    if (!meta.archived) return
    this.#updateMeta(id, { archived: undefined, archivedAt: undefined })
    this.#parentSubagentsChanged(id)
    this.#scheduleAgentsBroadcast()
    void this.publishStateIfWatched(id)
  }

  /** Archived agents, most recently archived first. */
  archivedAgents() {
    return [...this.#metas.entries()]
      .filter(([, meta]) => meta.archived && !meta.replacedBy)
      .sort(
        (left, right) =>
          (right[1].archivedAt ?? activity(right[1])) -
          (left[1].archivedAt ?? activity(left[1]))
      )
      .map(([id, meta]) => ({
        ...this.summary(id, new Set()),
        project: meta.group ?? meta.cwd,
        ...(meta.archivedAt ? { archivedAt: iso(meta.archivedAt) } : {}),
      }))
  }

  async move(id: string, cwd: string) {
    const meta = this.meta(id)
    if (this.isBusy(id))
      throw badRequest("Wait for the agent to finish before moving it.")
    const conversation = await this.conversation(id)
    await conversation.configure({ cwd }, ctx)
    this.#updateMeta(id, { cwd, modifiedAt: Date.now() })
    this.#scheduleAgentsBroadcast()
    void this.publishStateIfWatched(id)
    return { previousCwd: meta.cwd }
  }

  /** Archive agents of a project not active since `olderThanMs`. */
  cleanup(
    project: string,
    olderThanMs: number,
    options: { dryRun: boolean; includeActive: boolean; activeIds: Set<string> }
  ) {
    const cutoff = Date.now() - olderThanMs
    const matching = this.projectAgents(project).filter((id) => {
      if (!options.includeActive && options.activeIds.has(id)) return false
      if (this.isBusy(id)) return false
      return activity(this.meta(id)) < cutoff
    })
    if (!options.dryRun) for (const id of matching) this.archive(id)
    return {
      cutoff: new Date(cutoff).toISOString(),
      deleted: options.dryRun ? [] : matching,
      matching: matching.map((id) => ({
        ...this.summary(id, new Set()),
        activityAt: iso(activity(this.meta(id))),
      })),
    }
  }

  setLabel(id: string, entryId: string, label: string | undefined) {
    const meta = this.meta(id)
    const labels = { ...meta.labels }
    if (label?.trim())
      labels[entryId] = { label: label.trim(), timestamp: Date.now() }
    else delete labels[entryId]
    this.#updateMeta(id, { labels })
  }

  // ---------------------------------------------------------------------------
  // Tree, fork, and clone

  /** Conversations of an agent's family, the visible one last. */
  #family(id: string) {
    const family = this.meta(id).family ?? id
    return [...this.#metas.entries()]
      .filter(([memberId, meta]) => (meta.family ?? memberId) === family)
      .map(([memberId]) => memberId)
      .sort(
        (left, right) =>
          Number(conversationIdOf(left)) - Number(conversationIdOf(right))
      )
  }

  async tree(id: string) {
    const members = this.#family(id)
    type Node = {
      entry: Record<string, unknown> & { parentId: string | null }
      label?: string
      labelTimestamp?: string
      streaming?: boolean
    }
    // A flat list, parents before children: a long agent is one chain
    // thousands of entries deep, and JSON.stringify of a nested tree that
    // deep overflows the stack. The client links the nodes by parentId.
    const nodes = new Map<string, Node>()
    // For each entry of the family, the nearest entry at or before it that the
    // tree shows: a fork point can be an entry the tree omits.
    const shownAt = new Map<string, string | null>()
    const labels = this.meta(id).labels ?? {}
    let leafId: string | null = null

    for (const member of members) {
      const record = await this.#harness.commit(
        (tx) => tx.conversation(conversationIdOf(member)),
        ctx
      )
      const forkPoint = record?.parent ? String(record.parent.at) : null
      let parentId: string | null =
        forkPoint === null
          ? null
          : nodes.has(forkPoint)
            ? forkPoint
            : (shownAt.get(forkPoint) ?? null)
      for (const item of await this.#treeItemsOf(member, forkPoint)) {
        if (nodes.has(item.id)) {
          parentId = item.id
          continue
        }
        if (!item.own) continue
        shownAt.set(item.id, item.projected ? item.id : parentId)
        if (!item.projected) continue
        const label = labels[item.id]
        const node: Node = {
          entry: { ...item.projected, parentId },
          ...(label
            ? {
                label: label.label,
                labelTimestamp: new Date(label.timestamp).toISOString(),
              }
            : {}),
        }
        nodes.set(item.id, node)
        parentId = item.id
      }
      if (member === id) leafId = parentId
    }
    const streaming = this.isBusy(id)
    if (streaming && leafId) {
      const leaf = nodes.get(leafId)
      if (leaf) leaf.streaming = true
    }
    return {
      ok: true,
      leafId,
      streamingEntryId: streaming ? leafId : null,
      nodes: [...nodes.values()],
    }
  }

  /**
   * The tree items of a conversation: its own entries, projected. Each
   * conversation's history holds the full history before its fork, so the
   * tree of a long agent with many edits would read the same entries many
   * times. Read only the entries after the fork point, and keep the
   * projections: the earlier conversations of a family seldom change.
   */
  async #treeItemsOf(
    member: string,
    forkPoint: string | null
  ): Promise<TreeItem[]> {
    const loaded = this.#transcripts.get(member)
    if (loaded) return loaded.entries.map((entry) => treeItem(entry, member))
    const cached = this.#treeItems.get(member)
    if (cached) {
      this.#treeItems.delete(member)
      this.#treeItems.set(member, cached)
      return cached
    }
    const read = Symbol(member)
    this.#treeReads.set(member, read)
    const conversation = await this.conversation(member)
    const items: TreeItem[] = []
    let cursor: Parameters<Conversation["entries"]>[2]
    do {
      const page = await conversation.entries(
        {
          order: "ascending",
          ...(forkPoint === null
            ? {}
            : { minEntryId: (Number(forkPoint) + 1) as never }),
        },
        1000,
        cursor,
        ctx
      )
      for (const entry of page.items) items.push(treeItem(entry, member))
      cursor = page.next
    } while (cursor)
    // Keep no copy when an entry arrived during the read.
    if (this.#treeReads.get(member) === read) {
      this.#treeReads.delete(member)
      this.#treeItems.set(member, items)
      while (this.#treeItems.size > MAX_TREE_ITEMS) {
        const oldest = this.#treeItems.keys().next().value
        if (oldest === undefined) break
        this.#treeItems.delete(oldest)
      }
    }
    return items
  }

  /** User messages to fork from, newest last. */
  async forkMessages(id: string) {
    const transcript = await this.transcript(id)
    return transcript.entries.filter(isUserInputEntry).map((entry) => ({
      entryId: String(entry.id),
      text: messageText(entry.model?.[0] as never),
    }))
  }

  /**
   * One entry of an agent's history. It loads only that entry, not the
   * transcript: a client can show images of many subagents at once.
   */
  async #historyEntry(id: string, entryId: string) {
    const loaded = this.#transcripts.get(id)
    if (loaded)
      return loaded.entries.find((entry) => String(entry.id) === entryId)
    if (!/^\d+$/.test(entryId)) return undefined
    const only = Number(entryId) as never
    const conversation = await this.conversation(id)
    const page = await conversation.entries(
      { minEntryId: only, maxEntryId: only },
      1,
      undefined,
      ctx
    )
    return page.items[0]
  }

  /**
   * Where the message of a history entry is: the key and the position of its
   * item, as in `history()`. The entry of a tool result is in the message
   * that called the tool; `callId` names the call.
   */
  async locate(id: string, entryId: string) {
    const entry = await this.#historyEntry(id, entryId)
    if (!entry) return undefined
    const callId =
      entry.kind === "pi.tool-result"
        ? (entry.model?.[0] as { toolCallId?: string } | undefined)?.toolCallId
        : undefined
    const { committed } = await this.items(id)
    const index = committed.findIndex((item) =>
      callId === undefined
        ? item.itemKey === `entry:${entryId}`
        : item.kind === "assistant" &&
          item.blocks.some(
            (block) => block.type === "tool" && block.callId === callId
          )
    )
    if (index < 0) return undefined
    return {
      id: committed[index]!.itemKey,
      index,
      role: committed[index]!.kind,
      ...(callId === undefined ? {} : { callId }),
    }
  }

  /**
   * Image `index` of history entry `entryId`, for `imagePath` URLs. `size`
   * `full` is its full-size original when Smith kept one (see
   * `services/original-images.ts`), `thumb` its small version (see
   * `services/thumbnails.ts`). Without one, it is the image itself.
   */
  async image(
    id: string,
    entryId: string,
    index: number | "details",
    options: { size?: "full" | "thumb" } = {}
  ): Promise<ImageAnswer | undefined> {
    const entry = await this.#historyEntry(id, entryId)
    const message = entry?.model?.[0] as { details?: unknown } | undefined
    const image =
      index === "details"
        ? detailsImage(message?.details)
        : messageImages(message as never)[index]
    if (!image) return undefined
    const bytes = Buffer.from(image.data, "base64")
    const model = { mimeType: image.mimeType, bytes }
    if (options.size === "full")
      return (await this.#runtime.originals?.find(bytes)) ?? model
    if (options.size === "thumb")
      return (await this.#runtime.thumbnails?.of(model)) ?? model
    return model
  }

  async #entry(id: string, entryId: string) {
    const transcript = await this.transcript(id)
    const index = transcript.entries.findIndex(
      (entry) => String(entry.id) === entryId
    )
    return {
      transcript,
      index,
      entry: index >= 0 ? transcript.entries[index] : undefined,
    }
  }

  /**
   * Make a new conversation from `source` up to `at` (inclusive), or an empty
   * one when `at` is undefined, with the source's agent settings and directory.
   */
  async #forkConversation(
    source: string,
    at: string | undefined,
    meta: Partial<AgentMeta>
  ) {
    const sourceMeta = this.meta(source)
    const now = Date.now()
    const base: AgentMeta = {
      cwd: sourceMeta.cwd,
      createdAt: now,
      modifiedAt: now,
      firstMessage: "",
      messageCount: 0,
      ...meta,
    }
    let conversationId: ConversationId
    let seed: Transcript | undefined
    if (at === undefined) {
      const agentState = await this.#doc(source, "agent")
      const conversation = await this.#harness.createConversation(
        {
          ownership: { kind: "ownerless" },
          agent: {
            ...(agentState?.model ? { model: agentState.model } : {}),
            ...(agentState?.thinkingLevel
              ? { thinkingLevel: agentState.thinkingLevel }
              : {}),
            cwd: sourceMeta.cwd,
          },
          init: async (tx, id) => {
            Object.assign(
              await tx.doc(AgentMetaDoc, id),
              JSON.parse(JSON.stringify(base))
            )
          },
        },
        ctx
      )
      conversationId = conversation.id
    } else {
      const found = await this.#entry(source, at)
      const owner = found.entry?.conversationId ?? conversationIdOf(source)
      if (found.index >= 0) {
        // The fork's history is the source's history up to `at`. Share those
        // entries; a reload of a long history from the store takes seconds.
        const entries = found.transcript.entries.slice(0, found.index + 1)
        let bytes = found.transcript.bytes
        for (const entry of found.transcript.entries.slice(found.index + 1))
          bytes -= approximateBytes(entry)
        seed = { entries, bytes: Math.max(0, bytes) }
      }
      const parent = await this.#harness.conversation(owner, ctx)
      if (!parent) throw notFound("Fork source not found")
      const fork = await parent.fork(
        Number(at) as never,
        {
          ownership: { kind: "ownerless" },
          agent: { cwd: sourceMeta.cwd },
          init: async (tx, id) => {
            Object.assign(
              await tx.doc(AgentMetaDoc, id),
              JSON.parse(JSON.stringify(base))
            )
          },
        },
        ctx
      )
      conversationId = fork.id
    }
    const id = publicId(conversationId)
    this.#metas.set(id, base)
    this.#docs.set(id, {})
    if (seed && !this.#transcripts.has(id) && !this.#loading.has(id)) {
      this.#transcripts.set(id, seed)
      this.#evictTranscripts(id)
    }
    const transcript = await this.transcript(id)
    const summary = summarize(transcript.entries)
    this.#updateMeta(id, {
      ...summary,
      ...(meta.family ? {} : { family: id }),
    })
    return id
  }

  /** Fork at a user message: the new agent ends before it and offers its text again. */
  async fork(id: string, entryId: string, contextId: string) {
    const { transcript, index, entry } = await this.#entry(id, entryId)
    if (!entry || !isUserInputEntry(entry))
      throw notFound("Fork point not found")
    const previous = index > 0 ? transcript.entries[index - 1] : undefined
    const forked = await this.#forkConversation(
      id,
      previous ? String(previous.id) : undefined,
      this.meta(id).name
        ? {
            name: `${this.meta(id).name}`.slice(0, 48),
            nameSource: "auto" as const,
          }
        : {}
    )
    this.#viewers.selectAgent(contextId, forked)
    this.#scheduleAgentsBroadcast()
    this.#watchOnce(forked, editorContent(entry))
    return forked
  }

  async clone(id: string, contextId: string) {
    const transcript = await this.transcript(id)
    const last = transcript.entries.at(-1)
    const meta = this.meta(id)
    const cloned = await this.#forkConversation(
      id,
      last ? String(last.id) : undefined,
      {
        ...(meta.name
          ? { name: meta.name, nameSource: meta.nameSource ?? "auto" }
          : {}),
        ...(meta.labels ? { labels: meta.labels } : {}),
      }
    )
    this.#viewers.selectAgent(contextId, cloned)
    this.#scheduleAgentsBroadcast()
    this.#watchOnce(cloned)
    return cloned
  }

  /**
   * Move an agent to another point of its tree. The agent continues in a
   * fork at that point: after a user message's parent (its text returns to the
   * editor), or at any other entry.
   *
   * With `clientEditor`, the client put the message in its composer and cut
   * its conversation already (an edit that shows at once). The answer then
   * carries the images, and the replacement's first state carries no
   * editor content, so it cannot overwrite what the user typed meanwhile.
   */
  async navigate(
    id: string,
    targetId: string,
    options: { clientEditor?: boolean } = {}
  ) {
    if (this.isBusy(id))
      throw badRequest(
        "Wait for the agent to finish before navigating the tree."
      )
    // Look in the agent's own transcript first: it holds every entry of its
    // branch, so an edit never loads the other branches. A long agent has many
    // of them, and each transcript holds the full history before its fork.
    const current = await this.transcript(id)
    let owner = id
    let ownerTranscript = current
    let targetIndex = current.entries.findIndex(
      (entry) => String(entry.id) === targetId
    )
    if (targetIndex < 0) {
      // Another branch: the newest conversation that holds the entry.
      for (const member of this.#family(id).reverse()) {
        if (member === id) continue
        const transcript = await this.transcript(member)
        const index = transcript.entries.findIndex(
          (entry) => String(entry.id) === targetId
        )
        if (index < 0) continue
        owner = member
        ownerTranscript = transcript
        targetIndex = index
        break
      }
    }
    const target = ownerTranscript.entries[targetIndex]
    if (targetIndex < 0 || !target) throw notFound("tree target not found")
    // The agent is at the target already. A user message is different: an
    // edit of the last message (for example after an abort before a reply)
    // must still go back to before it.
    if (
      !isUserInputEntry(target) &&
      String(current.entries.at(-1)?.id) === targetId
    ) {
      return { cancelled: false, aborted: false }
    }
    let at: string | undefined = targetId
    let editor: EditorContent = {}
    if (isUserInputEntry(target)) {
      editor = editorContent(target)
      const previous =
        targetIndex > 0 ? ownerTranscript.entries[targetIndex - 1] : undefined
      at = previous ? String(previous.id) : undefined
    }
    const meta = this.meta(id)
    const replacement = await this.#forkConversation(owner, at, {
      cwd: meta.cwd,
      ...(meta.name
        ? { name: meta.name, nameSource: meta.nameSource ?? "auto" }
        : {}),
      ...(meta.labels ? { labels: meta.labels } : {}),
      family: meta.family ?? id,
    })
    this.#updateMeta(id, { replacedBy: replacement })
    // The replacement is the same agent to the user, so it keeps the
    // subagents. Archived ones too, so that a restore puts them back under it.
    for (const [subagentId, subagentMeta] of this.#metas) {
      if (subagentMeta.parent === id)
        this.#updateMeta(subagentId, { parent: replacement })
    }
    this.extensionStateChanged(replacement, "subagents")
    for (const [contextId, context] of this.#viewers.all()) {
      if (context.selectedAgent === id)
        this.#viewers.selectAgent(contextId, replacement)
    }
    this.#scheduleAgentsBroadcast()
    this.#watchOnce(replacement, options.clientEditor ? {} : editor, id)
    return {
      cancelled: false,
      aborted: false,
      agentId: replacement,
      ...(editor.editorText !== undefined
        ? { editorText: editor.editorText }
        : {}),
      ...(options.clientEditor && editor.editorImages
        ? { editorImages: editor.editorImages }
        : {}),
    }
  }

  /**
   * Publish a new agent's first state with optional editor content.
   * `replaces` names the agent that it continues (a tree move), so a client
   * that shows that agent can keep its view.
   */
  #watchOnce(id: string, editor: EditorContent = {}, replaces?: string) {
    void this.stateSync(id, editor).then((payload) => {
      this.#hub.push(replaces ? { ...payload, replaces } : payload, {
        agentId: id,
      })
    })
  }
}

/** Text and images to put back in the composer, for example after a fork. */
type EditorContent = {
  editorText?: string
  editorImages?: Array<{ mimeType: string; data: string }>
}

/** The composer content that sends a user message again. */
function editorContent(entry: EntryRecord): EditorContent {
  const message = entry.model?.[0] as never
  const images = messageImages(message).map(({ mimeType, data }) => ({
    mimeType,
    data,
  }))
  return {
    editorText: messageText(message),
    ...(images.length > 0 ? { editorImages: images } : {}),
  }
}

function activity(meta: AgentMeta) {
  return meta.lastMessageAt ?? meta.modifiedAt ?? meta.createdAt
}

function retryMessage(live: LiveState | undefined) {
  const retry = live?.generation?.retry
  if (!retry) return undefined
  const seconds = Math.max(0, Math.round((retry.at - Date.now()) / 1000))
  return `Retrying in ${seconds}s: ${retry.error}`
}

/** A user message that the user did not write: Smith put it there. */
function isNotice(text: string) {
  return Boolean(parseAgentNotice(text)) || /^\[GitHub PR #\d+: /.test(text)
}

function summarize(entries: readonly EntryRecord[]): Partial<AgentMeta> {
  let messageCount = 0
  let firstMessage = ""
  let lastMessageAt: number | undefined
  let lastUserMessageAt: number | undefined
  let lastMessagePreview: string | undefined
  for (const entry of entries) {
    if (!entryStartsItem(entry) || entry.kind === "pi.compaction") continue
    messageCount += 1
    const message = entry.model?.[0] as { timestamp?: number } | undefined
    const text = messageText(message as never)
    const time = message?.timestamp
    if (time) lastMessageAt = time
    if (isUserInputEntry(entry)) {
      if (time && !isNotice(text)) lastUserMessageAt = time
      if (!firstMessage) firstMessage = preview(text) || "Image"
    }
    if (text.trim()) lastMessagePreview = preview(text)
  }
  return {
    messageCount,
    firstMessage,
    ...(lastMessageAt ? { lastMessageAt } : {}),
    ...(lastUserMessageAt ? { lastUserMessageAt } : {}),
    ...(lastMessagePreview ? { lastMessagePreview } : {}),
  }
}

type TreeItem = {
  id: string
  /** The entry belongs to this conversation, not to one before its fork. */
  own: boolean
  /** Projected with a null parent; undefined when the tree omits the entry. */
  projected: ReturnType<typeof projectTreeEntry>
}

function treeItem(entry: EntryRecord, member: string): TreeItem {
  const own = publicId(entry.conversationId) === member
  return {
    id: String(entry.id),
    own,
    projected: own ? projectTreeEntry(entry, null) : undefined,
  }
}

/** Conversations whose tree items stay in memory. */
const MAX_TREE_ITEMS = 64

const TREE_PREVIEW = 2000

/** An entry as the conversation tree shows it, in the shape of Pi's tree. */
function projectTreeEntry(entry: EntryRecord, parentId: string | null) {
  const message = entry.model?.[0] as
    | {
        role?: string
        content?: unknown
        stopReason?: string
        errorMessage?: string
        toolCallId?: string
        toolName?: string
        timestamp?: number
      }
    | undefined
  const base = {
    id: String(entry.id),
    parentId,
    timestamp: message?.timestamp
      ? new Date(message.timestamp).toISOString()
      : undefined,
  }
  if (
    isUserInputEntry(entry) ||
    entry.kind === "pi.assistant" ||
    entry.kind === "pi.tool-result"
  ) {
    const toolCalls = Array.isArray(message?.content)
      ? (
          message.content as Array<{
            type?: string
            id?: string
            name?: string
            arguments?: unknown
          }>
        )
          .filter((part) => part?.type === "toolCall")
          .map((part) => ({
            id: part.id,
            name: part.name,
            preview: JSON.stringify(part.arguments ?? {}).slice(0, 200),
          }))
      : []
    return {
      ...base,
      type: "message",
      message: {
        role: isUserInputEntry(entry) ? "user" : (message?.role ?? "assistant"),
        text: messageText(message as never).slice(0, TREE_PREVIEW),
        ...(toolCalls.length > 0 ? { toolCalls } : {}),
        ...(message?.stopReason ? { stopReason: message.stopReason } : {}),
        ...(message?.errorMessage
          ? { errorMessage: message.errorMessage.slice(0, TREE_PREVIEW) }
          : {}),
        ...(message?.toolCallId ? { toolCallId: message.toolCallId } : {}),
        ...(message?.toolName ? { toolName: message.toolName } : {}),
      },
    }
  }
  if (entry.kind === "pi.compaction") {
    return {
      ...base,
      type: "compaction",
      summary: messageText(message as never).slice(0, TREE_PREVIEW),
    }
  }
  return undefined
}
