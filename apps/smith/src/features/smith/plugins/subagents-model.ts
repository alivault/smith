import type { AgentStatusGroup } from "@/features/smith/agent-status"

export const ROWS_IN_CHUNK = 25
export const FINISHED_AT_FIRST = 20

const LINES_IN_ROW = 3.4
const LINES_OF_BRANCH = 0.8

export function isFinished(status: AgentStatusGroup) {
  return status === "done" || status === "idle"
}

export function shownSubagents<T extends { lastMessageAt?: number }>(
  subagents: ReadonlyArray<T>,
  finished: (subagent: T) => boolean,
  showsOlder: boolean
) {
  const active: Array<T> = []
  const done: Array<T> = []
  for (const subagent of subagents)
    (finished(subagent) ? done : active).push(subagent)
  done.sort(
    (left, right) => (right.lastMessageAt ?? 0) - (left.lastMessageAt ?? 0)
  )
  const olderCount = showsOlder ? 0 : done.length - FINISHED_AT_FIRST
  return {
    shown: [
      ...active,
      ...(olderCount > 0 ? done.slice(0, FINISHED_AT_FIRST) : done),
    ],
    olderCount: Math.max(0, olderCount),
  }
}

export function chunksOf<T>(items: ReadonlyArray<T>, size: number) {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, index) =>
    items.slice(index * size, (index + 1) * size)
  )
}

export function linesOfRows(
  subagents: ReadonlyArray<{ worktreeBranch?: string }>
) {
  return subagents.reduce(
    (lines, { worktreeBranch }) =>
      lines + LINES_IN_ROW + (worktreeBranch ? LINES_OF_BRANCH : 0),
    0
  )
}
