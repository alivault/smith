import type { SmithPlugin, SmithPluginManifest } from "./contract.ts"

export type InstalledPluginSource = "builtin" | "external"

export type InstalledPlugin = {
  manifest: SmithPluginManifest
  source: InstalledPluginSource
  plugin: SmithPlugin
}
