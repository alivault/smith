export type Mode = "steer" | "followUp"
export type Waiting = { readonly id: number; readonly mode: Mode }

/**
 * Where message `from` goes when it stands at `to`. Steers are always above
 * follow-ups, so above a steer it is one too, and below a follow-up as well.
 * Between the two it stays what it is.
 */
export function placed(rows: readonly Waiting[], from: number, to: number) {
  const moved = rows[from]
  if (!moved || from === to || to < 0 || to >= rows.length) return
  const rest = rows.filter((row) => row !== moved)
  const next = rest[to]
  const mode: Mode =
    next?.mode === "steer"
      ? "steer"
      : rest[to - 1]?.mode === "followUp"
        ? "followUp"
        : moved.mode
  return {
    item: moved.id,
    mode,
    before: next?.mode === mode ? next.id : null,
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
