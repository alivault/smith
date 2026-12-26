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
const stepOf = (step: Extract<AnyRow, { kind: "activity" }>["steps"][number]) =>
  step.kind === "call" ? step.call.toolCall : `t:${timeOf(step.entry)}`
/** What the row is known by when rows above it change. */
function idOf(row: AnyRow) {
  const step = row.kind === "activity" ? row.steps.at(-1) : undefined
  return step ? stepOf(step) : row.key
}
/** The steps in a row, by what does not change about them. */
const idsOf = (row: AnyRow) =>
  row.kind === "activity"
    ? row.steps.map(stepOf)
    : row.kind === "step"
      ? [row.call.toolCall]
      : []
/** The last row of a turn. */
const ends = (row: AnyRow) =>
  (row.kind === "answer" && row.final) ||
  (row.kind === "marker" && row.marks === "stopped") ||
  ((row.kind === "activity" || row.kind === "thought") &&
    row.answeredAt !== undefined)

/**
 * `rows` with the work of each turn that is over in one row. While the agent
 * works (`busy`) its own turn stays open. `kept` has the rows made before, by
 * key: an unchanged one stays the same object. `open` has the steps of turns
 * that were open: while the reader is away from the end (`away`) those stay so,
 * or what they read would fold under them as the turn ends and the next message
 * of the queue starts.
 */
export function smithTurns(
  rows: readonly AnyRow[],
  busy: boolean,
  reveal: number | undefined,
  isInput: (entry: EntryRecord) => boolean,
  kept: Map<string, WorkRowOf>,
  open: Set<string>,
  away: boolean
): readonly (AnyRow | WorkRowOf)[] {
  const running = busy ? rows.findLastIndex(ends) + 1 : rows.length
  const shown: (AnyRow | WorkRowOf)[] = []
  let part: AnyRow[] = []
  let before: AnyRow | undefined
  const seen = new Set<string>()
  const watched = away ? new Set(open) : undefined
  open.clear()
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
      (watched?.size &&
        work.some((row) => idsOf(row).some((id) => watched.has(id)))) ||
      work.some((row) => row.kind === "answer" && row.entry.id === reveal)
    ) {
      for (const row of work) for (const id of idsOf(row)) open.add(id)
      shown.push(...all)
      return
    }
    const own = work.flatMap(times)
    const cut =
      before === undefined ||
      before.kind === "gap" ||
      (before.kind === "edge" && before.more)
    const start =
      before && "entry" in before && !ends(before)
        ? timeOf(before.entry)
        : undefined
    const from = cut ? undefined : (start ?? Math.min(...own))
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

/** The keys of the runs that are drawn, by their steps. */
export type RunKeys = Map<string, string>
type Run = Extract<AnyRow, { kind: "activity" }>
const renamed = new WeakMap<Run, Run>()
/**
 * Keeps the key of a run while steps come before and after those it had. Roam
 * names a run by the row before it, so an earlier page gave it another name. It
 * was drawn anew then, and what the reader looked at in it was gone: the scroll
 * jumped far up. In Roam a run is one line, here it can be many screens high.
 */
export function steadyRuns<T extends AnyRow | WorkRowOf>(
  rows: readonly T[],
  keys: RunKeys
): readonly T[] {
  const runs = new Map<T, string | undefined>()
  const used = new Set<string>()
  for (const row of rows) {
    if (row.kind !== "activity") {
      used.add(row.key)
      continue
    }
    const step = row.steps.findLast((step) => keys.has(stepOf(step)))
    const key = step && keys.get(stepOf(step))
    const own = key !== undefined && !used.has(key) ? key : undefined
    if (own) used.add(own)
    runs.set(row, own)
  }
  keys.clear()
  return rows.map((row) => {
    if (row.kind !== "activity") return row
    let key = runs.get(row)
    if (key === undefined) {
      key = used.has(row.key) ? `act:of:${stepOf(row.steps[0]!)}` : row.key
      used.add(key)
    }
    for (const step of row.steps) keys.set(stepOf(step), key)
    if (key === row.key) return row
    // The same object while nothing changed, so it is not drawn again.
    let now = renamed.get(row)
    if (now?.key !== key) renamed.set(row, (now = { ...row, key }))
    return now as T
  })
}

/** Waiting messages as the agent takes them: the steers, then the follow-ups. */
export const steersFirst = <T extends { readonly mode: string }>(
  waiting: readonly T[]
): readonly T[] => [
  ...waiting.filter(({ mode }) => mode !== "followUp"),
  ...waiting.filter(({ mode }) => mode === "followUp"),
]
