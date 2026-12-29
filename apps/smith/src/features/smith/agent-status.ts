import type { AgentListEntry } from "@/lib/smith/api"

/** The one state of an agent, for the inbox, the strip and the counts. */
export type AgentStatusGroup =
  | "waiting"
  | "done"
  | "working"
  | "pending"
  | "idle"

export function agentStatusGroup(
  entry: Pick<AgentListEntry, "needsInput" | "streaming" | "waiting" | "unread">
): AgentStatusGroup {
  // Waits for an answer of the user.
  if (entry.needsInput) return "waiting"
  // Works now: a model turn or a tool runs.
  if (entry.streaming) return "working"
  // Waits on a job, a timer, or a watch: not done, but not working.
  if (entry.waiting) return "pending"
  return entry.unread ? "done" : "idle"
}

/** Whether an agent has a process that runs now (a green or sky dot). */
export function hasLiveJob(jobs: AgentListEntry["jobs"]) {
  return Boolean(jobs?.some((job) => job.state !== "failed"))
}
