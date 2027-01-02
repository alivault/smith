import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { dirname } from "node:path"

import { isNoProject } from "./no-project.ts"

export type SidebarStateData = {
  projects: string[]
  pinnedAgentKeys: string[]
  collapsedProjects: Record<string, true>
  pinOrder: string[]
}

type StoredSidebarState = {
  directories?: unknown
  pinnedSessionKeys?: unknown
  collapsedDirectories?: unknown
  pinOrder?: unknown
  revision?: unknown
}

export type SidebarStateSnapshot = SidebarStateData & {
  revision: number
  initialized: boolean
}

export type SidebarStateChange = Partial<{
  projects: unknown
  pinnedAgentKeys: unknown
  collapsedProjects: unknown
  pinOrder: unknown
}>

export function normalizeStringList(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  const result: string[] = []
  for (const entry of value) {
    const text = typeof entry === "string" ? entry.trim() : ""
    if (!text || seen.has(text)) continue
    seen.add(text)
    result.push(text)
  }
  return result
}

export function normalizeCollapsed(value: unknown): Record<string, true> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {}
  const result: Record<string, true> = {}
  for (const [key, collapsed] of Object.entries(value)) {
    const project = key.trim()
    if (project && collapsed) result[project] = true
  }
  return result
}

function appendMissing(base: string[], extra: string[]) {
  const seen = new Set(base)
  return [...base, ...extra.filter((entry) => !seen.has(entry))]
}

function sameList(a: string[], b: string[]) {
  return a.length === b.length && a.every((entry, index) => entry === b[index])
}

function insertAfterPredecessor(
  list: string[],
  entry: string,
  order: string[]
) {
  for (let index = order.indexOf(entry) - 1; index >= 0; index -= 1) {
    const at = list.indexOf(order[index] ?? "")
    if (at >= 0) {
      list.splice(at + 1, 0, entry)
      return
    }
  }
  list.unshift(entry)
}

export function rebaseList(base: string[], next: string[], current: string[]) {
  const inBase = new Set(base)
  const inNext = new Set(next)
  const removed = new Set(base.filter((entry) => !inNext.has(entry)))
  const added = next.filter((entry) => !inBase.has(entry))
  const kept = current.filter((entry) => !removed.has(entry))
  const shared = (list: string[]) =>
    list.filter((entry) => inBase.has(entry) && inNext.has(entry))
  if (sameList(shared(base), shared(next))) {
    const result = [...kept]
    for (const entry of added)
      if (!result.includes(entry)) insertAfterPredecessor(result, entry, next)
    return result
  }
  const inKept = new Set(kept)
  const result = next.filter((entry) => inKept.has(entry) || !inBase.has(entry))
  for (const entry of kept)
    if (!inNext.has(entry)) insertAfterPredecessor(result, entry, kept)
  return result
}

function rebaseCollapsed(
  base: Record<string, true>,
  next: Record<string, true>,
  current: Record<string, true>
) {
  const result = { ...current }
  for (const key of Object.keys(base)) if (!next[key]) delete result[key]
  for (const key of Object.keys(next)) if (!base[key]) result[key] = true
  return result
}

export class SidebarState {
  readonly #file: string
  #data: SidebarStateData
  #revision: number
  #initialized: boolean

  constructor(file: string) {
    this.#file = file
    let stored: StoredSidebarState | undefined
    try {
      stored = JSON.parse(readFileSync(file, "utf8")) as typeof stored
    } catch {}
    this.#initialized = Boolean(stored)
    this.#revision =
      typeof stored?.revision === "number" && stored.revision >= 0
        ? stored.revision
        : 0
    this.#data = {
      projects: normalizeStringList(stored?.directories),
      pinnedAgentKeys: normalizeStringList(stored?.pinnedSessionKeys),
      collapsedProjects: normalizeCollapsed(stored?.collapsedDirectories),
      pinOrder: normalizeStringList(stored?.pinOrder),
    }
  }

  snapshot(): SidebarStateSnapshot {
    return {
      projects: [...this.#data.projects],
      pinnedAgentKeys: [...this.#data.pinnedAgentKeys],
      collapsedProjects: { ...this.#data.collapsedProjects },
      pinOrder: [...this.#data.pinOrder],
      revision: this.#revision,
      initialized: this.#initialized,
    }
  }

  update(change: SidebarStateChange, base: SidebarStateChange = {}) {
    const next = { ...this.#data }
    if (change.projects !== undefined) {
      const value = normalizeStringList(change.projects)
      next.projects =
        base.projects === undefined
          ? value
          : rebaseList(normalizeStringList(base.projects), value, next.projects)
    }
    if (change.pinnedAgentKeys !== undefined) {
      const value = normalizeStringList(change.pinnedAgentKeys)
      next.pinnedAgentKeys =
        base.pinnedAgentKeys === undefined
          ? value
          : rebaseList(
              normalizeStringList(base.pinnedAgentKeys),
              value,
              next.pinnedAgentKeys
            )
    }
    if (change.collapsedProjects !== undefined) {
      const value = normalizeCollapsed(change.collapsedProjects)
      next.collapsedProjects =
        base.collapsedProjects === undefined
          ? value
          : rebaseCollapsed(
              normalizeCollapsed(base.collapsedProjects),
              value,
              next.collapsedProjects
            )
    }
    if (change.pinOrder !== undefined) {
      const value = normalizeStringList(change.pinOrder)
      next.pinOrder =
        base.pinOrder === undefined
          ? value
          : rebaseList(normalizeStringList(base.pinOrder), value, next.pinOrder)
    }
    return this.#save(next)
  }

  merge(change: SidebarStateChange) {
    return this.#save({
      projects: appendMissing(
        this.#data.projects,
        normalizeStringList(change.projects)
      ),
      pinnedAgentKeys: appendMissing(
        this.#data.pinnedAgentKeys,
        normalizeStringList(change.pinnedAgentKeys)
      ),
      collapsedProjects: {
        ...normalizeCollapsed(change.collapsedProjects),
        ...this.#data.collapsedProjects,
      },
      pinOrder: appendMissing(
        this.#data.pinOrder,
        normalizeStringList(change.pinOrder)
      ),
    })
  }

  apply(change: (current: SidebarStateData) => SidebarStateData | undefined) {
    const next = change({
      projects: [...this.#data.projects],
      pinnedAgentKeys: [...this.#data.pinnedAgentKeys],
      collapsedProjects: { ...this.#data.collapsedProjects },
      pinOrder: [...this.#data.pinOrder],
    })
    if (!next) return { state: this.snapshot(), changed: false }
    return {
      state: this.#save({
        projects: normalizeStringList(next.projects),
        pinnedAgentKeys: normalizeStringList(next.pinnedAgentKeys),
        collapsedProjects: normalizeCollapsed(next.collapsedProjects),
        pinOrder: normalizeStringList(next.pinOrder),
      }),
      changed: true,
    }
  }

  #save(next: SidebarStateData) {
    this.#data = {
      ...next,
      projects: next.projects.filter((project) => !isNoProject(project)),
    }
    this.#revision += 1
    this.#initialized = true
    mkdirSync(dirname(this.#file), { recursive: true })
    const temporary = `${this.#file}.tmp`
    const stored: StoredSidebarState = {
      directories: this.#data.projects,
      pinnedSessionKeys: this.#data.pinnedAgentKeys,
      collapsedDirectories: this.#data.collapsedProjects,
      pinOrder: this.#data.pinOrder,
      revision: this.#revision,
    }
    writeFileSync(temporary, JSON.stringify(stored, null, 2))
    renameSync(temporary, this.#file)
    return this.snapshot()
  }
}
