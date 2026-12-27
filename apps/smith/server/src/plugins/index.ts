import type { SmithPlugin } from "./contract.ts"
import { browserPlugin } from "./builtin/browser.ts"
import { jobsPlugin } from "./builtin/jobs/plugin.ts"
import { mcpPlugin } from "./builtin/mcp.ts"
import { scratchpadPlugin } from "./builtin/scratchpad.ts"
import { timersPlugin } from "./builtin/time/plugin.ts"
import { todoPlugin } from "./builtin/todo.ts"
import { webAccessPlugin } from "./builtin/web-access/plugin.ts"
import { discoverExternalPlugins } from "./external/installed.ts"
import type { InstalledPlugin } from "./installed.ts"

/** The plugins compiled into Smith, in load order. */
export const smithPlugins: readonly SmithPlugin[] = [
  todoPlugin,
  scratchpadPlugin,
  timersPlugin,
  jobsPlugin,
  mcpPlugin,
  webAccessPlugin,
  browserPlugin,
]

/** Load only the plugins that the host has not disabled. */
export function enabledPlugins(disabled: readonly string[]) {
  const off = new Set(disabled)
  return smithPlugins.filter((plugin) => !off.has(plugin.manifest.id))
}

/**
 * Every plugin installed for this machine: the compiled-in plugins and the
 * external ones under `<data>/plugins`. External plugins are discovered from
 * their manifests only.
 */
export async function installedPlugins(
  dataDir: string
): Promise<InstalledPlugin[]> {
  const installed: InstalledPlugin[] = smithPlugins.map((plugin) => ({
    manifest: plugin.manifest,
    source: "builtin",
    plugin,
  }))
  const ids = new Set(installed.map((entry) => entry.manifest.id))
  for (const entry of await discoverExternalPlugins(dataDir)) {
    if (ids.has(entry.manifest.id)) {
      console.warn(
        `[smith] ignored external plugin ${entry.manifest.id}: a plugin with that id is already installed`
      )
      continue
    }
    ids.add(entry.manifest.id)
    installed.push(entry)
  }
  return installed
}

/** Choose the installed plugins that the host has not disabled. */
export function enabledInstalledPlugins<T extends { manifest: { id: string } }>(
  installed: readonly T[],
  disabled: readonly string[]
): T[] {
  const off = new Set(disabled)
  return installed.filter((entry) => !off.has(entry.manifest.id))
}
