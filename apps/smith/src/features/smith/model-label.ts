import type { ModelOption } from "@/lib/smith"

export function modelLabel(
  model: ModelOption | undefined,
  availableModels: ReadonlyArray<ModelOption>
): string {
  if (!model) return "Select model"
  const catalogModel = availableModels.find(
    (entry) => entry.id === model.id && entry.provider === model.provider
  )
  return model.name || catalogModel?.name || model.id
}

function sharedFirstWord(names: Array<string>) {
  if (names.length < 2) return ""
  const prefix = `${names[0]!.split(" ")[0]} `
  return names.every(
    (name) => name.startsWith(prefix) && name.length > prefix.length
  )
    ? prefix
    : ""
}

export function withoutPrefix(name: string, prefix: string) {
  return prefix && name.startsWith(prefix) ? name.slice(prefix.length) : name
}

export function modelFamilyPrefixes(
  availableModels: ReadonlyArray<ModelOption>
) {
  const names = new Map<string, Array<string>>()
  for (const entry of availableModels) {
    const provider = entry.provider || "Models"
    names.set(provider, [
      ...(names.get(provider) ?? []),
      entry.name || entry.id,
    ])
  }
  return new Map(
    [...names].map(([provider, list]) => [provider, sharedFirstWord(list)])
  )
}

export function shortModelLabel(
  model: ModelOption | undefined,
  availableModels: ReadonlyArray<ModelOption>
) {
  return withoutPrefix(
    modelLabel(model, availableModels),
    modelFamilyPrefixes(availableModels).get(model?.provider || "Models") ?? ""
  )
}

export function thinkingLabel(level: string) {
  switch (level) {
    case "off":
      return "Off"
    case "minimal":
      return "Minimal"
    case "low":
      return "Low"
    case "medium":
      return "Medium"
    case "high":
      return "High"
    case "xhigh":
      return "Extra High"
    case "max":
      return "Max"
    default:
      return level
  }
}
