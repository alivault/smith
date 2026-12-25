// Which heading a command is listed under before anything is typed. Commands of
// other plugins land in More, so nothing goes missing.
export const groups = [
  "Agent",
  "New",
  "Go to",
  "Panes",
  "Project",
  "Settings",
  "More",
] as const
export type Group = (typeof groups)[number]

const table: Record<Exclude<Group, "More">, readonly string[]> = {
  Agent: [
    "pi.transcript.*",
    "pi.providers.*",
    "pi.sessions.*",
    "pi.things.*",
    "pi.coding.pin-session",
    "pi.coding.unpin-session",
    "pi.subagents.*",
  ],
  New: [
    "pi.coding.new-session",
    "pi.coding.new-project",
    "pi.coding.new-thing",
    "pi.terminals.new",
  ],
  "Go to": [
    "alivault.smith.search-agents",
    "alivault.smith.open-agent-by-position",
    "pi.sessions.switch",
    "pi.coding.open-inbox",
    "pi.chrome.home",
    "pi.chrome.switch-app",
    "pi.search.*",
    "pi.radius.radius-pis",
    "pi.agent-to-agent.*",
  ],
  Panes: [
    "pi.layout.*",
    "pi.terminals.*",
    "pi.coding.show-sidebar",
    "pi.coding.hide-sidebar",
    "pi.coding.hide-things",
    "pi.coding.show-content",
    "pi.coding.show-all-things",
    "pi.coding.close-side-panel",
    "alivault.smith.*",
  ],
  Project: [
    "pi.coding.settings",
    "pi.coding.rename-project",
    "pi.coding.archive-project",
    "pi.coding.delete-project",
    "pi.coding.restore-project",
  ],
  Settings: [
    "alivault.smith.open-settings",
    "alivault.smith.keyboard-shortcuts",
    "alivault.smith.machines",
    "alivault.smith.notification-settings",
    "pi.sessions.default-model",
    "pi.sessions.default-thinking",
    "pi.sessions.default-location",
    "pi.sessions.make-default",
    "pi.chrome.*",
    "pi.backup.*",
    "pi.radius.*",
  ],
}
const exact = new Map<string, Group>()
const families = new Map<string, Group>()
for (const [group, ids] of Object.entries(table) as [Group, string[]][])
  for (const id of ids)
    if (id.endsWith(".*")) families.set(id.slice(0, -1), group)
    else exact.set(id, group)

/** A command named by itself wins over its plugin's group. */
export function groupOf(id: string): Group {
  return exact.get(id) ?? families.get(id.replace(/[^.]+$/, "")) ?? "More"
}
