/**
 * Discovery of external plugins installed for this Smith data directory.
 *
 * A plugin is a folder under `<data>/plugins/<id>/` with `plugin.json` and an
 * entry module. Discovery reads only the manifest: plugin code runs only when
 * the host loads the plugin, and never when it is disabled.
 */
import { readdir, readFile } from "node:fs/promises"
import { isAbsolute, join } from "node:path"

import type { SmithPluginConfigField } from "../contract.ts"
import type { InstalledPlugin } from "../installed.ts"
import {
  PLUGIN_ID,
  validateConfigFields,
  validatePluginManifest,
} from "../manifest.ts"
import {
  EXTERNAL_PLUGIN_API_VERSION,
  type ExternalPluginManifest,
} from "./contract.ts"
import { createExternalPlugin } from "./plugin.ts"

export async function discoverExternalPlugins(
  dataDir: string
): Promise<InstalledPlugin[]> {
  const root = join(dataDir, "plugins")
  let folders
  try {
    folders = await readdir(root, { withFileTypes: true })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT")
      console.warn("[smith] could not read the external plugins:", error)
    return []
  }
  const result: InstalledPlugin[] = []
  for (const folder of folders.sort((left, right) =>
    left.name.localeCompare(right.name)
  )) {
    if (!folder.isDirectory()) continue
    try {
      const directory = join(root, folder.name)
      const value = JSON.parse(
        await readFile(join(directory, "plugin.json"), "utf8")
      ) as unknown
      const manifest = readManifest(value, folder.name)
      const plugin = createExternalPlugin(manifest, directory, dataDir)
      validatePluginManifest(plugin.manifest)
      result.push({
        manifest: plugin.manifest,
        source: "external",
        plugin,
      })
    } catch (error) {
      console.warn(
        `[smith] ignored external plugin ${folder.name}:`,
        error instanceof Error ? error.message : error
      )
    }
  }
  return result
}

function readManifest(value: unknown, folder: string): ExternalPluginManifest {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("plugin.json must be an object")
  const manifest = value as Record<string, unknown>
  const { id, title, version, apiVersion, entry, configuration } = manifest
  if (typeof id !== "string" || !PLUGIN_ID.test(id))
    throw new Error("plugin.json needs a valid id")
  if (id !== folder) throw new Error(`the folder name must equal the id ${id}`)
  if (typeof title !== "string" || !title.trim())
    throw new Error("plugin.json needs a title")
  if (typeof version !== "string" || !version.trim())
    throw new Error("plugin.json needs a version")
  if (apiVersion !== EXTERNAL_PLUGIN_API_VERSION)
    throw new Error(
      `it wants plugin API ${String(apiVersion)}, this Smith supports ${EXTERNAL_PLUGIN_API_VERSION}`
    )
  if (
    typeof entry !== "string" ||
    !entry.trim() ||
    isAbsolute(entry) ||
    entry.split(/[\\/]/).includes("..")
  )
    throw new Error("plugin.json needs a relative entry path")
  if (configuration !== undefined && !Array.isArray(configuration))
    throw new Error("plugin.json configuration must be a list")
  validateConfigFields(
    configuration as readonly SmithPluginConfigField[] | undefined
  )
  return {
    id,
    title,
    version,
    apiVersion,
    entry,
    ...(configuration
      ? { configuration: configuration as SmithPluginConfigField[] }
      : {}),
  }
}
