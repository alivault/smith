export const PENDING_AGENTS_LABEL =
  "Waiting for subagents, jobs, timers, or watches"

export function agentWaitingLabel(waiting: string) {
  return waiting === "subagents"
    ? "Waiting for subagents"
    : `Waiting on ${waiting}`
}

export function agentWaitingTab(waiting: string) {
  const kind = /^(?:a|\d+) (job|timer|watch)/.exec(waiting)?.[1]
  if (kind === "job") return "plugin:jobs"
  return kind ? "plugin:timers" : "plugin:subagents"
}

function withoutNames(label: string) {
  let depth = 0
  let text = ""
  for (const character of label) {
    if (character === "(") depth += 1
    else if (character === ")") depth -= 1
    else if (depth === 0) text += character
  }
  return depth === 0 ? text.replace(/ {2,}/g, " ").trim() : label
}

export function agentWaitingText(waiting: string) {
  const name = /^a (?:job|timer|watch) \((.+)\)$/.exec(waiting)?.[1]
  return name && !name.includes(") and ")
    ? `Waiting on ${name}`
    : withoutNames(agentWaitingLabel(waiting))
}

export function waitingHasButton(waiting: string, activeSubagents: boolean) {
  return Boolean(waiting) && !(waiting === "subagents" && activeSubagents)
}
