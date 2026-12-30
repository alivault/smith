import type { AgentListEntry } from "@/lib/smith/api"

export type AgentStatusGroup =
  | "waiting"
  | "done"
  | "working"
  | "pending"
  | "idle"

export function agentStatusGroup(
  entry: Pick<AgentListEntry, "needsInput" | "streaming" | "waiting" | "unread">
): AgentStatusGroup {
  if (entry.needsInput) return "waiting"
  if (entry.streaming) return "working"
  if (entry.waiting) return "pending"
  return entry.unread ? "done" : "idle"
}

export function hasLiveJob(jobs: AgentListEntry["jobs"]) {
  return Boolean(jobs?.some((job) => job.state !== "failed"))
}
