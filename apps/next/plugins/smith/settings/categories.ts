// One place decides where a setting lives. A place's items are plugins' own, so
// anything unknown still has a home: configuration in Other, documents in Files.
export type CategoryId =
  | "general"
  | "models"
  | "defaults"
  | "instructions"
  | "tools"
  | "mcp"
  | "browser"
  | "machines"
  | "network"
  | "secrets"
  | "backup"
  | "other"
  | "content"
  | "access"
  | "plugins"

export type Category = {
  id: CategoryId
  title: string
  description: string
  group: "Agents" | "System" | "Access"
  /** Extra words the search field finds it by. */
  words: string
  /** Kinds or interfaces whose items it shows. */
  kinds: readonly string[]
}

export const categories: readonly Category[] = [
  {
    id: "general",
    title: "General",
    description: "The basics of this place.",
    group: "Agents",
    words: "rename name inherit opens with",
    kinds: [],
  },
  {
    id: "models",
    title: "Models",
    description: "Model providers your agents can use.",
    group: "Agents",
    words:
      "provider api key anthropic openai login account usage limits subscription",
    kinds: ["pi.providers.model-provider"],
  },
  {
    id: "defaults",
    title: "Agent defaults",
    description: "What new agents start with, and how agents work.",
    group: "Agents",
    words:
      "model thinking machine folder new session compact compaction context tokens limit summary subagents worktree env copy files",
    kinds: [
      "pi.sessions.defaults",
      "pi.sessions.agent",
      "alivault.smith.context",
      "alivault.smith.limits",
    ],
  },
  {
    id: "instructions",
    title: "Instructions",
    description: "Rules, AGENTS.md files, skills and prompt templates.",
    group: "Agents",
    words: "agents.md skills prompts templates rules system prompt",
    kinds: [
      "pi.prompt.instructions",
      "pi.prompt.agents-files",
      "pi.prompt.skills",
      "pi.prompt.templates",
    ],
  },
  {
    id: "tools",
    title: "Tools",
    description: "What agents may do. Changes apply to agents here and below.",
    group: "Agents",
    words: "permissions bash read write browser subagents code mode",
    kinds: ["pi.harness.agent-tools"],
  },
  {
    id: "mcp",
    title: "MCP servers",
    description: "Tools from Model Context Protocol servers.",
    group: "Agents",
    words: "mcp.json connect integration",
    kinds: ["pi.mcp.server", "pi.mcp.files"],
  },
  {
    id: "browser",
    title: "Browser",
    description: "What agents may use of your own browser.",
    group: "Agents",
    words: "chrome extension tab cookies sign-in login import share pair",
    kinds: [],
  },
  {
    id: "machines",
    title: "Machines",
    description: "Computers agents work on, and the ports they forward.",
    group: "System",
    words: "ssh host device ports forwards memory resources ram",
    kinds: ["pi.environments.machine", "pi.ports.forwards"],
  },
  {
    id: "network",
    title: "Network",
    description: "How you and your other devices reach Smith.",
    group: "System",
    words: "public address radius url https domain host",
    kinds: ["pi.public-address.address", "pi.radius.account"],
  },
  {
    id: "secrets",
    title: "Secrets",
    description: "Where keys and tokens are kept.",
    group: "System",
    words: "vault keychain password token",
    kinds: ["pi.secrets.vault", "pi.secrets.settings"],
  },
  {
    id: "backup",
    title: "Backup",
    description: "Copies of your data.",
    group: "System",
    words: "restore export snapshot",
    kinds: ["pi.backup.backup"],
  },
  {
    id: "other",
    title: "Other",
    description: "Settings from other plugins.",
    group: "System",
    words: "plugin",
    kinds: [],
  },
  {
    id: "content",
    title: "Files and boards",
    description: "Documents, boards and widgets kept here.",
    group: "System",
    words: "documents canvas widgets things",
    kinds: [],
  },
  {
    id: "access",
    title: "People",
    description: "Who can open this and what they may do.",
    group: "Access",
    words: "share invite members roles groups private",
    kinds: [],
  },
  {
    id: "plugins",
    title: "Plugins",
    description: "Installed plugins and the policy files that manage them.",
    group: "Access",
    words: "extensions install update policy",
    kinds: [],
  },
]
const byKind = new Map(
  categories.flatMap(({ id, kinds }) => kinds.map((kind) => [kind, id]))
)

/**
 * The category of a kind. `group` is its interface's name, when it has one: a
 * named kind wins, so port forwarding sits with machines, not the agent tools.
 */
export function categoryOf(
  kind: string,
  group: string,
  configuration: boolean
): CategoryId {
  return (
    byKind.get(kind) ??
    byKind.get(group) ??
    (configuration ? "other" : "content")
  )
}
export const isCategory = (value: string | undefined): value is CategoryId =>
  categories.some(({ id }) => id === value)

export function matchesSearch(query: string, ...text: string[]) {
  const words = query.trim().toLocaleLowerCase().split(/\s+/)
  const all = text.join(" ").toLocaleLowerCase()
  return words.every((word) => all.includes(word))
}
