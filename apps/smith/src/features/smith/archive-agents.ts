import type { AgentListEntry } from "@/lib/smith/api"

export type ArchiveAgentsResult = boolean | "confirm"

export function agentTitle(entry: AgentListEntry) {
  return entry.title || "New agent"
}

export function workingAgents(targets: Array<AgentListEntry>) {
  return targets.filter((target) => target.streaming)
}

export function workingAgentsMessage(working: Array<AgentListEntry>) {
  return working.length === 1
    ? `"${agentTitle(working[0]!)}" is working. Stop it before you archive it.`
    : `${working.length} agents are working. Stop them before you archive them.`
}

export function workingSubagents(
  targets: Array<AgentListEntry>,
  agents: Array<AgentListEntry>
) {
  const targetIds = new Set(targets.flatMap((target) => target.id ?? []))
  return agents.filter(
    (agent) =>
      agent.parent &&
      targetIds.has(agent.parent) &&
      !(agent.id && targetIds.has(agent.id)) &&
      (agent.streaming || agent.waiting)
  )
}

export function archivedAgentsMessage(targets: Array<AgentListEntry>) {
  return targets.length === 1
    ? `Archived "${agentTitle(targets[0]!)}"`
    : `Archived ${targets.length} agents`
}

export function restoredAgentsMessage(targets: Array<AgentListEntry>) {
  return targets.length === 1
    ? `Restored "${agentTitle(targets[0]!)}"`
    : `Restored ${targets.length} agents`
}
