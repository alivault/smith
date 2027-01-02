import type { AgentStatusGroup } from "@/features/smith/agent-status"

export const STRIP_STATUS_TEXT: Partial<Record<AgentStatusGroup, string>> = {
  waiting: "waits for your answer",
  done: "done",
  working: "working",
}

export function initials(name: string) {
  const words = name.match(/[\p{L}\p{N}]+/gu) ?? []
  const [first = "?", second] = words
  const letters = [...first]
  return second
    ? (letters[0]! + [...second][0]!).toUpperCase()
    : letters[0]!.toUpperCase() + (letters[1] ?? "").toLowerCase()
}

export const PROJECT_HUES = [22, 55, 115, 155, 195, 290, 330]

export function projectHue(machineId: string, project: string) {
  const key = `${machineId}:${project}`
  let hash = 0x811c9dc5
  for (let index = 0; index < key.length; index += 1)
    hash = Math.imul(hash ^ key.charCodeAt(index), 0x01000193)
  hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b)
  hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35)
  hash ^= hash >>> 16
  return PROJECT_HUES[(hash >>> 0) % PROJECT_HUES.length]!
}
