import type { AgentStatusGroup } from "@/features/smith/agent-status-filter"

/**
 * The pure part of the icon strip that stays when the left sidebar
 * collapses (see `sidebar-strip.tsx`).
 */

/** The agents of a project in each state, as the sidebar counts them. */
type StatusCounts = Record<Exclude<AgentStatusGroup, "idle">, number>

/** The dot of a project icon: what its agents want from you comes first. */
export function stripProjectStatus(
  counts: StatusCounts
): "waiting" | "done" | "working" | null {
  if (counts.waiting > 0) return "waiting"
  if (counts.done > 0) return "done"
  if (counts.working > 0) return "working"
  return null
}

/** The states of a project in words. Empty when all its agents are idle. */
export function stripStatusText(counts: StatusCounts) {
  return [
    counts.waiting > 0 ? `${counts.waiting} waiting for you` : "",
    counts.done > 0 ? `${counts.done} done` : "",
    counts.working > 0 ? `${counts.working} working` : "",
  ]
    .filter(Boolean)
    .join(", ")
}

/**
 * The groups of the strip: the machines that have projects, in the order of
 * the sidebar. A machine has a label only when there is more than one group
 * to tell apart.
 */
export function stripGroups<
  T extends { machineId: string; projects: ReadonlyArray<string> },
>(sources: ReadonlyArray<T>, machineLabels: ReadonlyMap<string, string>) {
  const groups = sources.filter((source) => source.projects.length > 0)
  return groups.map((source) => ({
    source,
    machineLabel:
      groups.length > 1
        ? (machineLabels.get(source.machineId) ?? source.machineId)
        : "",
  }))
}
