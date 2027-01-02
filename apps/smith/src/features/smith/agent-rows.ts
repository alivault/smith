import { agentPromptTime } from "@/features/smith/agent-order"
import { agentStatusGroup } from "@/features/smith/agent-status"
import type { AgentListEntry } from "@/lib/smith/api"
import { NO_PROJECT } from "@/lib/smith/no-project"
import { agentListEntryKey } from "@/lib/smith/storage"

export type SubagentCount = {
  count: number
  working: number
  asks: boolean
}

export type AgentTree = {
  keyById: ReadonlyMap<string, string>
  parentByKey: ReadonlyMap<string, string>
  subagentsByKey: ReadonlyMap<string, SubagentCount>
}

export function buildAgentTree(entries: Iterable<AgentListEntry>): AgentTree {
  const list = [...entries].map((entry) => ({
    entry,
    key: agentListEntryKey(entry),
  }))
  const keyById = new Map<string, string>()
  for (const { entry, key } of list)
    if (key && entry.id && !keyById.has(entry.id)) keyById.set(entry.id, key)
  const parentByKey = new Map<string, string>()
  for (const { entry, key } of list) {
    const parent = entry.parent && keyById.get(entry.parent)
    if (!key || !parent || parentByKey.has(key)) continue
    let above: string | undefined = parent
    while (above && above !== key) above = parentByKey.get(above)
    if (!above) parentByKey.set(key, parent)
  }
  const subagentsByKey = new Map<string, SubagentCount>()
  const counted = new Set<string>()
  for (const { entry, key } of list) {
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

function isBusyAgent(entry: AgentListEntry) {
  const status = agentStatusGroup(entry)
  return status !== "idle" && status !== "done"
}

export type AgentRowSource = {
  machineId: string
  entries: ReadonlyMap<string, AgentListEntry>
  tree: AgentTree
  pinnedKeys: ReadonlyArray<string>
  projectByKey: ReadonlyMap<string, string>
}

export type AgentRow = { machineId: string; key: string }

export function samePlace(left: AgentRow, right: AgentRow | null) {
  return left.machineId === right?.machineId && left.key === right.key
}

export function pinId({ machineId, key }: AgentRow) {
  return `${machineId}\n${key}`
}

export function orderPins(pins: Array<AgentRow>, order: ReadonlyArray<string>) {
  const places = new Map(order.map((id, index) => [id, index]))
  const place = (row: AgentRow) => places.get(pinId(row)) ?? -1
  return pins.sort((left, right) => place(left) - place(right))
}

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

const RECENT_MS = 7 * 24 * 60 * 60 * 1000
const RECENT_MIN = 5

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
  for (const source of sources) {
    const { machineId, entries, tree, pinnedKeys, projectByKey } = source
    const pins = new Set(pinnedKeys)
    for (const key of pins)
      if (entries.has(key)) pinned.push({ machineId, key })
    const busyRows = new Set<string>()
    for (const [key, entry] of entries)
      if (isBusyAgent(entry)) busyRows.add(agentRowKey(tree, key, pins))
    for (const [key, entry] of entries) {
      if (pins.has(key) || tree.parentByKey.has(key)) continue
      if (projectByKey.get(key) !== NO_PROJECT) continue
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

export function projectsByLastUse(
  projects: ReadonlyArray<string>,
  lastUse: Readonly<Record<string, number>> = {}
) {
  return projects.toSorted(
    (left, right) => (lastUse[right] ?? 0) - (lastUse[left] ?? 0)
  )
}

export function replaceAgentKey(
  keys: Array<string>,
  previousKey: string,
  nextKey: string
) {
  if (!previousKey || !nextKey || previousKey === nextKey) return keys

  let changed = false
  const seen = new Set<string>()
  const nextKeys: Array<string> = []
  for (const key of keys) {
    const nextValue = key === previousKey ? nextKey : key
    if (nextValue !== key) changed = true
    if (!nextValue || seen.has(nextValue)) continue
    seen.add(nextValue)
    nextKeys.push(nextValue)
  }

  return changed ? nextKeys : keys
}
