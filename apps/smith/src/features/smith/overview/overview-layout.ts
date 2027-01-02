import type { OverviewNode } from "@/features/smith/overview/overview-forest"

export type OverviewPlace = {
  node: OverviewNode
  parentKey?: string
  isRoot: boolean
  x: number
  y: number
  width: number
  height: number
}

export type OverviewBounds = { width: number; height: number }

export type OverviewScene = {
  places: ReadonlyArray<OverviewPlace>
  bounds: OverviewBounds
}

export const CARD = { width: 248, height: 100 }
const ROW = { width: 216, height: 34 }
const ROW_GAP = 10
const CARD_TO_ROW = 190
const ROW_TO_ROW = 100
const TREE_GAP = 40
const STACK_GAP = 120
const CARD_GAP = 24
const MAX_STACKS = 4
const REPACK_GAIN = 1.35

type Tree = { places: Array<OverviewPlace>; width: number; height: number }

function placeTree(root: OverviewNode): Tree {
  const places: Array<OverviewPlace> = []
  let width = 0
  const place = (
    node: OverviewNode,
    x: number,
    top: number,
    parentKey?: string
  ): number => {
    const isRoot = parentKey === undefined
    const size = isRoot ? CARD : ROW
    const childX = x + size.width + (isRoot ? CARD_TO_ROW : ROW_TO_ROW)
    const rows = heightOf(node, isRoot)
    const own: OverviewPlace = {
      node,
      isRoot,
      ...(parentKey === undefined ? {} : { parentKey }),
      x,
      y: top + (rows - size.height) / 2,
      ...size,
    }
    places.push(own)
    width = Math.max(width, x + size.width)
    let childTop = top + (rows - childrenHeight(node)) / 2
    for (const child of node.children)
      childTop += place(child, childX, childTop, node.key) + ROW_GAP
    return rows
  }
  const height = place(root, 0, 0)
  return { places, width, height }
}

function childrenHeight(node: OverviewNode): number {
  return node.children.reduce(
    (sum, child, index) =>
      sum + heightOf(child, false) + (index > 0 ? ROW_GAP : 0),
    0
  )
}

function heightOf(node: OverviewNode, isRoot: boolean): number {
  return Math.max((isRoot ? CARD : ROW).height, childrenHeight(node))
}

function moved(places: ReadonlyArray<OverviewPlace>, x: number, y: number) {
  return places.map((place) => ({ ...place, x: place.x + x, y: place.y + y }))
}

function fitZoom({ width, height }: OverviewBounds, view: OverviewBounds) {
  return Math.min(view.width / width, view.height / height)
}

export class OverviewLayout {
  readonly #order = new Map<string, number>()
  #nextOrder = 0
  readonly #stackOf = new Map<string, number>()
  #stacks = 1
  readonly #slotOf = new Map<string, number>()
  #columns = 1

