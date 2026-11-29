/**
 * The rules of the web sidebar for the agent list, without React: the
 * order, the states, the subagent tree, and the Pinned group. They follow
 * `apps/smith/src/features/smith/agent-order.ts`,
 * `agent-status-filter.ts`, and `pinned-agent-tree.ts`.
 */
import type { AgentSummary } from "./types"

/** The key of an agent in the shared sidebar state (pins). */
export function agentKey(agent: Pick<AgentSummary, "path" | "id">) {
  if (agent.path) return `path:${agent.path}`
  return agent.id ? `id:${agent.id}` : ""
}

function time(value: string | undefined) {
  if (!value) return 0
  const parsed = new Date(value).getTime()
  return Number.isFinite(parsed) ? parsed : 0
}

function isUnreadDone(agent: AgentSummary) {
  return Boolean(agent.unread) && !agent.streaming
}

function orderGroup(agent: AgentSummary) {
  if (isUnreadDone(agent)) return 0
  if (agent.streaming) return 1
  return 2
}

/**
 * Finished turns that you did not see first (newest first), then working
 * agents, then the rest. Groups 2 and 3 go by your last message, so rows
 * do not move while agents work.
 */
export function compareAgents(left: AgentSummary, right: AgentSummary) {
  const byGroup = orderGroup(left) - orderGroup(right)
  if (byGroup) return byGroup
  if (isUnreadDone(left)) {
    const byFinish =
      time(right.lastMessageAt || right.modified) -
      time(left.lastMessageAt || left.modified)
    if (byFinish) return byFinish
  }
  return (
    time(right.lastUserMessageAt || right.modified || right.lastMessageAt) -
      time(left.lastUserMessageAt || left.modified || left.lastMessageAt) ||
    time(right.modified) - time(left.modified)
  )
}

export function sortAgents(agents: AgentSummary[]) {
  return [...agents].sort(compareAgents)
}

export type StatusFilter = "waiting" | "working" | "pending" | "done" | "live"

export const STATUS_FILTERS: StatusFilter[] = [
  "waiting",
  "working",
  "pending",
  "done",
  "live",
]

export function hasLiveJob(agent: AgentSummary) {
  return Boolean(agent.jobs?.some((job) => job.state !== "failed"))
}

export function matchesStatus(agent: AgentSummary, filter: StatusFilter) {
  switch (filter) {
    case "working":
      return Boolean(agent.streaming && !agent.needsInput)
    case "pending":
      return Boolean(agent.waiting && !agent.streaming && !agent.needsInput)
    case "waiting":
      return Boolean(agent.needsInput)
    case "done":
      return Boolean(
        agent.unread && !agent.streaming && !agent.needsInput && !agent.waiting
      )
    case "live":
      return hasLiveJob(agent)
  }
}

export function matchesAnyStatus(
  agent: AgentSummary,
  filters: readonly StatusFilter[] | null
) {
  return !filters || filters.some((filter) => matchesStatus(agent, filter))
}

export type StatusGroup = "waiting" | "done" | "working" | "pending" | "idle"

/** The agents that need you come first. */
export const STATUS_GROUPS: StatusGroup[] = [
  "waiting",
  "done",
  "working",
  "pending",
  "idle",
]

export function statusGroup(agent: AgentSummary): StatusGroup {
  if (matchesStatus(agent, "waiting")) return "waiting"
  if (matchesStatus(agent, "working")) return "working"
  if (matchesStatus(agent, "pending")) return "pending"
  if (matchesStatus(agent, "done")) return "done"
  return "idle"
}

export const STATUS_LABELS: Record<StatusFilter | StatusGroup, string> = {
  waiting: "Waiting for You",
  done: "Done",
  working: "Working",
  pending: "Pending",
  idle: "Idle",
  live: "Live Jobs",
}

/** A row of a list: an agent and its subagent depth. */
export type AgentRow = { agent: AgentSummary; depth: number }

/** The most levels that a list indents. */
const MAX_DEPTH = 4

/**
 * Each subagent after its parent, in list order. A subagent whose parent
 * is not in the list is a top-level row.
 */
