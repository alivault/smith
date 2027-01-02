export type ListUpdate<T> =
  | { cursor?: string; agents: Array<T> }
  | { cursor: string; changed: Array<T>; removed: Array<string> }

export type TrackedAgents<T> = { cursor: string; agents: Array<T> }

function hasNothingNew(cursor: string, known: string) {
  const [epoch, clock] = cursor.split(".")
  const [knownEpoch, knownClock] = known.split(".")
  return epoch === knownEpoch && Number(clock) <= Number(knownClock)
}

export function applyListUpdate<T extends { id?: string }>(
  current: TrackedAgents<T> | undefined,
  update: ListUpdate<T>
): TrackedAgents<T> {
  const cursor = update.cursor ?? ""
  if (current && hasNothingNew(cursor, current.cursor)) return current
  if ("agents" in update) return { cursor, agents: update.agents }
  const agents = current?.agents ?? []
  const changed = new Map(update.changed.map((agent) => [agent.id, agent]))
  const removed = new Set<string | undefined>(update.removed)
  const kept = agents
    .filter((agent) => !removed.has(agent.id))
    .map((agent) => {
      const next = changed.get(agent.id)
      changed.delete(agent.id)
      return next ?? agent
    })
  return { cursor, agents: [...changed.values(), ...kept] }
}

function sameValue(left: unknown, right: unknown) {
  return (
    Object.is(left, right) ||
    (typeof left === "object" &&
      typeof right === "object" &&
      JSON.stringify(left) === JSON.stringify(right))
  )
}

function sameEntry<T extends object>(left: T, right: T) {
  if (left === right) return true
  const keys = Object.keys(left) as Array<keyof T>
  return (
    keys.length === Object.keys(right).length &&
    keys.every((key) => key in right && sameValue(left[key], right[key]))
  )
}

export function sameEntries<T extends object>(left: Array<T>, right: Array<T>) {
  return (
    left === right ||
    (left.length === right.length &&
      left.every((entry, index) => sameEntry(entry, right[index])))
  )
}