  scene(
    forest: ReadonlyArray<OverviewNode>,
    view: OverviewBounds
  ): OverviewScene {
    for (const { key } of forest)
      if (!this.#order.has(key)) this.#order.set(key, this.#nextOrder++)
    const ordered = forest.toSorted(
      (left, right) => this.#order.get(left.key)! - this.#order.get(right.key)!
    )
    const trees = ordered
      .filter((root) => root.children.length > 0)
      .map(placeTree)
    const cards = ordered.filter((root) => root.children.length === 0)
    this.#forgetMissing(forest)

    const stacked = this.#stackTrees(trees, view)
    const grid = this.#gridCards(cards, stacked.bounds, view)
    const top = stacked.bounds.height > 0 ? TREE_GAP : 0
    return {
      places: [
        ...stacked.places,
        ...moved(grid.places, 0, stacked.bounds.height + top),
      ],
      bounds: {
        width: Math.max(stacked.bounds.width, grid.bounds.width),
        height:
          stacked.bounds.height +
          (grid.bounds.height > 0 ? top + grid.bounds.height : 0),
      },
    }
  }

  #forgetMissing(forest: ReadonlyArray<OverviewNode>) {
    const roots = new Map(forest.map((root) => [root.key, root]))
    for (const key of this.#order.keys())
      if (!roots.has(key)) this.#order.delete(key)
    for (const key of this.#stackOf.keys())
      if (!roots.get(key)?.children.length) this.#stackOf.delete(key)
    for (const key of this.#slotOf.keys())
      if (roots.get(key)?.children.length !== 0) this.#slotOf.delete(key)
  }

  #stackTrees(trees: ReadonlyArray<Tree>, view: OverviewBounds): OverviewScene {
    if (trees.length === 0) return { places: [], bounds: EMPTY }
    const pack = (stacks: number, keep: boolean) =>
      packTrees(trees, stacks, keep ? this.#stackOf : new Map())
    let chosen = pack(this.#stacks, true)
    let chosenStacks = this.#stacks
    const isNew = this.#stackOf.size === 0
    for (
      let stacks = 1;
      stacks <= Math.min(MAX_STACKS, trees.length);
      stacks++
    ) {
      const next = pack(stacks, false)
      const gain = fitZoom(next.bounds, view) / fitZoom(chosen.bounds, view)
      if (gain > (isNew ? 1 : REPACK_GAIN)) {
        chosen = next
        chosenStacks = stacks
      }
    }
    this.#stacks = chosenStacks
    this.#stackOf.clear()
    for (const [key, stack] of chosen.stackOf) this.#stackOf.set(key, stack)
    return chosen
  }

  #gridCards(
    cards: ReadonlyArray<OverviewNode>,
    above: OverviewBounds,
    view: OverviewBounds
  ): OverviewScene {
    if (cards.length === 0) return { places: [], bounds: EMPTY }
    const used = new Set(this.#slotOf.values())
    const isSparse = Math.max(-1, ...used) + 1 > 2 * cards.length + 2
    if (isSparse) {
      this.#slotOf.clear()
      used.clear()
    }
    let free = 0
    for (const { key } of cards) {
      if (this.#slotOf.has(key)) continue
      while (used.has(free)) free += 1
      this.#slotOf.set(key, free)
      used.add(free)
    }
    const slots = Math.max(...used) + 1
    const sizeWith = (columns: number): OverviewBounds => {
      const rows = Math.ceil(slots / columns)
      return {
        width: Math.min(columns, slots) * (CARD.width + CARD_GAP) - CARD_GAP,
        height: rows * (CARD.height + CARD_GAP) - CARD_GAP,
      }
    }
    const zoomWith = (columns: number) => {
      const size = sizeWith(columns)
      return fitZoom(
        {
          width: Math.max(above.width, size.width),
          height: above.height + size.height,
        },
        view
      )
    }
    let columns = Math.max(1, this.#columns)
    for (let next = 1; next <= Math.min(8, slots); next++)
      if (
        zoomWith(next) >
        zoomWith(columns) * (used.size > 1 && this.#columns > 1 ? 1.15 : 1)
      )
        columns = next
    this.#columns = columns
    return {
      places: cards.map((node) => {
        const slot = this.#slotOf.get(node.key)!
        return {
          node,
          isRoot: true,
          x: (slot % columns) * (CARD.width + CARD_GAP),
          y: Math.floor(slot / columns) * (CARD.height + CARD_GAP),
          ...CARD,
        }
      }),
      bounds: sizeWith(columns),
    }
  }
}

const EMPTY: OverviewBounds = { width: 0, height: 0 }

function packTrees(
  trees: ReadonlyArray<Tree>,
  stackCount: number,
  kept: ReadonlyMap<string, number>
) {
  const stacks = Array.from({ length: stackCount }, () => ({
    height: 0,
    width: 0,
    trees: [] as Array<Tree>,
  }))
  const stackOf = new Map<string, number>()
  for (const tree of trees) {
    const key = tree.places[0]!.node.key
    const shortest = stacks.reduce(
      (best, stack, index) =>
        stack.height < stacks[best]!.height ? index : best,
      0
    )
    const index = Math.min(kept.get(key) ?? shortest, stackCount - 1)
    const stack = stacks[index]!
    stackOf.set(key, index)
    stack.height += tree.height + (stack.trees.length > 0 ? TREE_GAP : 0)
    stack.width = Math.max(stack.width, tree.width)
    stack.trees.push(tree)
  }
  const places: Array<OverviewPlace> = []
  let x = 0
  for (const stack of stacks) {
    if (stack.trees.length === 0) continue
    let y = 0
    for (const tree of stack.trees) {
      places.push(...moved(tree.places, x, y))
      y += tree.height + TREE_GAP
    }
    x += stack.width + STACK_GAP
  }
  return {
    places,
    stackOf,
    bounds: {
      width: x - STACK_GAP,
      height: Math.max(...stacks.map((stack) => stack.height)),
    },
  }
}
