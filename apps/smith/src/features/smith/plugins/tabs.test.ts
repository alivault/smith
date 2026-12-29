import { expect, test } from "vite-plus/test"

import "./index"
import {
  GIT_CHANGES_TAB,
  GIT_COMMIT_DIFF_KIND,
  GIT_HISTORY_TAB,
} from "./git-tabs"
import {
  defaultPluginTabIds,
  leadingPluginTabIds,
  requestedPluginTabIds,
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
  expect(leadingPluginTabIds()).toEqual([GIT_CHANGES_TAB, GIT_HISTORY_TAB])
  // The history is in Changes until the user opens its tab.
  expect(requestedPluginTabIds()).toEqual([GIT_HISTORY_TAB])
  expect(defaultPluginTabIds()).toContain(GIT_CHANGES_TAB)
  expect(defaultPluginTabIds()).not.toContain(GIT_HISTORY_TAB)
  expect(phoneHomeTab()).toBe(GIT_CHANGES_TAB)
  const [changes, history] = rightSidebarPluginTabs()
  expect([changes?.title, history?.title]).toEqual(["Changes", "History"])
  const kinds = rightSidebarDocumentKinds()
  expect(kinds.map(({ kind }) => kind)).toEqual([GIT_COMMIT_DIFF_KIND])
  // All of them show on a server that is older than the plugin.
  for (const view of [changes, history, ...kinds])
    expect(view).toMatchObject({ feature: "git", featureMarker: "git-plugin" })
})
