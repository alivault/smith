import type { SmithPlugin, SmithPluginManifest } from "./contract.ts"

/** Where an installed plugin came from. */
export type InstalledPluginSource = "builtin" | "external"

export type InstalledPlugin = {
  manifest: SmithPluginManifest
  source: InstalledPluginSource
  plugin: SmithPlugin
}
