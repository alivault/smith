import { randomUUID } from "node:crypto"

type Mark = { parts: readonly unknown[]; clock: number }

type TrackedList = {
  epoch: string
  clock: number
  marks: Map<string, Mark>
  removed: Map<string, number>
}

export type ListChangeIds = {
  cursor: string
  changes?: { changed: string[]; removed: string[] }
}

const MAX_LISTS = 64
const MAX_REMOVED = 10_000

function sameParts(left: readonly unknown[], right: readonly unknown[]) {
  return (
    left.length === right.length &&
    left.every((part, index) => Object.is(part, right[index]))
  )
}

export class ListChanges {
  readonly #lists = new Map<string, TrackedList>()
  readonly #maxLists: number
  readonly #maxRemoved: number

  constructor({ maxLists = MAX_LISTS, maxRemoved = MAX_REMOVED } = {}) {
    this.#maxLists = maxLists
    this.#maxRemoved = maxRemoved
  }

  read(
    name: string,
    ids: readonly string[],
    partsOf: (id: string) => readonly unknown[],
    since?: string
  ): ListChangeIds {
    const list = this.#open(name)
    this.#update(list, ids, partsOf)
    const cursor = `${list.epoch}.${list.clock}`
    const [epoch, clock] = since?.split(".") ?? []
    const known = Number(clock)
    if (epoch !== list.epoch || !Number.isInteger(known) || known > list.clock)
      return { cursor }
    return {
      cursor,
      changes: {
        changed: ids.filter((id) => list.marks.get(id)!.clock > known),
        removed: [...list.removed]
          .filter(([, removedAt]) => removedAt > known)
          .map(([id]) => id),
      },
    }
  }

  #open(name: string) {
    const list = this.#lists.get(name) ?? {
      epoch: randomUUID(),
      clock: 0,
      marks: new Map<string, Mark>(),
      removed: new Map<string, number>(),
    }
    this.#lists.delete(name)
    this.#lists.set(name, list)
    if (this.#lists.size > this.#maxLists)
      this.#lists.delete(this.#lists.keys().next().value!)
    return list
  }

  #update(
    list: TrackedList,
    ids: readonly string[],
    partsOf: (id: string) => readonly unknown[]
  ) {
    const clock = list.clock + 1
    const present = new Set(ids)
    for (const id of ids) {
      const parts = partsOf(id)
      const mark = list.marks.get(id)
      if (mark && sameParts(mark.parts, parts)) continue
      list.marks.set(id, { parts, clock })
      list.removed.delete(id)
      list.clock = clock
    }
    if (list.marks.size > present.size)
      for (const id of list.marks.keys()) {
        if (present.has(id)) continue
        list.marks.delete(id)
        list.removed.set(id, clock)
        list.clock = clock
      }
    if (list.removed.size > this.#maxRemoved) {
      list.removed.clear()
      list.epoch = randomUUID()
    }
  }
}
