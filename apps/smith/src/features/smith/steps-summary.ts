import type { AssistantConversationBlock } from "@/features/smith/assistant-blocks"

type ToolCall = Extract<AssistantConversationBlock, { type: "tool" }>

type Deed = { verb: string; one: string; many?: string; thing?: string }

const SEARCHES = new Set("ag egrep fd fgrep find grep mdfind rg".split(" "))
const SEARCH_HELPERS = new Set(
  "awk cat cd cut echo head ls sed sort tail tr true uniq wc".split(" ")
)

export function isSearchCommand(command: string) {
  const bare = command
    .replace(/\\./g, "_")
    .replace(/'[^']*'|"[^"]*"/g, "_")
    .replace(/\d?>\s*(?:&\d|\/dev\/null)/g, " ")
  if (/[>`$]|<<|\bsed\b[^|;&]*\s-i|-exec\b|-delete\b/.test(bare)) return false
  let searches = false
  for (const part of bare.split(/[|;&\n]+/)) {
    const [name = "", next] = part.trim().split(/\s+/)
    if (!name) continue
    if (SEARCHES.has(name) || (name === "git" && next === "grep"))
      searches = true
    else if (!SEARCH_HELPERS.has(name)) return false
  }
  return searches
}

export function withoutLeadingCd(command: string) {
  return command.replace(
    /^\s*(?:set\s+-\S+(?:\s+pipefail)?\s*(?:&&|;|\n)\s*)?cd\s+(?:"[^"]*"|'[^']*'|[^\s;&|]+)\s*(?:&&|;|\n)\s*(?=\S)/,
    ""
  )
}

function argsOf({ args }: ToolCall): Record<string, unknown> {
  if (typeof args !== "string") return (args ?? {}) as Record<string, unknown>
  try {
    return (JSON.parse(args) ?? {}) as Record<string, unknown>
  } catch {
    return {}
  }
}

const SEARCH: Deed = { verb: "ran", one: "search", many: "searches" }

function deedOf(call: ToolCall, displayName: (name: string) => string): Deed {
  const name = call.name ?? ""
  const args = argsOf(call)
  const path = args.path ?? args.file_path
  const file = {
    one: "file",
    thing: typeof path === "string" ? path : undefined,
  }
  switch (name) {
    case "read":
      return { verb: "read", ...file }
    case "edit":
      return { verb: "edited", ...file }
    case "write":
      return { verb: "wrote", ...file }
    case "open_file":
      return { verb: "showed", ...file }
    case "grep":
    case "glob":
    case "find":
    case "ls":
      return SEARCH
    case "bash":
      return typeof args.command === "string" && isSearchCommand(args.command)
        ? SEARCH
        : { verb: "ran", one: "command" }
    case "codemode":
      return { verb: "ran", one: "script" }
    case "job_start":
      return { verb: "started", one: "job" }
    case "web_search":
      return { verb: "ran", one: "web search", many: "web searches" }
    case "fetch_content":
      return { verb: "fetched", one: "page" }
    case "tabs":
      return Array.isArray(args.changes) && args.changes.length > 0
        ? { verb: "arranged the tabs", one: "" }
        : { verb: "looked at the tabs", one: "" }
    case "todo":
      return { verb: "updated the todo list", one: "" }
    case "agents":
      return args.action === "send"
        ? { verb: "sent", one: "message" }
        : { verb: "checked on agents", one: "" }
    default:
      return { verb: `used ${displayName(name)}`, one: "" }
  }
}

export function stepsSummary(
  blocks: Iterable<AssistantConversationBlock | undefined>,
  displayName: (name: string) => string
) {
  const kinds = new Map<
    string,
    { deed: Deed; calls: number; things: Set<string> }
  >()
  for (const block of blocks) {
    if (block?.type !== "tool") continue
    const deed = deedOf(block, displayName)
    const key = `${deed.verb} ${deed.one}`
    const kind = kinds.get(key) ?? { deed, calls: 0, things: new Set() }
    kinds.set(key, kind)
    if (deed.thing) kind.things.add(deed.thing)
    else kind.calls += 1
  }
  const parts = new Map<string, string[]>()
  for (const { deed, calls, things } of kinds.values()) {
    const counts = parts.get(deed.verb) ?? []
    parts.set(deed.verb, counts)
    if (!deed.one) continue
    const count = calls + things.size
    counts.push(
      `${count} ${count === 1 ? deed.one : (deed.many ?? `${deed.one}s`)}`
    )
  }
  const text = [...parts]
    .map(([verb, counts]) => `${verb} ${counts.join(" and ")}`.trim())
    .join(", ")
  return text.charAt(0).toUpperCase() + text.slice(1)
}
