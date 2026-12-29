/**
 * Which agents have a row in the sidebar, and in which order.
 *
 * A subagent has no row of its own: its parent counts it. It has a row only
 * when it is pinned itself, or when its parent is not in the list (it is
 * archived, or on another machine).
 */
import { agentPromptTime } from "@/features/smith/agent-order"
import { agentStatusGroup } from "@/features/smith/agent-status"
import type { AgentListEntry } from "@/lib/smith/api"
import { agentListEntryKey } from "@/lib/smith/storage"

/** The subagents below an agent, at all levels. */
export type SubagentCount = {
  count: number
  /** How many of them work now. */
  working: number
  /** One of them waits for an answer of the user. */
  asks: boolean
}

/** The links between the agents of a machine. */
export type AgentTree = {
  /** The key of each agent ID. */
  keyById: ReadonlyMap<string, string>
  /** The key of the parent, for each subagent with a parent in the list. */
  parentByKey: ReadonlyMap<string, string>
  subagentsByKey: ReadonlyMap<string, SubagentCount>
}

export function buildAgentTree(entries: Iterable<AgentListEntry>): AgentTree {
  const list = [...entries]
  const keyById = new Map<string, string>()
  for (const entry of list) {
    const key = agentListEntryKey(entry)
    if (key && entry.id && !keyById.has(entry.id)) keyById.set(entry.id, key)
  }
  const parentByKey = new Map<string, string>()
  for (const entry of list) {
    const key = agentListEntryKey(entry)
    const parent = entry.parent && keyById.get(entry.parent)
    if (!key || !parent || parentByKey.has(key)) continue
    // Agents that are the parents of each other stay in the list.
    let above: string | undefined = parent
    while (above && above !== key) above = parentByKey.get(above)
    if (!above) parentByKey.set(key, parent)
  }
  const subagentsByKey = new Map<string, SubagentCount>()
  const counted = new Set<string>()
  for (const entry of list) {
    const key = agentListEntryKey(entry)
    if (!key || counted.has(key)) continue
    counted.add(key)
    const works = agentStatusGroup(entry) === "working"
    let above = parentByKey.get(key)
    while (above) {
      const current = subagentsByKey.get(above)
      subagentsByKey.set(above, {
        count: (current?.count ?? 0) + 1,
        working: (current?.working ?? 0) + (works ? 1 : 0),
        asks: Boolean(current?.asks || entry.needsInput),
      })
      above = parentByKey.get(above)
    }
  }
  return { keyById, parentByKey, subagentsByKey }
}

/**
 * The state that the row of an agent shows. The row stands for its subagents
 * too: it works while one of them works. An agent that is done and unread
 * stays "done", and a question stays a question.
 */
export function agentRowStatus(
  entry: Parameters<typeof agentStatusGroup>[0],
  subagents: Pick<SubagentCount, "working"> | undefined
) {
  const status = agentStatusGroup(entry)
  return subagents?.working && (status === "pending" || status === "idle")
    ? "working"
    : status
}

export function subagentsWorkingLabel(count: number) {
  return count === 1 ? "1 subagent working" : `${count} subagents working`
}

const workingParents = new WeakMap<object, ReadonlySet<string>>()

/** The IDs of the agents with a subagent that works, at any level. */
export function agentsWithWorkingSubagents(
  entries: ReadonlyMap<string, AgentListEntry>
) {
  let ids = workingParents.get(entries)
  if (!ids) {
    const { keyById, subagentsByKey } = buildAgentTree(entries.values())
    ids = new Set(
      [...keyById]
        .filter(([, key]) => subagentsByKey.get(key)?.working)
        .map(([id]) => id)
    )
    workingParents.set(entries, ids)
  }
  return ids
}

const NO_PINS: ReadonlySet<string> = new Set()

/** The row that stands for an agent: its own, or that of an agent above it. */
export function agentRowKey(
  tree: AgentTree,
  key: string,
  pinned: ReadonlySet<string> = NO_PINS
) {
  let row = key
  while (!pinned.has(row)) {
    const parent = tree.parentByKey.get(row)
    if (!parent) break
    row = parent
  }
  return row
}

/** Whether an agent works, or waits for something. */
function isBusyAgent(entry: AgentListEntry) {
  const status = agentStatusGroup(entry)
  return status !== "idle" && status !== "done"
}

/** The agents of one machine. */
export type AgentRowSource = {
  machineId: string
  entries: ReadonlyMap<string, AgentListEntry>
  tree: AgentTree
  pinnedKeys: ReadonlyArray<string>
}

