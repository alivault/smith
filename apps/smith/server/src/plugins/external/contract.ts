import type { SmithPluginConfigField } from "../contract.ts"

export const EXTERNAL_PLUGIN_API_VERSION = 1

export type ExternalPluginTab = {
  page: string
  icon?: string
}

export type ExternalPluginManifest = {
  id: string
  title: string
  version: string
  apiVersion: number
  entry?: string
  tab?: ExternalPluginTab
  configuration?: readonly SmithPluginConfigField[]
}
