/**
 * Validation shared by built-in and external plugin manifests.
 */
import type { SmithPluginConfigField, SmithPluginManifest } from "./contract.ts"

export const PLUGIN_ID = /^[a-z][a-z0-9-]*$/
const CONFIG_KEY = /^[a-z][a-zA-Z0-9]*$/

/** Whether a text configuration value matches the field's whole pattern. */
export function matchesConfigPattern(pattern: string, value: string) {
  return new RegExp(`^(?:${pattern})$`).test(value)
}

/** Check the configuration fields that the host renders and validates. */
export function validateConfigFields(
  fields: readonly SmithPluginConfigField[] | undefined
) {
  if (!fields) return
  const keys = new Set<string>()
  for (const field of fields) {
    if (!CONFIG_KEY.test(field.key))
      throw new Error(`Invalid configuration key: ${field.key}`)
    if (keys.has(field.key))
      throw new Error(`Configuration key ${field.key} appears twice`)
    keys.add(field.key)
    if (!field.title.trim())
      throw new Error(`Configuration ${field.key} has no title`)
    if (
      field.type !== "boolean" &&
      field.type !== "number" &&
      field.type !== "string" &&
      field.type !== "text"
    )
      throw new Error(`Configuration ${field.key} has an invalid type`)
    if (field.type === "boolean" && typeof field.default !== "boolean")
      throw new Error(`Configuration ${field.key} needs a boolean default`)
    if (
      field.type === "number" &&
      (typeof field.default !== "number" || !Number.isFinite(field.default))
    )
      throw new Error(`Configuration ${field.key} needs a number default`)
    if (
      (field.type === "string" || field.type === "text") &&
      typeof field.default !== "string"
    )
      throw new Error(`Configuration ${field.key} needs a text default`)
    if (field.pattern !== undefined) {
      if (
        (field.type !== "string" && field.type !== "text") ||
        typeof field.pattern !== "string" ||
        !field.pattern
      )
        throw new Error(`Configuration ${field.key} has an invalid pattern`)
      try {
        new RegExp(`^(?:${field.pattern})$`)
      } catch {
        throw new Error(`Configuration ${field.key} has an invalid pattern`)
      }
      if (
        typeof field.default === "string" &&
        !matchesConfigPattern(field.pattern, field.default)
      )
        throw new Error(
          `Configuration ${field.key} default does not match its pattern`
        )
    }
    if (
      field.patternMessage !== undefined &&
      (typeof field.patternMessage !== "string" || !field.patternMessage.trim())
    )
      throw new Error(
        `Configuration ${field.key} has an invalid pattern message`
      )
    if (
      field.minimum !== undefined &&
      (typeof field.minimum !== "number" || !Number.isFinite(field.minimum))
    )
      throw new Error(`Configuration ${field.key} has an invalid minimum`)
    if (
      field.maximum !== undefined &&
      (typeof field.maximum !== "number" || !Number.isFinite(field.maximum))
    )
      throw new Error(`Configuration ${field.key} has an invalid maximum`)
    if (
      field.minimum !== undefined &&
      field.maximum !== undefined &&
      field.minimum > field.maximum
    )
      throw new Error(`Configuration ${field.key} has an empty range`)
  }
}

export function validatePluginManifest(manifest: SmithPluginManifest) {
  if (!PLUGIN_ID.test(manifest.id))
    throw new Error(`Invalid Smith plugin id: ${manifest.id}`)
  if (!manifest.title.trim())
    throw new Error(`Smith plugin ${manifest.id} has no title`)
  if (!manifest.version.trim())
    throw new Error(`Smith plugin ${manifest.id} has no version`)
  validateConfigFields(manifest.configuration)
  if (manifest.features !== undefined) {
    if (!Array.isArray(manifest.features))
      throw new Error(`Smith plugin ${manifest.id} features must be a list`)
    const seen = new Set<string>()
    for (const feature of manifest.features) {
      if (typeof feature !== "string" || !PLUGIN_ID.test(feature))
        throw new Error(
          `Smith plugin ${manifest.id} has an invalid feature: ${String(feature)}`
        )
      if (feature === manifest.id || seen.has(feature))
        throw new Error(
          `Smith plugin ${manifest.id} lists the feature ${feature} twice`
        )
      seen.add(feature)
    }
  }
}
