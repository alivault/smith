import { registerToolRenderer } from "@/features/smith/tool-renderers/registry"
import { registerAgentSection } from "@/features/smith/agent/agent-panel"
import type {
  RightSidebarPluginTab,
  SmithWebPlugin,
} from "@/features/smith/plugins/contract"

const PLUGIN_ID = /^[a-z][a-z0-9-]*$/

const installed = new Set<string>()
const tabs = new Map<RightSidebarPluginTab["id"], RightSidebarPluginTab>()

/** Install one of the web plugins compiled into Smith. */
export function installSmithWebPlugin(plugin: SmithWebPlugin) {
  if (!PLUGIN_ID.test(plugin.id))
    throw new Error(`Invalid Smith web plugin id: ${plugin.id}`)
  if (installed.has(plugin.id))
    throw new Error(`Duplicate Smith web plugin: ${plugin.id}`)
  installed.add(plugin.id)

  plugin.contribute({
    toolRenderer: (name, renderer) => registerToolRenderer(name, renderer),
    agentSection: (section) => registerAgentSection(section),
    rightSidebarTab: (tab) => {
      if (
        tab.id !== `plugin:${plugin.id}` &&
        !tab.id.startsWith(`plugin:${plugin.id}:`)
      )
        throw new Error(
          `Plugin ${plugin.id} cannot add the sidebar tab ${tab.id}`
        )
      if (tabs.has(tab.id))
        throw new Error(`Duplicate right sidebar plugin tab: ${tab.id}`)
      tabs.set(tab.id, { ...tab, feature: tab.feature ?? plugin.id })
    },
  })
}

/** The tabs that available web plugins add to the right sidebar. */
export function rightSidebarPluginTabs(): ReadonlyArray<RightSidebarPluginTab> {
  return [...tabs.values()]
}
