import { expect, test } from "vite-plus/test"

import "./index"
import { rightSidebarPluginTabs } from "./registry"

test("Scratchpad and Timers are right sidebar tabs", () => {
  const tabs = rightSidebarPluginTabs()
  const scratchpad = tabs.find((tab) => tab.id === "plugin:scratchpad")
  const timers = tabs.find((tab) => tab.id === "plugin:timers")
  expect(scratchpad?.title).toBe("Scratchpad")
  expect(scratchpad?.requiresAgent).toBe(true)
  expect(timers?.title).toBe("Timers")
  expect(timers?.requiresAgent).toBe(true)
  expect(tabs.some((tab) => tab.id === "plugin:todo")).toBe(true)
})
