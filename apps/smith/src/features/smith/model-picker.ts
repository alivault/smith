import type { ModelOption } from "@/lib/smith"
import { modelFamilyPrefixes, withoutPrefix } from "./model-label"

const providers: Record<string, string> = {
  "openai-codex": "OpenAI Codex",
  openai: "OpenAI",
  "openai-completions": "OpenAI Completions",
  openrouter: "OpenRouter",
  "github-copilot": "GitHub Copilot",
  xai: "xAI",
  "amazon-bedrock": "Amazon Bedrock",
  "google-gemini-cli": "Google Gemini CLI",
  "azure-openai-responses": "Azure OpenAI Responses",
  "kimi-coding": "Kimi Coding",
  huggingface: "Hugging Face",
  deepseek: "DeepSeek",
  minimax: "MiniMax",
  opencode: "OpenCode",
  "opencode-go": "OpenCode Go",
  "vercel-ai-gateway": "Vercel AI Gateway",
}

export function providerLabel(id: string) {
  return Object.hasOwn(providers, id)
    ? providers[id]!
    : id.replace(/[-_]+/g, " ").replace(/\b[a-z]/g, (c) => c.toUpperCase())
}

export function modelKey(model: ModelOption) {
  return `${model.provider}/${model.id}`
}

const natural = new Intl.Collator("en", { numeric: true, sensitivity: "base" })

export function modelCatalog(models: ModelOption[]) {
  const prefixes = modelFamilyPrefixes(models)
  const rows = models.map((model) => {
    const provider = model.provider || "Models"
    const name = model.name || model.id
    const short = withoutPrefix(name, prefixes.get(provider) ?? "")
    // A catalog containing only 'Opus 5' and 'Opus 4' still needs 'Opus'.
    const label = (/^\d/.test(short) ? name : short).replace(
      /\s*\(latest\)$/i,
      ""
    )
    const key = modelKey(model)
    const date = model.id
      .match(/(20\d\d)-?(\d\d)-?(\d\d)$/)
      ?.slice(1)
      .join("-")
    return {
      key,
      provider,
      label,
      date,
      id: model.id,
      family: label.split(/\d/, 1)[0]!,
      latest: /\(latest\)$/i.test(name),
      search:
        `${providerLabel(provider)} ${key} ${model.name ?? ""} ${label} ${date ?? ""}`.toLowerCase(),
    }
  })
  const counts = new Map<string, number>()
  for (const row of rows) {
    const key = `${row.provider}/${row.label}`
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  const labels = new Set<string>()
  for (const row of rows) {
    const key = `${row.provider}/${row.label}`
    if (counts.get(key)! > 1) {
      const suffix = row.date ?? (row.latest ? "Latest" : row.id)
      row.label += ` · ${labels.has(`${key}/${suffix}`) ? row.id : suffix}`
      labels.add(`${key}/${suffix}`)
    }
  }
  return rows.sort(
    (a, b) =>
      natural.compare(providerLabel(a.provider), providerLabel(b.provider)) ||
      natural.compare(a.family, b.family) ||
      natural.compare(b.label, a.label)
  )
}

export type ModelRow = ReturnType<typeof modelCatalog>[number]

export function recentModels(
  rows: ModelRow[],
  current: string,
  saved: string | null
) {
  let recent: unknown
  try {
    recent = JSON.parse(saved ?? "[]")
  } catch {
    recent = []
  }
  const keys = new Set([current, ...(Array.isArray(recent) ? recent : [])])
  const byKey = new Map(rows.map((row) => [row.key, row]))
  return [...keys]
    .map((key) => byKey.get(key))
    .filter((row): row is ModelRow => !!row)
    .slice(0, 5)
}

/** A catalog of at most this many models needs no rows of providers. */
const SHORT_CATALOG = 7

/**
 * The models that the picker shows first. `opened` is what was current and
 * recent when it opened, so a choice does not move the rows below the
 * pointer; only a current model that is not in them comes on top.
 */
export function firstModels(
  rows: ModelRow[],
  current: string,
  opened: { current: string; saved: string | null }
): { rows: ModelRow[]; hasMore: boolean } {
  if (rows.length <= SHORT_CATALOG) return { rows, hasMore: false }
  const recent = recentModels(rows, opened.current, opened.saved)
  const row = rows.find((candidate) => candidate.key === current)
  return {
    rows: row && !recent.includes(row) ? [row, ...recent].slice(0, 5) : recent,
    hasMore: true,
  }
}

/** The recent models to save after a choice, newest first. */
export function savedModels(
  rows: ModelRow[],
  current: string,
  saved: string | null
) {
  return JSON.stringify(
    recentModels(rows, current, saved).map((row) => row.key)
  )
}

/** The provider and the ID of a key; the ID of a model can have slashes. */
export function splitModelKey(key: string) {
  const slash = key.indexOf("/")
  if (slash < 1 || slash === key.length - 1) return null
  return { provider: key.slice(0, slash), modelId: key.slice(slash + 1) }
}

/** The next level in a direction, or null at the end of the scale. */
export function stepLevel(levels: string[], level: string, step: -1 | 1) {
  const next = Math.max(0, levels.indexOf(level)) + step
  return levels[next] ?? null
}
