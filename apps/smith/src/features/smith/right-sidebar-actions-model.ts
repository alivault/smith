import type { GhRun } from "@/lib/smith/api"

export type RunState =
  | "queued"
  | "running"
  | "success"
  | "failure"
  | "cancelled"
  | "skipped"

const FAILED = new Set([
  "failure",
  "timed_out",
  "startup_failure",
  "action_required",
])
const SKIPPED = new Set(["skipped", "neutral", "stale"])

export function runState(item: {
  status: string
  conclusion: string
}): RunState {
  const status = item.status.toLowerCase()
  const conclusion = item.conclusion.toLowerCase()
  if (status !== "completed") {
    if (status === "in_progress") return "running"
    return conclusion ? stateOfConclusion(conclusion) : "queued"
  }
  return stateOfConclusion(conclusion)
}

function stateOfConclusion(conclusion: string): RunState {
  if (conclusion === "success") return "success"
  if (FAILED.has(conclusion)) return "failure"
  if (conclusion === "cancelled") return "cancelled"
  if (SKIPPED.has(conclusion)) return "skipped"
  return conclusion ? "success" : "queued"
}

export function isActiveState(state: RunState) {
  return state === "queued" || state === "running"
}

export function isRunActive(item: { status: string; conclusion: string }) {
  return isActiveState(runState(item))
}

export const RUN_STATE_TITLES: Record<RunState, string> = {
  queued: "Queued",
  running: "In progress",
  success: "Succeeded",
  failure: "Failed",
  cancelled: "Cancelled",
  skipped: "Skipped",
}

export function sortRuns<T extends GhRun>(runs: Array<T>) {
  const time = (run: GhRun) => Date.parse(run.createdAt) || 0
  return [...runs].sort(
    (a, b) =>
      Number(isRunActive(b)) - Number(isRunActive(a)) ||
      time(b) - time(a) ||
      b.databaseId - a.databaseId
  )
}

export function formatDuration(
  startedAt: string,
  completedAt: string,
  now = Date.now()
) {
  const start = Date.parse(startedAt)
  if (!Number.isFinite(start) || start <= 0) return ""
  const parsedEnd = Date.parse(completedAt)
  const end = Number.isFinite(parsedEnd) && parsedEnd > 0 ? parsedEnd : now
  const seconds = Math.max(0, Math.round((end - start) / 1000))
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`
}

const EVENT_TITLES: Record<string, string> = {
  push: "Push",
  pull_request: "Pull request",
  pull_request_target: "Pull request",
  workflow_dispatch: "Manual",
  schedule: "Schedule",
  release: "Release",
  merge_group: "Merge queue",
  workflow_run: "Workflow run",
  repository_dispatch: "Dispatch",
}

export function eventTitle(event: string) {
  return EVENT_TITLES[event] ?? event.replace(/_/g, " ")
}
