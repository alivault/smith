import { expect, test } from "vite-plus/test"

import {
  agentWaitingTab,
  agentWaitingText,
  waitingHasButton,
} from "./agent-waiting"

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
  expect(waitingHasButton("subagents", true)).toBe(false)
  expect(waitingHasButton("subagents", false)).toBe(true)
  expect(waitingHasButton("a job (build) and subagents", true)).toBe(true)
  expect(waitingHasButton("", true)).toBe(false)
})

test("the button names what the agent waits on", () => {
  expect(agentWaitingText("a watch (Recorder health (3 days))")).toBe(
    "Waiting on Recorder health (3 days)"
  )
  expect(
    agentWaitingText(
      "a watch (Health (3 days)) and 2 jobs (a, b) and subagents"
    )
  ).toBe("Waiting on a watch and 2 jobs and subagents")
  expect(agentWaitingText("2 watches (a, b)")).toBe("Waiting on 2 watches")
  expect(agentWaitingText("2 watches (a :(, b)")).toBe(
    "Waiting on 2 watches (a :(, b)"
  )
  expect(agentWaitingText("subagents")).toBe("Waiting for subagents")
})