export type AgentRow = { machineId: string; key: string }

export function samePlace(left: AgentRow, right: AgentRow | null) {
  return left.machineId === right?.machineId && left.key === right.key
}

/** A pin in the order of the pins of all machines. */
export function pinId({ machineId, key }: AgentRow) {
  return `${machineId}\n${key}`
}

/** Pins without a place are new: they are on top, in the order they have. */
function orderPins(pins: Array<AgentRow>, order: ReadonlyArray<string>) {
  const places = new Map(order.map((id, index) => [id, index]))
  const place = (row: AgentRow) => places.get(pinId(row)) ?? -1
  return pins.sort((left, right) => place(left) - place(right))
}

/**
 * What changes when an agent is dropped in Pinned at `gap` (0 is above the
 * first row): the order of all pins, and the pin of its own machine that
 * comes after it (none: it is the last). Pins that do not show now keep
 * their places.
 */
export function pinDrop(
  pinned: ReadonlyArray<AgentRow>,
  order: ReadonlyArray<string>,
  row: AgentRow,
  gap: number
) {
  const id = pinId(row)
  const below = pinned.slice(gap).filter((other) => !samePlace(other, row))
  const known = new Set(order)
  const others = [
    ...pinned.map(pinId).filter((other) => !known.has(other)),
    ...order,
  ].filter((other) => other !== id)
  const at = below[0] ? others.indexOf(pinId(below[0])) : others.length
  return {
    order: [...others.slice(0, at), id, ...others.slice(at)],
    before: below.find(({ machineId }) => machineId === row.machineId)?.key,
  }
}

/** The pins of a machine with `key` before `before`, or as the last one. */
export function withPinBefore(
  keys: ReadonlyArray<string>,
  key: string,
  before?: string
) {
  const others = keys.filter((other) => other !== key)
  const index = before === undefined ? -1 : others.indexOf(before)
  return index < 0
    ? [...others, key]
    : [...others.slice(0, index), key, ...others.slice(index)]
}

/** Recent has the agents that you wrote to in this time. */
const RECENT_MS = 7 * 24 * 60 * 60 * 1000
/** And at least this many, for example after a holiday. */
const RECENT_MIN = 5

/**
 * The rows of Pinned and Recent, for all machines.
 *
 * Pinned has the order that the user gave it (`pinOrder`). Recent has the
 * order of your last message, so an agent moves only when you write to it.
 * An agent that works, waits or is unread is always in Recent, also when only
 * its subagent works or waits; `older` adds that many of the others.
 */
export function agentLists(
  sources: ReadonlyArray<AgentRowSource>,
  {
    now,
    older,
    pinOrder = [],
  }: { now: number; older: number; pinOrder?: ReadonlyArray<string> }
) {
  const pinned: Array<AgentRow> = []
  const others: Array<AgentRow & { time: number; busy: boolean }> = []
  for (const { machineId, entries, tree, pinnedKeys } of sources) {
    const pins = new Set(pinnedKeys)
    for (const key of pins)
      if (entries.has(key)) pinned.push({ machineId, key })
    const busyRows = new Set<string>()
    for (const [key, entry] of entries)
      if (isBusyAgent(entry)) busyRows.add(agentRowKey(tree, key, pins))
    for (const [key, entry] of entries) {
      if (pins.has(key) || tree.parentByKey.has(key)) continue
      others.push({
        machineId,
        key,
        time: agentPromptTime(entry),
        busy: busyRows.has(key) || Boolean(entry.unread),
      })
    }
  }
  others.sort((left, right) => right.time - left.time)
  let idleLeft = older
  const recent: Array<AgentRow> = []
  others.forEach(({ machineId, key, time, busy }, index) => {
    const isRecent = busy || index < RECENT_MIN || now - time < RECENT_MS
    if (isRecent || idleLeft-- > 0) recent.push({ machineId, key })
  })
  return {
    pinned: orderPins(pinned, pinOrder),
    recent,
    olderCount: others.length - recent.length,
  }
}

/**
 * Projects for a list to choose from: the one that you used last is first.
 * Projects without agents keep their order, after the others.
 */
export function projectsByLastUse(
  projects: ReadonlyArray<string>,
  lastUse: Readonly<Record<string, number>> = {}
) {
  return projects.toSorted(
    (left, right) => (lastUse[right] ?? 0) - (lastUse[left] ?? 0)
  )
}
