import type { AgentJob, AgentListEntry } from "@/lib/smith/api"
import {
  agentMatchesStatusFilter,
  hasLiveJob,
  type AgentStatusFilter,
} from "@/features/smith/agent-status-filter"

/**
 * The pure part of the Projects page (`projects-page.tsx`): what a row says,
 * the order, and the search. The agents come live from the agent sources of
 * the sidebar. The server adds what the page does not know
 * (`GET /api/projects/overview`); an older server does not, and then a row
 * says only what its agents say.
 */

export type ProjectStatus = Exclude<AgentStatusFilter, "live">

export const PROJECT_STATUSES: ReadonlyArray<ProjectStatus> = [
  "waiting",
  "working",
  "pending",
  "done",
]

type LatestAgent = { id: string; title: string; time: number }

type RunningJob = AgentJob & { agentId: string; agentTitle: string }

/** The answer for one project of `GET /api/projects/overview`. */
export type ProjectOverview = {
  /** `unknown`: the disk does not answer. */
  folder: "ok" | "missing" | "unknown"
  /** Without subagents. */
  agentCount: number
  latest?: LatestAgent
  /** Also the jobs of archived agents and of subagents. */
  jobs: Array<RunningJob>
  /** The worktrees that Smith made for the project. */
  worktrees: number
  servers: Array<{ port: number; label?: string; agentId?: string }>
}

/** What the agents of a project say now. */
export type LiveProject = {
  statuses: Record<ProjectStatus, number>
  /** Without subagents. */
  agentCount: number
  latest?: LatestAgent
  jobs: Array<RunningJob>
  /** The agents that the page knows, also subagents. */
  agentIds: Array<string>
}

export function liveProject(
  agents: Iterable<AgentListEntry | undefined>
): LiveProject {
  const statuses = { waiting: 0, working: 0, pending: 0, done: 0 }
  const live: LiveProject = { statuses, agentCount: 0, jobs: [], agentIds: [] }
  for (const entry of agents) {
    // A new agent without a message is not on the server yet.
    if (!entry?.id || entry.optimistic) continue
    live.agentIds.push(entry.id)
    for (const status of PROJECT_STATUSES)
      if (agentMatchesStatusFilter(entry, status)) statuses[status] += 1
    if (hasLiveJob(entry.jobs))
      for (const job of entry.jobs ?? [])
        if (job.state !== "failed")
          live.jobs.push({ ...job, agentId: entry.id, agentTitle: entry.title })
    if (entry.parent) continue
    live.agentCount += 1
    const time = agentTime(entry)
    if (!live.latest || time > live.latest.time)
      live.latest = { id: entry.id, title: entry.title, time }
  }
  return live
}

export function sameLiveProject(left: LiveProject, right: LiveProject) {
  return left === right || JSON.stringify(left) === JSON.stringify(right)
}

function agentTime(entry: AgentListEntry) {
  const time = new Date(
    entry.lastMessageAt || entry.modified || entry.lastUserMessageAt || 0
  ).getTime()
  return Number.isNaN(time) ? 0 : time
}

/**
 * The agents of a project in one answer: the live ones win, because the
 * overview can be some seconds old. The overview knows the agents that the
 * page does not: a machine summary has at most 200 agents.
 */
export function mergeProject(
  live: LiveProject,
  overview: ProjectOverview | undefined
) {
  const known = new Set(live.agentIds)
  const latest =
    overview?.latest &&
    !known.has(overview.latest.id) &&
    overview.latest.time > (live.latest?.time ?? 0)
      ? overview.latest
      : live.latest
  return {
    agentCount: overview?.agentCount ?? live.agentCount,
    latest,
    jobs: [
      ...live.jobs,
      ...(overview?.jobs ?? []).filter((job) => !known.has(job.agentId)),
    ],
  }
}

/** Projects by their last activity; the ones without agents stay last. */
export function sortByActivity(
  projects: ReadonlyArray<string>,
  timeOf: (project: string) => number
) {
  const times = new Map(
    projects.map((project) => [project, timeOf(project)] as const)
  )
  return projects.toSorted(
    (left, right) => (times.get(right) ?? 0) - (times.get(left) ?? 0)
  )
}

/** Each word of the search is in the name, the path, or `more` (a branch). */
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

/**
 * A path in two parts: when there is no space, the start gives way, and the
 * last two folders stay.
 */
export function splitPath(path: string): [start: string, end: string] {
  const name = path.lastIndexOf("/")
  const parent = path.lastIndexOf("/", name - 1)
  return name > 0 && parent > 0
    ? [path.slice(0, parent), path.slice(parent)]
    : ["", path]
}

const inside = (path: string, folder: string) =>
  path === folder || path.startsWith(`${folder.replace(/\/+$/, "")}/`)

/** A project can be a folder in the repository, or hold the repository. */
export function sameRepository(project: string, repositoryRoot: string) {
  return inside(project, repositoryRoot) || inside(repositoryRoot, project)
}

const plural = (count: number, one: string, many = `${one}s`) =>
  `${count} ${count === 1 ? one : many}`

export const agentCountText = (count: number) =>
  count === 0 ? "No agents" : plural(count, "agent")

export const worktreeCountText = (count: number) => plural(count, "worktree")

export const jobCountText = (count: number) => plural(count, "job")

/** The projects of all machines in one line, without the zeros. */
export function projectsSummary(
  projects: number,
  statuses: Pick<LiveProject["statuses"], "waiting" | "working">,
  more: ReadonlyArray<string>
) {
  const { waiting, working } = statuses
  return [
    plural(projects, "project"),
    ...(waiting > 0
      ? [`${plural(waiting, "agent waits", "agents wait")} for you`]
      : []),
    ...(working > 0 ? [plural(working, "agent works", "agents work")] : []),
    ...more,
  ].join(" · ")
}
