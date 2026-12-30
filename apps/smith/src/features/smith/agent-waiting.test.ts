import { expect, test } from "vite-plus/test"

import { agentWaitingTab, headerShowsWaiting } from "./agent-waiting"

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

test("the header does not say twice that the agent waits for subagents", () => {
  expect(headerShowsWaiting("subagents", true)).toBe(false)
  expect(headerShowsWaiting("subagents", false)).toBe(true)
  expect(headerShowsWaiting("a job (build) and subagents", true)).toBe(true)
  expect(headerShowsWaiting("", true)).toBe(false)
})
