export type Model = {
  key: string
  provider: string
  providerLabel: string
  info: { model: string; name: string; reasoning: boolean }
}
export type Group = {
  provider: string
  providerLabel: string
  models: readonly Model[]
}
const natural = new Intl.Collator("en", { numeric: true, sensitivity: "base" })

/** Words every model's name of a provider starts with say nothing there. */
const family = /^(?:Claude|Gemini) /
/**
 * A provider's models as people look for them: each family together, its
 * newest first, and two of one name told apart by their date or id.
 */
export function labelled(models: readonly Model[]) {
  const rows = models.map((model) => {
    const name = model.info.name
    const label = name.replace(family, "").replace(/\s*\(latest\)$/i, "")
    const date = /(20\d\d)-?(\d\d)-?(\d\d)$/.exec(model.info.model)
    return {
      model,
      label,
      detail: date
        ? date.slice(1).join("-")
        : /\(latest\)$/i.test(name)
          ? "Latest"
          : model.info.model,
    }
  })
  const count = new Map<string, number>()
  for (const { label } of rows) count.set(label, (count.get(label) ?? 0) + 1)
  const kind = (label: string) => label.split(/\d/, 1)[0]!
  return rows
    .map(({ model, label, detail }) => ({
      model,
      label,
      ...(count.get(label)! > 1 ? { detail } : {}),
    }))
    .sort(
      (a, b) =>
        natural.compare(kind(a.label), kind(b.label)) ||
        natural.compare(b.label, a.label) ||
        natural.compare(b.detail ?? "", a.detail ?? "")
    )
}
export type Row = ReturnType<typeof labelled>[number]

export const mostRecent = 5
/** The current model, then those chosen last, as far as they are offered. */
export function recentRows(
  rows: readonly Row[],
  current: string | undefined,
  saved: readonly string[]
) {
  const byKey = new Map(rows.map((row) => [row.model.key, row]))
  return [...new Set([...(current ? [current] : []), ...saved])]
    .flatMap((key) => byKey.get(key) ?? [])
    .slice(0, mostRecent)
}
