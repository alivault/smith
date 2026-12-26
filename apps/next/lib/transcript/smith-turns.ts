// The work of a turn that is over, as one row: "Worked for 4m 3s". It opens to
// the rows that stood there while the agent worked. What the work made for the
// reader (a widget, a request, a picture) stays in view below it.
// lib/steps-patch.mjs puts this file beside Roam's rows.ts.
import type { EntryRecord } from "@earendil-works/pi-roam/v1/web"
import type { AnyRow } from "./rows.ts"

export type WorkRowOf = {
  readonly kind: "work"
  readonly key: string
  readonly rows: readonly AnyRow[]
  /** When it began and ended. None when its start is not loaded. */
  readonly from: number | undefined
  readonly to: number | undefined
  /** An answer of only thinking in it, which counts as read when this shows. */
  readonly answeredAt: number | undefined
}

const timeOf = (entry: EntryRecord | undefined) =>
  (entry?.model?.[0] as { timestamp?: number } | undefined)?.timestamp ||
  undefined

/** The first and last time in a row of work. */
function times(row: AnyRow): number[] {
  const entries: (EntryRecord | undefined)[] = []
  if (row.kind === "activity")
    for (const step of row.steps)
      if (step.kind === "call") entries.push(step.call.entry, step.call.result)
      else entries.push(step.entry)
  else if (row.kind === "step") entries.push(row.call.entry, row.call.result)
  else if ("entry" in row) entries.push(row.entry)
  return entries.flatMap((entry) => timeOf(entry) ?? [])
}
const isStep = (row: AnyRow) =>
  row.kind === "activity" || row.kind === "step" || row.kind === "thought"
const isWork = (row: AnyRow) =>
  isStep(row) ||
  (row.kind === "answer" && !row.final) ||
  (row.kind === "marker" && row.marks === "compacted") ||
  row.kind === "failed"
/** Has a call without a result: it still runs, or it was cut off. */
const unfinished = (row: AnyRow) =>
  row.kind === "step"
    ? !row.call.result
    : row.kind === "activity" &&
      row.steps.some((step) => step.kind === "call" && !step.call.result)
/** What the row is known by when rows above it change. */
function idOf(row: AnyRow) {
  const step = row.kind === "activity" ? row.steps.at(-1) : undefined
  if (!step) return row.key
  return step.kind === "call" ? step.call.toolCall : `t:${timeOf(step.entry)}`
}
/** The last row of a turn. */
const ends = (row: AnyRow) =>
  (row.kind === "answer" && row.final) ||
  (row.kind === "marker" && row.marks === "stopped") ||
  ((row.kind === "activity" || row.kind === "thought") &&
    row.answeredAt !== undefined)

/**
 * `rows` with the work of each turn that is over in one row. While the agent
 * works (`busy`) its own turn stays open. `kept` has the rows made before, by
 * key: an unchanged one stays the same object.
 */
export function smithTurns(
  rows: readonly AnyRow[],
  busy: boolean,
  reveal: number | undefined,
  isInput: (entry: EntryRecord) => boolean,
  kept: Map<string, WorkRowOf>
): readonly (AnyRow | WorkRowOf)[] {
  const running = busy ? rows.findLastIndex(ends) + 1 : rows.length
  const shown: (AnyRow | WorkRowOf)[] = []
  let part: AnyRow[] = []
  let before: AnyRow | undefined
  const seen = new Set<string>()
  function flush(at: number, answer?: AnyRow) {
    const all = part
    part = []
    // A failure or stop at the end says how the turn went.
    let last = all.length
    while (
      last > 0 &&
      !isStep(all[last - 1]!) &&
      all[last - 1]!.kind !== "answer"
    )
      last--
    const work = all.filter((row, i) => isWork(row) && i < last)
    const end = work.at(-1)
    const key = `work:${end && idOf(end)}`
    const old = kept.get(key)
    if (
      !work.some(isStep) ||
      // It was over before this run began. The page can hear of a step before it
      // hears that the agent works, so one with an open call does not count.
      (at > running && (!old || old.rows.some(unfinished))) ||
      work.some((row) => row.kind === "answer" && row.entry.id === reveal)
    ) {
      shown.push(...all)
      return
    }
    const own = work.flatMap(times)
    const open =
      before === undefined ||
      before.kind === "gap" ||
      (before.kind === "edge" && before.more)
    const start =
      before && "entry" in before && !ends(before)
        ? timeOf(before.entry)
        : undefined
    const from = open ? undefined : (start ?? Math.min(...own))
    const to =
      answer && "entry" in answer ? timeOf(answer.entry) : Math.max(...own)
    const answeredAt = work.reduce<number | undefined>(
      (at, row) => ("answeredAt" in row ? (row.answeredAt ?? at) : at),
      undefined
    )
    const same =
      old?.from === from &&
      old?.to === to &&
      old?.rows.length === work.length &&
      old.rows.every((row, i) => row === work[i])
    const row: WorkRowOf = same
      ? old!
      : { kind: "work", key, rows: work, from, to, answeredAt }
    kept.set(key, row)
    seen.add(key)
    shown.push(row, ...all.filter((row) => !work.includes(row)))
  }
  rows.forEach((row, i) => {
    if (row.kind === "answer" && row.final) flush(i, row)
    else if (
      row.kind === "user" ||
      row.kind === "gap" ||
      row.kind === "edge" ||
      (row.kind === "marker" &&
        row.marks !== "compacted" &&
        row.marks !== "stopped") ||
      (row.kind === "entry" && isInput(row.entry))
    )
      flush(i)
    else {
      part.push(row)
      return
    }
    shown.push(row)
    before = row
  })
  flush(rows.length)
  for (const key of kept.keys()) if (!seen.has(key)) kept.delete(key)
  return shown
}

/** Waiting messages as the agent takes them: the steers, then the follow-ups. */
export const steersFirst = <T extends { readonly mode: string }>(
  waiting: readonly T[]
): readonly T[] => [
  ...waiting.filter(({ mode }) => mode !== "followUp"),
  ...waiting.filter(({ mode }) => mode === "followUp"),
]
