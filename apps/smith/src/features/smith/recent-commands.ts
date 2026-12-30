/**
 * The commands that the user chose last, in this browser. The command palette
 * shows them on top while the search is empty.
 */
import {
  safeLocalStorageGetItem,
  safeLocalStorageSetItem,
} from "@/lib/smith/storage"

const STORAGE_KEY = "smith-recent-commands"
const SHOWN = 5
/** More than what shows: not each command is there for each agent. */
const KEPT = 20

export function readRecentCommands(): Array<string> {
  try {
    const stored: unknown = JSON.parse(
      safeLocalStorageGetItem(STORAGE_KEY) ?? "[]"
    )
    return Array.isArray(stored)
      ? stored.filter((id) => typeof id === "string")
      : []
  } catch {
    return []
  }
}

export function rememberCommand(id: string) {
  const others = readRecentCommands().filter((other) => other !== id)
  safeLocalStorageSetItem(
    STORAGE_KEY,
    JSON.stringify([id, ...others].slice(0, KEPT))
  )
}

/** Takes the recent commands out of their groups, into one on top. */
export function withRecentGroup<Item extends { id: string }>(
  groups: ReadonlyArray<[heading: string, items: Array<Item>]>,
  recentIds: ReadonlyArray<string>
): Array<[heading: string, items: Array<Item>]> {
  const byId = new Map(
    groups.flatMap(([, items]) => items.map((item) => [item.id, item]))
  )
  const recent = recentIds
    .map((id) => byId.get(id))
    .filter((item) => item !== undefined)
    .slice(0, SHOWN)
  if (recent.length === 0) return [...groups]
  const taken = new Set(recent)
  return [
    ["Recent", recent],
    ...groups
      .map(([heading, items]): [string, Array<Item>] => [
        heading,
        items.filter((item) => !taken.has(item)),
      ])
      .filter(([, items]) => items.length > 0),
  ]
}
