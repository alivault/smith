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

/** The label without the names in parentheses, which can have some too. */
function withoutNames(label: string) {
  let depth = 0
  let text = ""
  for (const character of label) {
    if (character === "(") depth += 1
    else if (character === ")") depth -= 1
    else if (depth === 0) text += character
  }
  // A name with only one parenthesis: the full label is better than a part.
  return depth === 0 ? text.replace(/ {2,}/g, " ").trim() : label
}

/**
 * The short text of the button above the composer: the name of the one job,
 * timer or watch ("Waiting on build"), else only what they are ("Waiting on a
 * watch and 2 jobs").
 */
export function agentWaitingText(waiting: string) {
  const name = /^a (?:job|timer|watch) \((.+)\)$/.exec(waiting)?.[1]
  return name && !name.includes(") and ")
    ? `Waiting on ${name}`
    : withoutNames(agentWaitingLabel(waiting))
}

/**
 * The wait has its own button only when the button of the subagents next to
 * it does not show it already: that has the state of a subagent that works,
 * asks or waits. A wait for subagents that are all done has no other sign.
 */
export function waitingHasButton(waiting: string, activeSubagents: boolean) {
  return Boolean(waiting) && !(waiting === "subagents" && activeSubagents)
}
