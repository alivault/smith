/**
 * The sidebar layout that all devices share, in `~/.smith/sidebar.json`: the
 * added projects in order, the pinned agents, the collapsed projects, and the
 * order of the pins of all machines (only on a hub).
 * Each change increases `revision`.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { dirname } from "node:path"

export type SidebarStateData = {
  projects: string[]
  pinnedAgentKeys: string[]
  collapsedProjects: Record<string, true>
  /**
   * The order of the pins of all machines of a hub, as `<machine>\n<key>`.
   * Which agents are pinned is in `pinnedAgentKeys` of each machine. A pin
   * that is not here goes to the top.
   */
  pinOrder: string[]
}

/**
 * The fields in `sidebar.json`. Stored names: do not change. They are the
 * names from before the rename of agents to agents.
 */
type StoredSidebarState = {
  directories?: unknown
  pinnedSessionKeys?: unknown
  collapsedDirectories?: unknown
  pinOrder?: unknown
  revision?: unknown
}

export type SidebarStateSnapshot = SidebarStateData & {
  revision: number
  /** False until a client has saved or merged a state. */
  initialized: boolean
}

export type SidebarStateChange = Partial<{
  projects: unknown
  pinnedAgentKeys: unknown
  collapsedProjects: unknown
  pinOrder: unknown
}>

/** Trimmed, unique, non-empty strings in their first order. */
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

/** Only the collapsed projects; a false value is the same as absent. */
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

/**
 * Put `entry` into `list` after the nearest entry before it in `order` that
 * `list` has; with none, at the start.
 */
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

/**
 * Apply a device's change of a list to the current list. The device made
 * `next` from `base`, the list it last had from the server. Only its own
 * operations go in: the entries it added and removed, and its new order
 * when it moved entries. Entries that only the current list has (added by
 * another device or the CLI after `base`) stay.
 */
export function rebaseList(base: string[], next: string[], current: string[]) {
  const inBase = new Set(base)
  const inNext = new Set(next)
  const removed = new Set(base.filter((entry) => !inNext.has(entry)))
  const added = next.filter((entry) => !inBase.has(entry))
  const kept = current.filter((entry) => !removed.has(entry))
  const shared = (list: string[]) =>
    list.filter((entry) => inBase.has(entry) && inNext.has(entry))
  if (sameList(shared(base), shared(next))) {
    // No move: add the new entries at their places of `next`.
    const result = [...kept]
    for (const entry of added)
      if (!result.includes(entry)) insertAfterPredecessor(result, entry, next)
    return result
  }
  // A move: the order of `next`, and the entries that only the current
  // list has after their predecessors there.
  const inKept = new Set(kept)
  const result = next.filter((entry) => inKept.has(entry) || !inBase.has(entry))
  for (const entry of kept)
    if (!inNext.has(entry)) insertAfterPredecessor(result, entry, kept)
  return result
}

/** `rebaseList` for the collapsed projects. */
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
    } catch {
      // No shared sidebar yet.
    }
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

  /**
   * Change the given fields. With `base` (the values that the device made
   * its change from), only the device's own operations go in (see
   * `rebaseList`), so a device never removes what it did not see. Without
   * `base` (older pages), the fields are replaced.
   */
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

  /**
   * Add a device's own lists to the shared state: the shared order comes
   * first, then the entries that only the device has.
   */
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

  /**
   * Change the current state in one step: `change` gets a copy of the
   * current data and returns the next data, or undefined for no change. It
   * runs synchronously, so no other change comes between the read and the
   * save. Returns the snapshot after the change, and whether it changed.
   */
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
    this.#data = next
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
