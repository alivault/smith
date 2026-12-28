import type { AgentListEntry } from "@/lib/smith/api"
import {
  agentMatchesStatusFilter,
  type AgentStatusFilter,
} from "@/features/smith/agent-status-filter"

/**
 * The pure part of the Projects page (`projects-page.tsx`): what a row says,
 * the order, and the search. The agents come live from the agent sources of
 * the sidebar.
 */

export const PROJECT_STATUSES = [
  "waiting",
  "working",
  "done",
] as const satisfies ReadonlyArray<AgentStatusFilter>

export type ProjectStatus = (typeof PROJECT_STATUSES)[number]

/** What the agents of a project say now. */
export type LiveProject = {
  statuses: Record<ProjectStatus, number>
  /** The agent with the last activity, without subagents. */
  latest?: { id: string; time: number }
}

export function liveProject(
  agents: Iterable<AgentListEntry | undefined>
): LiveProject {
  const statuses = { waiting: 0, working: 0, done: 0 }
  const live: LiveProject = { statuses }
  for (const entry of agents) {
    // A new agent without a message is not on the server yet.
    if (!entry?.id || entry.optimistic) continue
    for (const status of PROJECT_STATUSES)
      if (agentMatchesStatusFilter(entry, status)) statuses[status] += 1
    if (entry.parent) continue
    const time = agentTime(entry)
    if (!live.latest || time > live.latest.time)
      live.latest = { id: entry.id, time }
  }
  return live
}

export function sameLiveProject(left: LiveProject, right: LiveProject) {
  return (
    left.latest?.id === right.latest?.id &&
    left.latest?.time === right.latest?.time &&
    PROJECT_STATUSES.every(
      (status) => left.statuses[status] === right.statuses[status]
    )
  )
}

function agentTime(entry: AgentListEntry) {
  const time = new Date(
    entry.lastMessageAt || entry.modified || entry.lastUserMessageAt || 0
  ).getTime()
  return Number.isNaN(time) ? 0 : time
}

/** Rows by their last activity; the ones without agents stay last. */
export function sortByActivity<Row>(
  rows: ReadonlyArray<Row>,
  timeOf: (row: Row) => number
) {
  const times = new Map(rows.map((row) => [row, timeOf(row)] as const))
  return rows.toSorted(
    (left, right) => (times.get(right) ?? 0) - (times.get(left) ?? 0)
  )
}

/** Each word of the search is in the path or in `more` (machine, branch). */
export function projectMatches(
  query: string,
  project: string,
  more: ReadonlyArray<string>
) {
  const text = [project, ...more].join("\n").toLowerCase()
  return query
    .toLowerCase()
    .replace(/^~\//, "/")
    .split(/\s+/)
    .every((word) => text.includes(word))
}

const inside = (path: string, folder: string) =>
  path === folder || path.startsWith(`${folder.replace(/\/+$/, "")}/`)

/** A project can be a folder in the repository, or hold the repository. */
export function sameRepository(project: string, repositoryRoot: string) {
  return inside(project, repositoryRoot) || inside(repositoryRoot, project)
}
