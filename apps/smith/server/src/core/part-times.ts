import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { join } from "node:path"

import type { LiveState } from "@earendil-works/pi-durable"

export type Span = { startedAt: number; endedAt?: number }

export type EntryTimes = {
  parts?: Record<number, Span>
  compaction?: Span
}

type StoredEntry = {
  p?: Record<string, [number, number]>
  c?: [number, number]
}

type StoredFile = { version: 1; entries: Record<string, StoredEntry> }

const MAX_ENTRIES = 4000
const MAX_LOADED = 64
const WRITE_DELAY_MS = 1000

function validTime(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
}

function pair(value: unknown): Span | undefined {
  if (!Array.isArray(value) || value.length !== 2) return undefined
  const [startedAt, endedAt] = value as unknown[]
  if (!validTime(startedAt) || !validTime(endedAt) || endedAt < startedAt)
    return undefined
  return { startedAt, endedAt }
}

function fromStored(stored: StoredEntry): EntryTimes | undefined {
  const times: EntryTimes = {}
  if (stored.p && typeof stored.p === "object") {
    const parts: Record<number, Span> = {}
    for (const [index, value] of Object.entries(stored.p)) {
      const span = pair(value)
      if (span && /^\d+$/.test(index)) parts[Number(index)] = span
    }
    if (Object.keys(parts).length > 0) times.parts = parts
  }
  const compaction = pair(stored.c)
  if (compaction) times.compaction = compaction
  return times.parts || times.compaction ? times : undefined
}

function toStored(times: EntryTimes): StoredEntry | undefined {
  const stored: StoredEntry = {}
  const parts = Object.entries(times.parts ?? {}).flatMap(
    ([index, span]): Array<[string, [number, number]]> =>
      span.endedAt === undefined
        ? []
        : [[index, [span.startedAt, span.endedAt]]]
  )
  if (parts.length > 0) stored.p = Object.fromEntries(parts)
  if (times.compaction?.endedAt !== undefined)
    stored.c = [times.compaction.startedAt, times.compaction.endedAt]
  return stored.p || stored.c ? stored : undefined
}

export class PartTimesStore {
  readonly #dir: string | undefined
  readonly #loaded = new Map<string, Map<string, StoredEntry>>()
  readonly #dirty = new Set<string>()
  #timer: NodeJS.Timeout | undefined

  constructor(dir?: string) {
    this.#dir = dir
  }

  #file(agentId: string) {
    return this.#dir ? join(this.#dir, `${agentId}.json`) : undefined
  }

  #entries(agentId: string) {
    const loaded = this.#loaded.get(agentId)
    if (loaded) {
      this.#loaded.delete(agentId)
      this.#loaded.set(agentId, loaded)
      return loaded
    }
    const entries = new Map<string, StoredEntry>()
    const file = this.#file(agentId)
    if (file) {
      try {
        const stored = JSON.parse(
          readFileSync(file, "utf8")
        ) as Partial<StoredFile>
        if (stored?.version === 1 && stored.entries) {
          for (const [entryId, entry] of Object.entries(stored.entries))
            if (entry && typeof entry === "object") entries.set(entryId, entry)
        }
      } catch {}
    }
    this.#loaded.set(agentId, entries)
    this.#evict()
    return entries
  }

  #evict() {
    for (const agentId of this.#loaded.keys()) {
      if (this.#loaded.size <= MAX_LOADED) break
      if (this.#dirty.has(agentId)) continue
      this.#loaded.delete(agentId)
    }
  }

  get(agentId: string, entryId: string): EntryTimes | undefined {
    const stored = this.#entries(agentId).get(entryId)
    return stored ? fromStored(stored) : undefined
  }

  set(agentId: string, entryId: string, times: EntryTimes) {
    const stored = toStored(times)
    if (!stored) return
    const entries = this.#entries(agentId)
    const before = entries.get(entryId)
    entries.set(entryId, {
      ...before,
      ...stored,
      ...(before?.p && stored.p ? { p: { ...before.p, ...stored.p } } : {}),
    })
    if (entries.size > MAX_ENTRIES) {
      const ids = [...entries.keys()].sort(
        (left, right) => Number(left) - Number(right)
      )
      for (const id of ids.slice(0, entries.size - MAX_ENTRIES))
        entries.delete(id)
    }
    this.#dirty.add(agentId)
    this.#scheduleWrite()
  }

  #scheduleWrite() {
    if (this.#timer || !this.#dir) return
    this.#timer = setTimeout(() => {
      this.#timer = undefined
      this.flush()
    }, WRITE_DELAY_MS)
    this.#timer.unref()
  }

  flush() {
    if (this.#timer) {
      clearTimeout(this.#timer)
      this.#timer = undefined
    }
    const dir = this.#dir
    if (!dir) {
      this.#dirty.clear()
      return
    }
    for (const agentId of this.#dirty) {
      this.#dirty.delete(agentId)
      const entries = this.#loaded.get(agentId)
      const file = this.#file(agentId)
      if (!entries || !file) continue
      const stored: StoredFile = {
        version: 1,
        entries: Object.fromEntries(entries),
      }
      try {
        mkdirSync(dir, { recursive: true })
        const temporary = `${file}.tmp`
        writeFileSync(temporary, JSON.stringify(stored))
        renameSync(temporary, file)
      } catch (error) {
        console.error(
          `[smith] could not save the part times of ${agentId}:`,
          error
        )
      }
    }
    this.#evict()
  }
}

type ContentPart = { type?: unknown }

type Generation = {
  attempt: number
  types: string[]
  starts: number[]
  ends: Array<number | undefined>
  closedAt?: number
}

type Compaction = { startedAt: number; endedAt?: number }

