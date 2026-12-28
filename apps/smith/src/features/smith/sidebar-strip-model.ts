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

/**
 * OKLCH hues that look clearly different at the same lightness. Amber and
 * blue are not in the list: they are the colors of the status dots.
 */
const HUES = [22, 55, 115, 155, 195, 290, 330]
/** The next color to try is far from the last one, not its neighbor. */
const HUE_STEP = 3

export function projectKey(machineId: string, project: string) {
  return `${machineId}:${project}`
}

/** FNV-1a. */
function hash(text: string) {
  let value = 0x811c9dc5
  for (let index = 0; index < text.length; index += 1)
    value = Math.imul(value ^ text.charCodeAt(index), 0x01000193)
  return (value ^ (value >>> 16)) >>> 0
}

/**
 * The color of each project, by `projectKey`. The key picks the color, so it
 * is the same on each device and after a move in the sidebar. A project whose
 * color is taken gets the next free one; no color repeats before all are used.
 */
export function projectHues(
  sources: ReadonlyArray<{
    machineId: string
    projects: ReadonlyArray<string>
  }>
) {
  const keys = sources
    .flatMap(({ machineId, projects }) =>
      projects.map((project) => projectKey(machineId, project))
    )
    .sort()
  const uses = HUES.map(() => 0)
  const hues = new Map<string, number>()
  for (const key of keys) {
    const least = Math.min(...uses)
    let slot = hash(key) % HUES.length
    while (uses[slot]! > least) slot = (slot + HUE_STEP) % HUES.length
    uses[slot]! += 1
    hues.set(key, HUES[slot]!)
  }
  return hues
}
