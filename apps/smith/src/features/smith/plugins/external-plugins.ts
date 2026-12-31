import type { RightSidebarPluginTabId } from "@/features/smith/right-sidebar-types"

export type PluginConfigField = {
  key: string
  title: string
  description?: string
  type: "boolean" | "number" | "string" | "text"
  default: unknown
  minimum?: number
  maximum?: number
  pattern?: string
  patternMessage?: string
}

export type PluginInfo = {
  id: string
  title: string
  version: string
  source?: string
  enabled: boolean
  active: boolean
  error?: string
  tab?: { page: string; revision: number; icon?: string }
  configuration?: Array<PluginConfigField>
  config?: Record<string, unknown>
}

export type PluginsResponse = {
  ok: true
  plugins: Array<PluginInfo>
  broken?: Array<{ folder: string; error: string }>
  restartRequired: boolean
}

export type TabPlugin = PluginInfo & { tab: NonNullable<PluginInfo["tab"]> }

const TAB_PREFIX = "plugin:external:"

export function externalTabId(pluginId: string): RightSidebarPluginTabId {
  return `${TAB_PREFIX}${pluginId}`
}

export function externalPluginIdOf(tab: string) {
  return tab.startsWith(TAB_PREFIX) ? tab.slice(TAB_PREFIX.length) : undefined
}

export function tabPluginsOf(
  response: PluginsResponse | undefined
): Array<TabPlugin> {
  return (response?.plugins ?? []).filter(
    (plugin): plugin is TabPlugin => plugin.enabled && plugin.tab !== undefined
  )
}

export function newPlugins(
  before: PluginsResponse | undefined,
  after: PluginsResponse
) {
  if (!before) return []
  const known = new Set(before.plugins.map(({ id }) => id))
  return after.plugins.filter(
    (plugin) =>
      plugin.source === "external" && !plugin.enabled && !known.has(plugin.id)
  )
}
