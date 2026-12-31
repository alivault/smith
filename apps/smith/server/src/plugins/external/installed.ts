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
  type ExternalPluginTab,
} from "./contract.ts"
import { createExternalPlugin } from "./plugin.ts"

export type BrokenPlugin = { folder: string; error: string }

export type ExternalPluginEntry = InstalledPlugin & {
  source: "external"
  directory: string
  external: ExternalPluginManifest
}

export async function discoverExternalPlugins(
  dataDir: string,
  onChange: (id: string) => void = () => {}
): Promise<{ plugins: ExternalPluginEntry[]; broken: BrokenPlugin[] }> {
  const root = externalPluginsDir(dataDir)
  const plugins: ExternalPluginEntry[] = []
  const broken: BrokenPlugin[] = []
  let folders
  try {
    folders = await readdir(root, { withFileTypes: true })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT")
      console.warn("[smith] could not read the external plugins:", error)
    return { plugins, broken }
  }
  for (const folder of folders.sort((left, right) =>
    left.name.localeCompare(right.name)
  )) {
    if (!folder.isDirectory() || folder.name.startsWith(".")) continue
    try {
      const directory = join(root, folder.name)
      const value = JSON.parse(
        await readFile(join(directory, "plugin.json"), "utf8")
      ) as unknown
      const external = readManifest(value, folder.name)
      const plugin = createExternalPlugin(external, directory, dataDir, () =>
        onChange(external.id)
      )
      validatePluginManifest(plugin.manifest)
      plugins.push({
        manifest: plugin.manifest,
        source: "external",
        plugin,
        directory,
        external,
      })
    } catch (error) {
      broken.push({
        folder: folder.name,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }
  return { plugins, broken }
}

export function externalPluginsDir(dataDir: string) {
  return join(dataDir, "plugins")
}

function isInsidePath(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.trim() !== "" &&
    !isAbsolute(value) &&
    !value.split(/[\\/]/).includes("..")
  )
}

function readTab(value: unknown): ExternalPluginTab {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("plugin.json tab must be an object")
  const { page, icon } = value as Record<string, unknown>
  if (!isInsidePath(page) || !page.endsWith(".html"))
    throw new Error("plugin.json tab needs a page, a relative .html path")
  if (icon !== undefined && (!isInsidePath(icon) || !icon.endsWith(".svg")))
    throw new Error("plugin.json tab icon must be a relative .svg path")
  return {
    page: page.replaceAll("\\", "/"),
    ...(icon ? { icon } : {}),
  }
}

function readManifest(value: unknown, folder: string): ExternalPluginManifest {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("plugin.json must be an object")
  const manifest = value as Record<string, unknown>
  const { id, title, version, apiVersion, entry, configuration, tab } = manifest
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
  if (entry === undefined && tab === undefined)
    throw new Error("plugin.json needs an entry, a tab, or both")
  if (entry !== undefined && !isInsidePath(entry))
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
    ...(entry ? { entry } : {}),
    ...(tab !== undefined ? { tab: readTab(tab) } : {}),
    ...(configuration
      ? { configuration: configuration as SmithPluginConfigField[] }
      : {}),
  }
}
