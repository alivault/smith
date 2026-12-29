import type { AgentStatusGroup } from "@/features/smith/agent-status"

/**
 * The pure part of the icon strip that stays when the left sidebar
 * collapses (see `sidebar-strip.tsx`).
 */

/** The dot of an agent in words. Idle agents have no dot. */
export const STRIP_STATUS_TEXT: Partial<Record<AgentStatusGroup, string>> = {
  waiting: "waits for your answer",
  done: "done",
  working: "working",
}

/** Two letters for an agent: "TB" for "tivo bot", "Re" for "Refactor". */
export function agentMonogram(title: string) {
  const words = title.match(/[\p{L}\p{N}]+/gu) ?? []
  const [first = "?", second] = words
  const letters = [...first]
  return second
    ? (letters[0]! + [...second][0]!).toUpperCase()
    : letters[0]!.toUpperCase() + (letters[1] ?? "").toLowerCase()
}

/**
 * OKLCH hues that look clearly different at the same lightness. Amber and
 * blue are not in the list: they are the colors of the status dots.
 */
export const PROJECT_HUES = [22, 55, 115, 155, 195, 290, 330]

/**
 * The hue of the letter of a project, from a hash (FNV-1a) of its machine
 * and path. So nothing is stored, each device has the same color, and other
 * projects do not change it. Two projects can have the same color.
 */
export function projectHue(machineId: string, project: string) {
  const key = `${machineId}:${project}`
  let hash = 0x811c9dc5
  for (let index = 0; index < key.length; index += 1)
    hash = Math.imul(hash ^ key.charCodeAt(index), 0x01000193)
  // Names that differ only at the end need more mixing (from MurmurHash3).
  hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b)
  hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35)
  hash ^= hash >>> 16
  return PROJECT_HUES[(hash >>> 0) % PROJECT_HUES.length]!
}
