import { expect, test } from "vite-plus/test"

import {
  externalPluginIdOf,
  externalTabId,
  newPlugins,
  tabPluginsOf,
  type PluginInfo,
  type PluginsResponse,
} from "./external-plugins"

const plugin = (id: string, more: Partial<PluginInfo> = {}): PluginInfo => ({
  id,
  title: id,
  version: "1.0.0",
  source: "external",
  enabled: false,
  active: false,
  ...more,
})
const response = (...plugins: Array<PluginInfo>): PluginsResponse => ({
  ok: true,
  plugins,
  restartRequired: false,
})
const tab = { page: "index.html", revision: 1 }

test("the tab of a plugin cannot be the tab of a built-in view", () => {
  expect(externalTabId("context")).not.toBe("plugin:context")
  expect(externalPluginIdOf(externalTabId("context"))).toBe("context")
  expect(externalPluginIdOf("plugin:context")).toBeUndefined()
})

test("only plugins that are on have a tab", () => {
  const plugins = tabPluginsOf(
    response(
      plugin("on", { enabled: true, tab }),
      plugin("off", { tab }),
      plugin("tools", { enabled: true })
    )
  )
  expect(plugins.map(({ id }) => id)).toEqual(["on"])
  expect(tabPluginsOf(undefined)).toEqual([])
})

test("a plugin is new only once, and never at the first look", () => {
  const before = response(plugin("old"))
  const after = response(
    plugin("old"),
    plugin("new"),
    plugin("known", { enabled: true })
  )
  expect(newPlugins(undefined, after)).toEqual([])
  expect(newPlugins(before, after).map(({ id }) => id)).toEqual(["new"])
  expect(newPlugins(after, after)).toEqual([])
})