const COMPACTION_KEEP_MS = 60_000

function contentParts(live: LiveState | undefined): ContentPart[] | undefined {
  const message = live?.generation?.message as { content?: unknown } | undefined
  if (!message) return undefined
  return Array.isArray(message.content)
    ? (message.content as ContentPart[])
    : []
}

function partType(part: ContentPart | undefined) {
  return typeof part?.type === "string" ? part.type : ""
}

export class StreamTimes {
  readonly #generations = new Map<string, Generation>()
  readonly #compactions = new Map<string, Map<string, Compaction>>()

  seed(agentId: string, live: LiveState | undefined) {
    const parts = contentParts(live)
    if (parts && live?.generation) {
      this.#generations.set(agentId, {
        attempt: live.generation.attempt,
        types: parts.map(partType),
        starts: parts.map(() => Number.NaN),
        ends: parts.map(() => undefined),
      })
    }
    for (const status of live?.compactions ?? []) {
      const compactions = this.#compactionsOf(agentId)
      compactions.set(String(status.taskId), { startedAt: Number.NaN })
    }
  }

  #compactionsOf(agentId: string) {
    let compactions = this.#compactions.get(agentId)
    if (!compactions) {
      compactions = new Map()
      this.#compactions.set(agentId, compactions)
    }
    return compactions
  }

  observe(agentId: string, live: LiveState | undefined, now = Date.now()) {
    let changed = this.#observeCompactions(agentId, live, now)
    const parts = contentParts(live)
    let generation = this.#generations.get(agentId)
    if (!parts || !live?.generation) {
      if (generation && generation.closedAt === undefined) {
        generation.closedAt = now
        const last = generation.ends.length - 1
        if (last >= 0 && generation.ends[last] === undefined)
          generation.ends[last] = now
        changed = true
      }
      return changed
    }
    if (
      !generation ||
      generation.closedAt !== undefined ||
      generation.attempt !== live.generation.attempt ||
      parts.length < generation.types.length ||
      generation.types.some((type, index) => partType(parts[index]) !== type)
    ) {
      generation = {
        attempt: live.generation.attempt,
        types: [],
        starts: [],
        ends: [],
      }
      this.#generations.set(agentId, generation)
    }
    for (let index = generation.types.length; index < parts.length; index++) {
      const previous = index - 1
      if (previous >= 0 && generation.ends[previous] === undefined)
        generation.ends[previous] = now
      generation.types.push(partType(parts[index]))
      generation.starts.push(now)
      generation.ends.push(undefined)
      changed = true
    }
    return changed
  }

  #observeCompactions(
    agentId: string,
    live: LiveState | undefined,
    now: number
  ) {
    const statuses = live?.compactions ?? []
    let compactions = this.#compactions.get(agentId)
    if (statuses.length === 0 && !compactions) return false
    compactions ??= this.#compactionsOf(agentId)
    let changed = false
    const current = new Set(statuses.map((status) => String(status.taskId)))
    for (const taskId of current) {
      if (compactions.has(taskId)) continue
      compactions.set(taskId, { startedAt: now })
      changed = true
    }
    for (const [taskId, compaction] of compactions) {
      if (current.has(taskId)) continue
      if (compaction.endedAt === undefined) {
        compaction.endedAt = now
        changed = true
      } else if (now - compaction.endedAt > COMPACTION_KEEP_MS) {
        compactions.delete(taskId)
      }
    }
    if (compactions.size === 0) this.#compactions.delete(agentId)
    return changed
  }

  streaming(agentId: string): Record<number, Span> | undefined {
    const generation = this.#generations.get(agentId)
    if (!generation || generation.closedAt !== undefined) return undefined
    return spans(generation)
  }

  compactionStartedAt(agentId: string) {
    let startedAt: number | undefined
    for (const compaction of this.#compactions.get(agentId)?.values() ?? []) {
      if (
        compaction.endedAt !== undefined ||
        Number.isNaN(compaction.startedAt)
      )
        continue
      startedAt = Math.min(
        startedAt ?? compaction.startedAt,
        compaction.startedAt
      )
    }
    return startedAt
  }

  takeAssistant(
    agentId: string,
    content: unknown,
    now = Date.now()
  ): Record<number, Span> | undefined {
    const generation = this.#generations.get(agentId)
    if (!generation) return undefined
    this.#generations.delete(agentId)
    const parts = Array.isArray(content) ? (content as ContentPart[]) : []
    const end = generation.closedAt ?? now
    const result: Record<number, Span> = {}
    generation.types.forEach((type, index) => {
      const startedAt = generation.starts[index]!
      if (Number.isNaN(startedAt) || partType(parts[index]) !== type) return
      const endedAt = Math.max(startedAt, generation.ends[index] ?? end)
      result[index] = { startedAt, endedAt }
    })
    return Object.keys(result).length > 0 ? result : undefined
  }

  takeCompaction(agentId: string, now = Date.now()): Span | undefined {
    const compactions = this.#compactions.get(agentId)
    const oldest = compactions?.entries().next().value
    if (!compactions || !oldest) return undefined
    compactions.delete(oldest[0])
    if (compactions.size === 0) this.#compactions.delete(agentId)
    const { startedAt, endedAt } = oldest[1]
    if (Number.isNaN(startedAt)) return undefined
    return { startedAt, endedAt: Math.max(startedAt, endedAt ?? now) }
  }
}

function spans(generation: Generation) {
  const result: Record<number, Span> = {}
  generation.types.forEach((_, index) => {
    const startedAt = generation.starts[index]!
    if (Number.isNaN(startedAt)) return
    const endedAt = generation.ends[index]
    result[index] =
      endedAt === undefined ? { startedAt } : { startedAt, endedAt }
  })
  return result
}
