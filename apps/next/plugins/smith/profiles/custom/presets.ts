import type { Binding } from "../contract.ts"
import { simpleCommands, commandWords } from "../delegation.ts"
import { shell } from "../policy.ts"

export type Preset = {
  name: string
  base: Binding["name"]
  denyTools: string[]
  denyCommands: string[]
}
export const maxBytes = 65536
const bases = ["builder", "reviewer", "researcher", "read-only"] as const
// Even a future expansion of the built-ins should not automatically give
// sessions made with these snapshots new tools. The base gate still applies.
const common = ["read", "todo", "ask_user", "reply"]
const builder = [
  ...common,
  "edit",
  "write",
  "bash",
  "job_start",
  "job_stop",
  "job_list",
  "job_output",
]
const offline = [...common, shell]
const invalid = () => new Error("Invalid Smith profile preset configuration")

function json(text: string): unknown {
  if (
    typeof text !== "string" ||
    text.length > maxBytes ||
    new TextEncoder().encode(text).byteLength > maxBytes
  )
    throw invalid()
  // JSON.parse silently drops earlier duplicate keys (including escaped ones).
  // Count key tokens and compare with the keys left in the parsed objects.
  let count = 0
  try {
    const parsed: unknown = JSON.parse(text, (_, value: unknown) => {
      if (value && typeof value === "object" && !Array.isArray(value))
        count += Object.keys(value).length
      return value
    })
    for (const token of text.matchAll(/"(?:[^"\\]|\\.)*"(\s*:)?/g))
      if (token[1]) count--
    if (count === 0) return parsed
  } catch {
    /* JSON errors can quote private contents. */
  }
  throw invalid()
}
function record(value: unknown, keys: string[]): Record<string, unknown> {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some((key) => !keys.includes(key))
  )
    throw invalid()
  return value as Record<string, unknown>
}
function list(value: unknown, valid: (item: string) => boolean): string[] {
  if (value === undefined) return []
  if (
    !Array.isArray(value) ||
    value.length > 32 ||
    value.some((item) => typeof item !== "string" || !valid(item)) ||
    new Set(value).size !== value.length
  )
    throw invalid()
  return [...value]
}
function parse(value: unknown): Preset {
  const obj = record(value, ["name", "base", "denyTools", "denyCommands"])
  const name = obj.name
  const base = bases.find((item) => item === obj.base)
  if (
    typeof name !== "string" ||
    !/^[a-z][a-z0-9-]{0,47}$/.test(name) ||
    ["full", "unbound", "constructor", ...bases].includes(name) ||
    !base
  )
    throw invalid()
  // 'bash' also removes dependent job launches and the offline shell.
  const tools = base === "builder" ? builder : [...offline, "bash"]
  const denyTools = list(obj.denyTools, (tool) => tools.includes(tool))
  const denyCommands = list(
    obj.denyCommands,
    (entry) =>
      entry.length <= 160 &&
      /^[a-zA-Z0-9_][a-zA-Z0-9_.+-]*(?: [a-zA-Z0-9_./@=:+-]+)*$/.test(entry)
  )
  if (!denyTools.length && !denyCommands.length) throw invalid()
  return { name, base, denyTools, denyCommands }
}
export function parseProfiles(text: string): Preset[] {
  const { version, presets } = record(json(text), ["version", "presets"])
  if (version !== 1 || !Array.isArray(presets) || presets.length > 32)
    throw invalid()
  const rows = presets.map(parse)
  if (new Set(rows.map((p) => p.name)).size !== rows.length) throw invalid()
  return rows
}
// Store JSON.stringify(resolvePreset(...)) once, never a name to look up later.
export function resolvePreset(
  presets: readonly Preset[],
  name: string
): Preset {
  const preset = presets.find((p) => p.name === name)
  if (!preset) throw new Error("Unknown Smith profile preset")
  return parse(preset)
}
export function decodePreset(snapshot: string): Preset {
  if (snapshot.length > 16384) throw invalid()
  return parse(json(snapshot))
}

// Literal leading words, not shell patterns or regexes. This prevents mistakes
// in both main and delegated calls; it cannot contain an adversarial shell.
function program(words: string[]) {
  return words[0]?.split("/").at(-1)
}
function matches(words: string[], prefixes: string[][]) {
  const name = program(words)
  return prefixes.some((prefix) =>
    prefix.every((part, i) => (i === 0 ? name : words[i]) === part)
  )
}

export function deniedByPreset(
  preset: Preset,
  tool: string,
  command?: unknown
): boolean {
  const { denyTools, denyCommands } = preset
  if (
    !(preset.base === "builder" ? builder : offline).includes(tool) ||
    denyTools.includes(tool)
  )
    return true
  if (!["bash", "job_start", shell].includes(tool)) return false
  if (denyTools.includes("bash")) return true
  if (!denyCommands.length) return false
  if (typeof command !== "string" || !command.trim() || command.length > 65536)
    return true
  const prefixes = denyCommands.map((entry) => entry.split(" "))
  try {
    for (const segment of simpleCommands(command.replace(/\\\n/g, ""))) {
      if (matches(segment, prefixes)) return true
      let words = commandWords(segment)
      if (matches(words, prefixes)) return true
      // Common absolute wrappers and privilege changes (including in main).
      for (
        let depth = 0;
        ["env", "sudo", "doas"].includes(program(words) ?? "");
        depth++
      ) {
        if (depth >= 8) return true
        let i = 1
        while (words[i]?.startsWith("-")) {
          if (["-u", "-g", "-C"].includes(words[i++]!)) i++
        }
        words = commandWords(words.slice(i))
        if (matches(words, prefixes)) return true
      }
      // Don't lose e.g. `git push` behind common repository or config flags.
      if (program(words) === "git") {
        let i = 1
        while (words[i]?.startsWith("-")) {
          const flag = words[i++]!
          if (
            ["-C", "-c", "--git-dir", "--work-tree", "--namespace"].includes(
              flag
            )
          )
            i++
        }
        const git = ["git", ...words.slice(i)]
        if (matches(git, prefixes)) return true
      }
    }
    return false
  } catch {
    return true
  }
}
