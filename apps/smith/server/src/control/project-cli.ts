/**
 * `smith project …` and `smith open`: manage the projects of the sidebar of
 * a running Smith from a shell (see `services/sidebar.ts`).
 *
 *   project list [--json]
 *   project add PATH [--top | --to N | --before P | --after P]
 *   project remove PATH
 *   project move PATH (--to N | --top | --bottom | --before P | --after P)
 *   project collapse|expand PATH
 *   project pin|unpin AGENT
 *   open AGENT|PATH [--open]
 *
 * All take --machine M (another machine of the hub), --url URL (or
 * SMITH_URL), and --json. Like `smith agent`, the command finds the server
 * in `<data>/server.json`.
 */
import type { SidebarResult } from "../services/sidebar.ts"
import { formatSidebarResult } from "../services/sidebar-format.ts"
import {
  parseCommandArgs,
  readServerUrl,
  requester,
  stringOption,
  UsageError,
} from "./cli.ts"

const BOOLEAN_FLAGS = new Set(["json", "help", "top", "bottom", "open"])

export const PROJECT_USAGE = `Usage: smith project <command> [options]

  list                                List the sidebar projects in order, with
                                      their agent counts and the pinned agents
  add PATH [--top | --to N]           Add a folder (it must exist). Also
          [--before P | --after P]    --before and --after a listed project
  remove PATH                         Remove a project from the sidebar, like
                                      Remove from List; it deletes nothing
  move PATH --to N | --top | --bottom | --before P | --after P
                                      Move a project (places count from 1)
  collapse PATH | expand PATH         Collapse or expand a project
  pin AGENT | unpin AGENT             Pin or unpin an agent

smith open AGENT|PATH [--open]        Show an agent or a project in the open
                                      Smith pages; --open also opens the
                                      project's most recent agent

  PATH: a folder path, or the name of a listed project.
  --machine M: another machine of the hub. --json prints JSON.
  --url URL (or SMITH_URL) talks to another Smith server.`

/** An agent ID such as `s12`, `smith:s12`, or `workbox:s12`. */
export function looksLikeAgentId(value: string) {
  return /^(?:[^:\s/]+:)?s\d+$/.test(value.trim())
}

/** `smith project …` (or `smith open …` with `open`). Returns the exit code. */
export async function projectCommand(
  argv: string[],
  dataDir: string,
  mode: "project" | "open" = "project"
): Promise<number> {
  let parsed: ReturnType<typeof parseCommandArgs>
  try {
    parsed = parseCommandArgs(argv, BOOLEAN_FLAGS)
  } catch (error) {
    console.error((error as Error).message)
    return 1
  }
  const { positional, options } = parsed
  const [command, ...rest] =
    mode === "open" ? ["show", ...positional] : positional
  if (
    !command ||
    command === "help" ||
    options.has("help") ||
    (mode === "open" && rest.length === 0)
  ) {
    console.log(PROJECT_USAGE)
    return (command && command !== "show") || options.has("help") ? 0 : 1
  }
  const json = options.get("json") === true
  try {
    const urlOption = stringOption(options, "url")
    const explicitUrl = Boolean(urlOption || process.env.SMITH_URL?.trim())
    const request = requester(
      urlOption?.replace(/\/+$/, "") ?? readServerUrl(dataDir)
    )
    const machine = stringOption(options, "machine")
    // A relative path is from this directory, when the server is here.
    const local = !machine && !explicitUrl
    const target = rest[0]
    const need = (what: string) => {
      if (!target) throw new UsageError(`${command} needs ${what}.`)
      if (rest.length > 1)
        throw new UsageError(`Too many arguments: ${rest.join(" ")}`)
      return target
    }
    const place = () => {
      const to = stringOption(options, "to")
      const before = stringOption(options, "before")
      const after = stringOption(options, "after")
      return {
        ...(to !== undefined ? { to: Number(to) } : {}),
        ...(before ? { before } : {}),
        ...(after ? { after } : {}),
        ...(options.get("top") === true ? { top: true } : {}),
        ...(options.get("bottom") === true ? { bottom: true } : {}),
      }
    }
    let body: Record<string, unknown>
    switch (command) {
      case "list":
        body = { action: "list" }
        break
      case "add":
      case "move":
        body = { action: command, path: need("a path"), ...place() }
        break
      case "remove":
      case "collapse":
      case "expand":
        body = { action: command, path: need("a path") }
        break
      case "pin":
      case "unpin":
        body = { action: command, agent: need("an agent ID") }
        break
      case "show": {
        const value = need("an agent ID or a path")
        body = {
          action: "show",
          ...(looksLikeAgentId(value) ? { agent: value } : { path: value }),
          ...(options.get("open") === true ? { open: true } : {}),
        }
        break
      }
      default:
        throw new UsageError(`Unknown command: ${command}`)
    }
    const result = (await request("POST", "/api/sidebar/action", {
      body: {
        ...body,
        ...(machine ? { machine } : {}),
        ...(local ? { cwd: process.cwd() } : {}),
      },
    })) as SidebarResult & { ok?: boolean }
    const { ok: _ok, ...clean } = result
    console.log(
      json ? JSON.stringify(clean, null, 2) : formatSidebarResult(clean)
    )
    return 0
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error(
      error instanceof UsageError ? `${message}\n\n${PROJECT_USAGE}` : message
    )
    return 1
  }
}