export function nestSubagents(agents: AgentSummary[]): AgentRow[] {
  const ids = new Set(agents.map((agent) => agent.id))
  const children = new Map<string, AgentSummary[]>()
  const roots: AgentSummary[] = []
  for (const agent of agents) {
    if (agent.parent && agent.parent !== agent.id && ids.has(agent.parent)) {
      const list = children.get(agent.parent) ?? []
      list.push(agent)
      children.set(agent.parent, list)
    } else roots.push(agent)
  }
  const rows: AgentRow[] = []
  const seen = new Set<string>()
  const visit = (agent: AgentSummary, depth: number) => {
    if (seen.has(agent.id)) return
    seen.add(agent.id)
    rows.push({ agent, depth: Math.min(depth, MAX_DEPTH) })
    for (const child of children.get(agent.id) ?? []) visit(child, depth + 1)
  }
  for (const root of roots) visit(root, 0)
  // Agents in a parent loop have no root: show them at the top level.
  for (const agent of agents) visit(agent, 0)
  return rows
}

/**
 * The Pinned group: each pinned agent with its subagent tree. A pinned
 * agent under another pinned agent shows only in that agent's tree.
 */
export function pinnedRows(
  all: AgentSummary[],
  pinnedKeys: readonly string[]
): AgentRow[] {
  const byKey = new Map(all.map((agent) => [agentKey(agent), agent]))
  const byId = new Map(all.map((agent) => [agent.id, agent]))
  const children = new Map<string, AgentSummary[]>()
  for (const agent of sortAgents(all)) {
    if (!agent.parent || agent.parent === agent.id || !byId.has(agent.parent))
      continue
    const list = children.get(agent.parent) ?? []
    list.push(agent)
    children.set(agent.parent, list)
  }
  const pinned = new Set(pinnedKeys)
  const hasPinnedAbove = (agent: AgentSummary) => {
    const seen = new Set([agent.id])
    let parent = agent.parent ? byId.get(agent.parent) : undefined
    while (parent && !seen.has(parent.id)) {
      if (pinned.has(agentKey(parent))) return true
      seen.add(parent.id)
      parent = parent.parent ? byId.get(parent.parent) : undefined
    }
    return false
  }
  const rows: AgentRow[] = []
  const drawn = new Set<string>()
  const visit = (agent: AgentSummary, depth: number) => {
    if (drawn.has(agent.id)) return
    drawn.add(agent.id)
    rows.push({ agent, depth: Math.min(depth, MAX_DEPTH) })
    for (const child of children.get(agent.id) ?? []) visit(child, depth + 1)
  }
  for (const key of pinnedKeys) {
    const agent = byKey.get(key)
    if (agent && !hasPinnedAbove(agent)) visit(agent, 0)
  }
  return rows
}

/** The first `count` rows, then every busy row further down, in order. */
export function withBusyRows(rows: AgentRow[], count: number) {
  if (count >= rows.length) return rows
  return rows.filter(
    (row, index) =>
      index < count ||
      matchesStatus(row.agent, "working") ||
      matchesStatus(row.agent, "pending") ||
      matchesStatus(row.agent, "waiting")
  )
}

/** The counts of a project or a list, for the headers. */
export function statusCounts(agents: AgentSummary[]) {
  const counts: Record<StatusFilter, number> = {
    waiting: 0,
    working: 0,
    pending: 0,
    done: 0,
    live: 0,
  }
  for (const agent of agents)
    for (const filter of STATUS_FILTERS)
      if (matchesStatus(agent, filter)) counts[filter] += 1
  return counts
}

/** The working subagents of `agents`, which would lose their reports. */
export function workingSubagents(agents: AgentSummary[], all: AgentSummary[]) {
  const ids = new Set(agents.map((agent) => agent.id))
  const found: AgentSummary[] = []
  let changed = true
  const inTree = new Set(ids)
  while (changed) {
    changed = false
    for (const agent of all) {
      if (agent.parent && inTree.has(agent.parent) && !inTree.has(agent.id)) {
        inTree.add(agent.id)
        changed = true
        if (agent.streaming) found.push(agent)
      }
    }
  }
  return found
}
