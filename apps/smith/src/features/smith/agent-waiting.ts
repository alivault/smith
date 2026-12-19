export const PENDING_AGENTS_LABEL =
  "Waiting for subagents, jobs, timers, or watches"

export function agentWaitingLabel(waiting: string) {
  return waiting === "subagents"
    ? "Waiting for subagents"
    : `Waiting on ${waiting}`
}
