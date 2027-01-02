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
import type { InstalledPlugin } from "./installed.ts"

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

export function enabledPlugins(disabled: readonly string[]) {
  const off = new Set(disabled)
  return smithPlugins.filter((plugin) => !off.has(plugin.manifest.id))
}

export const builtinPlugins: readonly InstalledPlugin[] = smithPlugins.map(
  (plugin) => ({ manifest: plugin.manifest, source: "builtin", plugin })
)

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
