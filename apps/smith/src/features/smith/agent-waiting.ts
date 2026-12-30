export const PENDING_AGENTS_LABEL =
  "Waiting for subagents, jobs, timers, or watches"

export function agentWaitingLabel(waiting: string) {
  return waiting === "subagents"
    ? "Waiting for subagents"
    : `Waiting on ${waiting}`
}

/**
 * The tab that shows what the agent waits on. The label of the server starts
 * with it, for example "a job (build) and 2 timers (…)": the first one wins.
 */
export function agentWaitingTab(waiting: string) {
  const kind = /^(?:a|\d+) (job|timer|watch)/.exec(waiting)?.[1]
  if (kind === "job") return "plugin:jobs"
  return kind ? "plugin:timers" : "plugin:subagents"
}

/**
 * The header says "Waiting" only when the button of the subagents above the
 * composer does not already: it shows the state of a subagent that works, asks or
 * waits. A wait for subagents that are all done has no other sign.
 */
export function headerShowsWaiting(waiting: string, activeSubagents: boolean) {
  return Boolean(waiting) && !(waiting === "subagents" && activeSubagents)
}
