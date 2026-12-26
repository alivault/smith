export type Mode = "steer" | "followUp"
export type Waiting = { readonly id: number; readonly mode: Mode }

/** What stands in the conversation: each kind's line, then its messages. */
export type Slot = Mode | Waiting
export const slotsOf = (rows: readonly Waiting[]): Slot[] => [
  "steer",
  ...rows.filter(({ mode }) => mode === "steer"),
  "followUp",
  ...rows.filter(({ mode }) => mode === "followUp"),
]

/**
 * Where the message at `from` goes when it stands at `to`. The line above it
 * says how it waits, and nothing goes above the first line.
 */
export function placed(slots: readonly Slot[], from: number, to: number) {
  const moved = slots[from]
  if (typeof moved !== "object" || from === to || to < 1 || to >= slots.length)
    return
  const rest = slots.filter((slot) => slot !== moved)
  const mode: Mode = rest.indexOf("followUp") < to ? "followUp" : "steer"
  const next = rest[to]
  return {
    item: moved.id,
    mode,
    before: typeof next === "object" ? next.id : null,
  }
}

type Item = { id: number; mode: string }
/** Does that in the agent's own list. False when one of the two is gone. */
export function moveItem(
  items: Item[],
  { item, before, mode }: { item: number; before: number | null; mode: Mode }
) {
  const at = items.findIndex((each) => each.id === item)
  if (at < 0 || items[at]!.mode === "write" || before === item) return false
  if (before !== null && !items.some((each) => each.id === before)) return false
  // A copy: what was taken out of a document can't be put back.
  const moved = { ...(JSON.parse(JSON.stringify(items[at])) as Item), mode }
  items.splice(at, 1)
  const to = items.findIndex((each) => each.id === before)
  items.splice(to < 0 ? items.length : to, 0, moved)
  return true
}
