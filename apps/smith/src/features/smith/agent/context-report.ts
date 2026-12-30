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
  section?: string
}

export type ContextPart = {
  id: ContextPartId
  tokens: number
  details: Array<ContextDetail>
}

export type ContextReport = {
  parts: Array<ContextPart>
  tokens: number
  exact: boolean
  deferredTools?: Array<string>
  compactAt?: number
  contextWindow?: number
}

export type ContextPoint = [entryId: string, at: number, tokens: number]

export type ContextCompaction = {
  entryId: string
  at: number
  before: number | null
  after: number | null
}

export type ContextHistory = {
  points: Array<ContextPoint>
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

export function shortTokens(tokens: number) {
  if (tokens < 1000) return String(Math.round(tokens))
  const [value, unit] =
    tokens < 999_500 ? [tokens / 1000, "k"] : [tokens / 1_000_000, "M"]
  return `${value < 9.95 ? value.toFixed(1).replace(/\.0$/, "") : Math.round(value)}${unit}`
}

export function contextLimit(
  report: Pick<ContextReport, "compactAt" | "contextWindow">
) {
  return report.compactAt ?? report.contextWindow
}

export type ContextClimb = {
  start: number
  points: Array<ContextPoint>
}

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

export function contextAxis({
  compactAt,
  contextWindow,
  highest,
}: Pick<ContextReport, "compactAt" | "contextWindow"> & { highest: number }) {
  if (!contextWindow) {
    const lines = axisSteps(highest)
    return { lines, top: lines[2] }
  }
  return {
    lines: [0, compactAt ?? contextWindow / 2, contextWindow],
    top: Math.max(highest, contextWindow),
  }
}

function axisSteps(max: number) {
  const rough = max / 2
  const power = 10 ** Math.floor(Math.log10(Math.max(1, rough)))
  const step =
    [1, 2, 2.5, 5, 10].map((unit) => unit * power).find((s) => s >= rough) ??
    rough
  return [0, step, step * 2]
}
