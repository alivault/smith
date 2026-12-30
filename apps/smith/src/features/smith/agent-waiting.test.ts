import { expect, test } from "vite-plus/test"

import { agentWaitingTab } from "./agent-waiting"

test("the waiting icon opens the tab of what the agent waits on first", () => {
  const tabs = {
    "a job (watch timers)": "plugin:jobs",
    "2 jobs (build, test) and a timer (tea)": "plugin:jobs",
    "a timer (job)": "plugin:timers",
    "3 watches (CI, npm, site)": "plugin:timers",
    subagents: "plugin:subagents",
  }
  for (const [waiting, tab] of Object.entries(tabs))
    expect(agentWaitingTab(waiting)).toBe(tab)
})
