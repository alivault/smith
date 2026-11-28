import type { AgentSummary, ToolBlock } from "./types"

/** "now", "5m", "3h", "2d", or a short date, like the web sidebar. */
export function relativeTime(iso: string | undefined, now = Date.now()) {
  if (!iso) return ""
  const time = Date.parse(iso)
  if (!Number.isFinite(time) || time <= 0) return ""
  const seconds = Math.max(0, Math.round((now - time) / 1000))
  if (seconds < 60) return "now"
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes}m`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours}h`
  const days = Math.round(hours / 24)
  if (days < 7) return `${days}d`
  return new Date(time).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  })
}

/** The time a list row shows: the last activity of the agent. */
export function agentActivity(agent: AgentSummary) {
  return agent.lastMessageAt ?? agent.lastUserMessageAt ?? agent.modified
}

/** The last path segment of a project. */
export function projectName(path: string) {
  const parts = path.split("/").filter(Boolean)
  return parts[parts.length - 1] ?? path
}

/** A project path with the home folder as ~. */
export function shortPath(path: string) {
  return path
    .replace(/^\/private\/var\/folders\/[^/]+\/[^/]+\/T\//, "$TMPDIR/")
    .replace(/^\/Users\/[^/]+/, "~")
    .replace(/^\/home\/[^/]+/, "~")
}

export function agentTitle(agent: Pick<AgentSummary, "title" | "name">) {
  return agent.title?.trim() || agent.name?.trim() || "New agent"
}

function toolArgs(args: unknown): Record<string, unknown> | undefined {
  if (!args) return undefined
  if (typeof args === "object") return args as Record<string, unknown>
  if (typeof args !== "string") return undefined
  try {
    const parsed: unknown = JSON.parse(args)
    return parsed && typeof parsed === "object"
      ? (parsed as Record<string, unknown>)
      : undefined
  } catch {
    // Partial JSON while the model streams the call: show the start.
    const match = /"(?:command|path|pattern|query)"\s*:\s*"([^"]*)/.exec(args)
    return match ? { command: match[1] } : undefined
  }
}

function text(args: Record<string, unknown> | undefined, ...keys: string[]) {
  for (const key of keys) {
    const value = args?.[key]
    if (typeof value === "string" && value.trim()) return value.trim()
  }
  return ""
}

/** One line about a tool call: the command, path, or query. */
export function toolSummary(block: ToolBlock) {
  const args = toolArgs(block.args)
  let summary = ""
  switch (block.name) {
    case "bash":
      summary = text(args, "command")
      break
    case "read":
    case "write":
    case "edit":
      summary = text(args, "path", "filePath", "file_path")
      break
    case "grep":
    case "find":
    case "glob":
      summary = text(args, "pattern", "query", "path")
      break
    default:
      summary =
        text(
          args,
          "command",
          "path",
          "query",
          "url",
          "pattern",
          "prompt",
          "name",
          "title"
        ) ||
        (args
          ? Object.values(args)
              .filter((value) => typeof value === "string")
              .join(" ")
          : "")
  }
  summary = summary.replace(/\s+/g, " ").trim()
  if (summary) return shortPath(summary)
  if (block.running) return "Running"
  if (block.isError) return "Failed"
  return "Done"
}

/** Markdown as plain text, for one-line previews. */
export function plainText(markdown: string) {
  return markdown
    .replace(/```[\s\S]*?(```|$)/g, " ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(^|\s)#{1,6}\s+/g, "$1")
    .replace(/(\*\*|__|~~)(.*?)\1/g, "$2")
    .replace(/(^|\s)[-*+]\s+/g, "$1")
    .replace(/\|/g, " ")
    .replace(/\s+/g, " ")
    .trim()
}
