import { expect, test } from "vite-plus/test"

import "./index"
import { rightSidebarPluginTabs } from "./registry"

test("the web plugins add their right sidebar tabs", () => {
  const tabs = rightSidebarPluginTabs()
  const scratchpad = tabs.find((tab) => tab.id === "plugin:scratchpad")
  const timers = tabs.find((tab) => tab.id === "plugin:timers")
  const jobs = tabs.find((tab) => tab.id === "plugin:jobs")
  const subagents = tabs.find((tab) => tab.id === "plugin:subagents")
  const instructions = tabs.find((tab) => tab.id === "plugin:instructions")
  expect(scratchpad?.title).toBe("Scratchpad")
  expect(scratchpad?.requiresAgent).toBe(true)
  expect(timers?.title).toBe("Timers")
  expect(timers?.requiresAgent).toBe(true)
  expect(jobs?.title).toBe("Jobs")
  expect(jobs?.requiresAgent).toBe(true)
  expect(subagents?.title).toBe("Subagents")
  expect(subagents?.requiresAgent).toBe(true)
  expect(instructions?.title).toBe("Instructions")
  expect(instructions?.preview).toBe(true)
  expect(instructions?.feature).toBe("system-prompt-preview")
  expect(tabs.some((tab) => tab.id === "plugin:todo")).toBe(true)
})

test("Jobs and Subagents keep their live-work indicators", () => {
  const tabs = rightSidebarPluginTabs()
  const jobs = tabs.find((tab) => tab.id === "plugin:jobs")
  const subagents = tabs.find((tab) => tab.id === "plugin:subagents")
  expect(jobs?.indicator?.({ jobs: [{ status: "running" }] })).toBe(
    "The agent has live work"
  )
  expect(jobs?.indicator?.({ jobs: [{ status: "exited" }] })).toBeUndefined()
  expect(subagents?.indicator?.({ subagents: [{ busy: true }] })).toBe(
    "The agent has live work"
  )
  expect(subagents?.indicator?.({ subagents: [{ busy: false }] })).toBe(
    undefined
  )
})
