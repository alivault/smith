import { type BoundKey, keyLabel } from "@earendil-works/pi-roam/v1/web/kit"

// Numbered tabs and sidebar positions can be remapped individually. Never
// infer a range from the first key or print arbitrary command arguments.
// Abbreviate only a fully verified, contiguous 1:1 mapping (⌥1 through ⌥9).
export function formatKeys(bound: readonly BoundKey[], apple: boolean) {
  if (bound.length >= 3 && bound.length <= 9) {
    const first = keyLabel(bound[0]!.steps, apple)
    const prefix = first.slice(0, -1)
    if (
      bound.every(
        (item, i) =>
          item.args === i + 1 &&
          keyLabel(item.steps, apple) === prefix + (i + 1)
      )
    )
      return `${first}–${prefix}${bound.length}`
  }
  return bound
    .map((binding) => {
      const label = keyLabel(binding.steps, apple)
      return typeof binding.args === "number"
        ? `${label} → ${binding.args}`
        : label
    })
    .join(" · ")
}

// Membership is by the command's declaring plugin and ID, not its translated
// title. New Smith commands appear without duplicating their key declarations.
export function section(id: string, plugin: string) {
  if (id === "pi.commands.open" || id === `${plugin}.keyboard-shortcuts`)
    return "help"
  if (id.startsWith(`${plugin}.`)) return "smith"
  if (id.startsWith("pi.layout.")) return "panes"
  if (id.startsWith("pi.transcript.")) return "composer"
  if (
    [
      "pi.coding.new-session",
      "pi.coding.new-project",
      "pi.coding.show-sidebar",
      "pi.coding.hide-sidebar",
      "pi.coding.close-side-panel",
      "pi.coding.settings",
      "pi.sessions.switch",
      "pi.providers.change-model",
      "pi.providers.thinking-level",
      "pi.terminals.new",
    ].includes(id)
  )
    return "workspace"
}

function normalized(value: string) {
  return value
    .toLowerCase()
    .replaceAll("⌘", " cmd ")
    .replaceAll("⌥", " alt ")
    .replaceAll("⌃", " ctrl ")
    .replaceAll("⇧", " shift ")
    .replace(/\b(command|meta)\b/g, "cmd")
    .replace(/\bcontrol\b/g, "ctrl")
    .replace(/\boption\b/g, "alt")
    .replace(/[+\s]+/g, " ")
    .trim()
}
export function matches(query: string, fields: readonly string[]) {
  const haystack = normalized(fields.join(" "))
  return normalized(query)
    .split(" ")
    .every((word) => haystack.includes(word))
}
