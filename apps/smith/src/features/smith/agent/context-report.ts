/** What fills the context of an agent, and how it grew. The pure part. */

export type ContextPartId =
  | "instructions"
  | "tools"
  | "summary"
  | "user"
  | "reports"
  | "replies"
  | "results"
  | "images"

export type ContextDetail = {
  label: string
  tokens: number
  count?: number
  entryId?: string
  /** The section of the system prompt that it is. */
  section?: string
}

export type ContextPart = {
  id: ContextPartId
  tokens: number
  details: Array<ContextDetail>
}

/** The answer of `/api/agent/context`. */
export type ContextReport = {
  parts: Array<ContextPart>
  tokens: number
  /** The provider counted the whole. The parts are always estimates. */
  exact: boolean
  /** Tools that the agent loads when it needs them. */
  deferredTools?: Array<string>
  compactAt?: number
  contextWindow?: number
}

/** One reply: its entry, when it came, and the size of its context. */
export type ContextPoint = [entryId: string, at: number, tokens: number]

export type ContextCompaction = {
  entryId: string
  at: number
  before: number | null
  after: number | null
}

/** The answer of `/api/agent/context/history`. */
export type ContextHistory = {
  points: Array<ContextPoint>
  /** All of them, the oldest first. */
  compactions: Array<ContextCompaction>
  replies: number
}

export const CONTEXT_PARTS: Record<
  ContextPartId,
  { label: string; color: string }
> = {
  instructions: { label: "Instructions", color: "bg-violet-500" },
  tools: { label: "Tool definitions", color: "bg-zinc-400 dark:bg-zinc-500" },
  summary: { label: "Summary of older messages", color: "bg-amber-500" },
  user: { label: "Your messages", color: "bg-primary" },
  reports: { label: "Reports of agents and jobs", color: "bg-pink-500" },
  replies: { label: "Replies and tool calls", color: "bg-teal-500" },
  results: { label: "Tool results", color: "bg-orange-500" },
  images: { label: "Images", color: "bg-red-400" },
}

/** A short count of tokens: `840`, `1.2k`, `119k`, `1M`. */
export function shortTokens(tokens: number) {
  if (tokens < 1000) return String(Math.round(tokens))
  const [value, unit] =
    tokens < 999_500 ? [tokens / 1000, "k"] : [tokens / 1_000_000, "M"]
  return `${value < 9.95 ? value.toFixed(1).replace(/\.0$/, "") : Math.round(value)}${unit}`
}

/** Where the context is full: it compacts there, or its window ends. */
export function contextLimit(
  report: Pick<ContextReport, "compactAt" | "contextWindow">
) {
  return report.compactAt ?? report.contextWindow
}

export type ContextClimb = {
  /** The index of its first point in the chart. */
  start: number
  points: Array<ContextPoint>
}

/** The parts between two compactions (or resets): the chart breaks there. */
export function contextClimbs({
  compactions,
  points,
}: Pick<ContextHistory, "compactions" | "points">): Array<ContextClimb> {
  const climbs: Array<ContextClimb> = []
  let next = 0
  points.forEach((point, index) => {
    let broke = index === 0
    while (
      next < compactions.length &&
      Number(compactions[next].entryId) < Number(point[0])
    ) {
      next += 1
      broke = true
    }
    if (broke) climbs.push({ start: index, points: [point] })
    else climbs[climbs.length - 1].points.push(point)
  })
  return climbs
}

/** Round values for the lines of the chart, from 0 to at least `max`. */
export function axisSteps(max: number) {
  const rough = max / 2
  const power = 10 ** Math.floor(Math.log10(Math.max(1, rough)))
  const step =
    [1, 2, 2.5, 5, 10].map((unit) => unit * power).find((s) => s >= rough) ??
    rough
  return [0, step, step * 2]
}
