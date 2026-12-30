/** What the rows of the Timers tab say about a timer or a watch. Pure. */
import { relativeTime, timeSpan } from "@/features/smith/agent/relative-time"

export type TimerItem = {
  id: string
  kind: "timer" | "watch"
  label: string
  message: string
  /** `failed`: a watch that timed out. */
  status: "pending" | "done" | "cancelled" | "failed"
  createdAt?: number
  nextAt?: number
  every?: string
  cron?: string
  timeoutAt?: number
  lastAt?: number
  lastOutput?: string
  endedAt?: number
}

const nextTime = ({ nextAt }: TimerItem, now: number) =>
  nextAt && nextAt > now ? relativeTime(nextAt, now) : "now"

/**
 * The time at the right of a row: when a timer goes off ("in 2h"), how long a
 * watch waits ("4m"), or when it ended ("2h ago", "Timed out 2h ago").
 */
export function timerRowTime(item: TimerItem, now: number) {
  if (item.status === "pending")
    return item.kind === "watch" && item.createdAt
      ? timeSpan(now - item.createdAt)
      : nextTime(item, now)
  const ended = relativeTime(item.endedAt, now)
  if (item.status === "failed") return `Timed out ${ended}`.trim()
  if (item.status === "cancelled") return `Cancelled ${ended}`.trim()
  return ended || "Done"
}

/** The items after the user stopped one: it shows at once as cancelled. */
export function withCancelled(items: TimerItem[], id: string, now: number) {
  return items.map((item) =>
    item.id === id && item.status === "pending"
      ? { ...item, status: "cancelled" as const, endedAt: now }
      : item
  )
}

/** The lines about time in an open row, as pairs of a name and a value. */
export function timerFacts(item: TimerItem, now: number) {
  const facts: Array<[string, string]> = []
  if (item.status !== "pending") {
    if (item.createdAt && item.endedAt)
      facts.push(["Waited", timeSpan(item.endedAt - item.createdAt)])
    return facts
  }
  const repeat = item.every
    ? `, then every ${item.every}`
    : item.cron
      ? `, then by cron ${item.cron}`
      : ""
  facts.push([
    item.kind === "watch" ? "Next check" : "Goes off",
    `${nextTime(item, now)}${repeat}`,
  ])
  if (item.timeoutAt)
    facts.push(["Gives up", relativeTime(item.timeoutAt, now)])
  return facts
}

/**
 * The newest output of a watch, without its first line "exit 1": for a watch,
 * that only means "not yet", but it looks like an error.
 */
export function watchOutput(item: TimerItem) {
  if (item.kind !== "watch") return ""
  return (item.lastOutput ?? "").replace(/^exit \d+(\n|$)/, "").trim()
}
