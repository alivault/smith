import type { Prompt } from "./contract.ts"

type Part = Prompt["parts"][number]
export type Named = {
  key: string
  title: string
  /** The end of its file's path, or the names of what is in it. */
  detail?: string | undefined
  path?: string
  about: string
  text: string
  /** The parts it is made of. */
  from: readonly Part[]
}

const known: Record<string, readonly [title: string, about: string]> = {
  "": ["Other text", "Text outside the named parts."],
  identity: ["Pi Roam", "What the agent is and where to read how Pi works."],
  codemode: ["Code mode", "The tools that the agent's scripts can call."],
  senders: ["Senders", "How the agent tells who wrote each message."],
  a2a: ["Other agents", "How the agent answers agents of other sessions."],
  where: ["Place", "The session and place the agent is in."],
  mentions: ["Mentions", "How the agent reads and writes @mentions."],
  history: ["History", "How the agent finds messages that were compacted."],
  machine: ["Machine", "The machine and folder the agent's tools run in."],
  skills: ["Skills", "Skills the agent can load when a task matches."],
  workspace_instructions: [
    "Workspace instructions",
    "Instructions written in Settings, for every agent of a place.",
  ],
  instructions: ["Agent instructions", "Instructions for this agent only."],
}

const file = /(?:^|[/\\])[^/\\]+\.md$/i
/** AGENTS.md of every project, on the server's or the agent's machine. */
const everywhere = /[/\\]\.config[/\\]pi[/\\][^/\\]+$/
const home = /^\/(?:home|Users)\/[^/]+(?=\/)/

function words(key: string) {
  const text = key.replace(/[-_.]+/g, " ").trim()
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/** What each part of a prompt is, for people. */
export function named(parts: readonly Part[]): Named[] {
  const rows: Named[] = []
  // The line above the AGENTS.md files goes with the first of them.
  let heading: Part | undefined
  for (const part of parts) {
    if (part.key === "project_context") {
      heading = part
      continue
    }
    const { key } = part
    const from = heading && file.test(key) ? [heading, part] : [part]
    if (from.length > 1) heading = undefined
    const text = from.map((each) => each.text).join("\n\n")
    if (file.test(key)) {
      const global = everywhere.test(key)
      rows.push({
        key,
        title: global ? "Global instructions" : "Project instructions",
        detail: key.split(/[/\\]/).slice(-2).join("/"),
        path: key.replace(home, "~"),
        about: global
          ? "Your own file for every project."
          : "From the project's folder or one above it.",
        text,
        from,
      })
      continue
    }
    const names =
      key === "workspace_instructions"
        ? Array.from(
            text.matchAll(/^<instructions id="[^"]*" name="([^"]*)">$/gm),
            ([, name]) => name
          )
        : key === "skills"
          ? Array.from(
              text.matchAll(/^ {4}<name>(.*)<\/name>$/gm),
              ([, name]) => name
            )
          : []
    const [title, about] = known[key] ?? [
      words(key),
      part.plugin ? `Added by ${part.plugin}.` : "Added by a plugin.",
    ]
    rows.push({
      key,
      title,
      about,
      text,
      from,
      ...(names.length ? { detail: names.join(", ") } : {}),
    })
  }
  return rows
}

const tag = /`[^`\n]*`|<\/?[A-Za-z_][\w:.-]*(?:\s[^<>\n]*)?\/?>/g
/** Markdown reads tags as HTML and hides them; as code they stay visible. */
export function visibleTags(text: string) {
  let fence: string | undefined
  return text
    .split("\n")
    .map((line) => {
      const marker = /^\s*(`{3,}|~{3,})/.exec(line)?.[1]
      if (marker) {
        if (fence === undefined) fence = marker
        else if (marker.startsWith(fence)) fence = undefined
        return line
      }
      return fence === undefined
        ? line.replace(tag, (found) =>
            found.startsWith("`") ? found : `\`${found}\``
          )
        : line
    })
    .join("\n")
}
