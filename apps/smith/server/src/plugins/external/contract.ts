import type { SmithPluginConfigField } from "../contract.ts"

/** The version of the JSON plugin protocol that this Smith loads. */
export const EXTERNAL_PLUGIN_API_VERSION = 1

/** The `plugin.json` of an external plugin. */
export type ExternalPluginManifest = {
  id: string
  title: string
  version: string
  apiVersion: number
  entry: string
  configuration?: readonly SmithPluginConfigField[]
}
