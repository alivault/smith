import { docsPrefix, hosts } from "./research.ts"
import { readProfiles } from "./custom/file.ts"
import { resolvePreset } from "./custom/presets.ts"
export function selection(dir: string, name: string) {
  switch (name) {
    case "researcher-web":
      return {
        name: "researcher" as const,
        snapshot: docsPrefix + JSON.stringify([...hosts(dir)]),
      }
    case "reviewer":
    case "builder":
    case "researcher":
    case "read-only":
      return { name }
    default: {
      if (!name.startsWith("preset:")) throw new Error("Unknown tool profile")
      const preset = resolvePreset(readProfiles(dir), name.slice(7))
      return { name: preset.base, snapshot: JSON.stringify(preset) }
    }
  }
}
