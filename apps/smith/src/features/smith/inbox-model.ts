import type { AgentListEntry } from "@/lib/smith/api"
import type { AvatarOwner } from "@/features/smith/project-avatar"
import { agentStatusGroup } from "@/features/smith/agent-status"

export type InboxGroup = "waiting" | "done"

export type InboxItem = {
  id: string
  machineId: string
  agentKey: string
  group: InboxGroup
  title: string
  project: string
  agent: AvatarOwner
  text: string
  time?: string
}

export type InboxSource = {
  machineId: string
  entriesByKey: ReadonlyMap<string, AgentListEntry>
  activeAgent: { agentId: string; agentKey: string }
}

export type Inbox = {
  items: ReadonlyArray<InboxItem>
  dismissedIds: ReadonlySet<string>
}

export const EMPTY_INBOX: Inbox = {
  items: [],
  dismissedIds: new Set(),
}

export function inboxItemId(machineId: string, agentKey: string) {
  return `${machineId}\0${agentKey}`
}

export function shownAgentKey({ entriesByKey, activeAgent }: InboxSource) {
  const { agentId, agentKey } = activeAgent
  if (agentKey && entriesByKey.has(agentKey)) return agentKey
  if (!agentId) return agentKey
  for (const [key, entry] of entriesByKey) if (entry.id === agentId) return key
  return agentKey || agentId
}

function inboxGroup(entry: AgentListEntry): InboxGroup | null {
  const status = agentStatusGroup(entry)
  if (status === "waiting") return "waiting"
  if (status === "done" && !entry.parent) return "done"
  return null
}

function itemTime(entry: AgentListEntry) {
  return entry.lastMessageAt || entry.modified || entry.lastUserMessageAt
}

function timeValue(item: InboxItem) {
  const time = item.time ? new Date(item.time).getTime() : 0
  return Number.isNaN(time) ? 0 : time
}

function compareItems(left: InboxItem, right: InboxItem) {
  if (left.group !== right.group) return left.group === "waiting" ? -1 : 1
  return (
    timeValue(right) - timeValue(left) ||
    (left.id < right.id ? -1 : left.id > right.id ? 1 : 0)
  )
}

function sameItem(left: InboxItem, right: InboxItem) {
  return (
    left.id === right.id &&
    left.group === right.group &&
    left.title === right.title &&
    left.project === right.project &&
    left.agent.id === right.agent.id &&
    left.agent.family === right.agent.family &&
    left.text === right.text &&
    left.time === right.time
  )
}

export function nextInbox(
  previous: Inbox,
  sources: ReadonlyArray<InboxSource>
): Inbox {
  const dismissedIds = new Set(previous.dismissedIds)
  const items: Array<InboxItem> = []
  for (const source of sources) {
    const { machineId, entriesByKey } = source
    const shownKey = shownAgentKey(source)
    for (const [agentKey, entry] of entriesByKey) {
      const id = inboxItemId(machineId, agentKey)
      const group = inboxGroup(entry)
      if (group !== "done") dismissedIds.delete(id)
      if (!group || agentKey === shownKey || dismissedIds.has(id)) continue
      items.push({
        id,
        machineId,
        agentKey,
        group,
        title: entry.title,
        project: entry.cwd?.trim() ?? "",
        agent: { id: entry.id, family: entry.family },
        text:
          (group === "waiting" ? entry.question : entry.lastMessagePreview)
            ?.replace(/\*\*|`/g, "")
            .trim() ?? "",
        time: itemTime(entry),
      })
    }
  }
  items.sort(compareItems)
  const sameItems =
    items.length === previous.items.length &&
    items.every((item, index) => sameItem(item, previous.items[index]))
  return { items: sameItems ? previous.items : items, dismissedIds }
}

export function dismissInboxItems(
  inbox: Inbox,
  ids: ReadonlySet<string>
): Inbox {
  const done = inbox.items.filter(
    (item) => ids.has(item.id) && item.group === "done"
  )
  if (done.length === 0) return inbox
  return {
    items: inbox.items.filter((item) => !done.includes(item)),
    dismissedIds: new Set([
      ...inbox.dismissedIds,
      ...done.map((item) => item.id),
    ]),
  }
}

export function undismissInboxItems(
  inbox: Inbox,
  ids: ReadonlySet<string>
): Inbox {
  return {
    ...inbox,
    dismissedIds: new Set([...inbox.dismissedIds].filter((id) => !ids.has(id))),
  }
}

export function inboxLabel(count: number) {
  if (count <= 0) return "Inbox"
  return `Inbox, ${count} agent${count === 1 ? "" : "s"} need${count === 1 ? "s" : ""} you`
}
