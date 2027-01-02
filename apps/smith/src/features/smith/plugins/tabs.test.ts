import { expect, test } from "vite-plus/test"

import "./index"
import {
  GIT_CHANGES_TAB,
  GIT_COMMIT_DIFF_KIND,
  GIT_HISTORY_TAB,
} from "./git-tabs"
import { PROJECT_TAB } from "./project-tab"
import {
  leadingPluginTabIds,
  phoneHomeTab,
  rightSidebarDocumentKinds,
  rightSidebarPluginTabs,
} from "./registry"

test("the web plugins add their right sidebar tabs", () => {
  const tabs = rightSidebarPluginTabs()
  const scratchpad = tabs.find((tab) => tab.id === "plugin:scratchpad")
  const timers = tabs.find((tab) => tab.id === "plugin:timers")
  const jobs = tabs.find((tab) => tab.id === "plugin:jobs")
  const subagents = tabs.find((tab) => tab.id === "plugin:subagents")
  const context = tabs.find((tab) => tab.id === "plugin:context")
  expect(scratchpad?.title).toBe("Scratchpad")
  expect(scratchpad?.requiresAgent).toBe(true)
  expect(timers?.title).toBe("Timers")
  expect(timers?.requiresAgent).toBe(true)
  expect(jobs?.title).toBe("Jobs")
  expect(jobs?.requiresAgent).toBe(true)
  expect(subagents?.title).toBe("Subagents")
  expect(subagents?.requiresAgent).toBe(true)
  expect(context?.title).toBe("Context")
  expect(context?.preview).toBe(true)
  expect(context?.keywords).toContain("system prompt")
  expect(tabs.some((tab) => tab.id === "plugin:todo")).toBe(true)
})

test("Timers counts the timers that wait", () => {
  const timers = rightSidebarPluginTabs().find(
    (tab) => tab.id === "plugin:timers"
  )
  const state = { timers: [{ status: "pending" }, { status: "done" }] }
  expect(timers?.indicator?.(state)).toEqual({
    label: "1 active",
    count: 1,
    dot: false,
  })
  expect(timers?.indicator?.({ timers: [{ status: "done" }] })).toBe(undefined)
})

test("Jobs and Subagents keep their live-work indicators", () => {
  const tabs = rightSidebarPluginTabs()
  const jobs = tabs.find((tab) => tab.id === "plugin:jobs")
  const subagents = tabs.find((tab) => tab.id === "plugin:subagents")
  const job = (status: string) => ({ status })
  expect(
    jobs?.indicator?.({ jobs: [job("running"), job("exited"), job("running")] })
  ).toEqual({ label: "2 jobs run", count: 2, dot: "green" })
  expect(jobs?.indicator?.({ jobs: [{ status: "exited" }] })).toBeUndefined()
  expect(
    subagents?.indicator?.({
      subagents: [{ busy: true }, { busy: false }, { needsInput: true }],
    })
  ).toEqual({ label: "2 active", count: 2 })
  expect(subagents?.indicator?.({ subagents: [{ busy: false }] })).toBe(
    undefined
  )
})

test("the Git plugin adds Changes, History and the commit diffs", () => {
  expect(leadingPluginTabIds()).toEqual([
    PROJECT_TAB,
    GIT_CHANGES_TAB,
    GIT_HISTORY_TAB,
  ])
  expect(phoneHomeTab()).toBe(GIT_CHANGES_TAB)
  const [, changes, history] = rightSidebarPluginTabs()
  expect([changes?.title, history?.title]).toEqual(["Changes", "History"])
  const kinds = rightSidebarDocumentKinds()
  expect(kinds.map(({ kind }) => kind)).toEqual([GIT_COMMIT_DIFF_KIND])
  for (const view of [changes, history, ...kinds])
    expect(view).toMatchObject({ feature: "git", featureMarker: "git-plugin" })
})
