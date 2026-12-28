import type { SmithPlugin } from "./contract.ts"
import { browserPlugin } from "./builtin/browser.ts"
import { gitPlugin } from "./builtin/git/plugin.ts"
import { imagesPlugin } from "./builtin/images.ts"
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
  gitPlugin,
  todoPlugin,
  scratchpadPlugin,
  imagesPlugin,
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

/**
 * Whether the user wants a plugin to run. Built-in plugins are on until the
 * user turns them off; external ones are off until the user turns them on.
 */
export function pluginEnabled(
  entry: { manifest: { id: string }; source: InstalledPlugin["source"] },
  settings: {
    disabledPlugins: readonly string[]
    enabledExternalPlugins: readonly string[]
  }
) {
  return entry.source === "external"
    ? settings.enabledExternalPlugins.includes(entry.manifest.id)
    : !settings.disabledPlugins.includes(entry.manifest.id)
}
