import type { AgentListEntry } from "@/lib/smith/api"
import { agentStatusGroup } from "@/features/smith/agent-status"

/**
 * The pure part of the inbox (see `inbox-palette.tsx`): which agents of all
 * machines need the user now, and in which order. The agent that is on the
 * screen is not in it. So a finished agent leaves when the user opens it, and
 * a question of an agent comes back when the user leaves it open.
 */

export type InboxGroup = "waiting" | "done"

export type InboxItem = {
  /** `<machine>\0<agent key>`; see `inboxItemId`. */
  id: string
  machineId: string
  agentKey: string
  group: InboxGroup
  title: string
  project: string
  /** The question, or the start of the last answer. Can be empty. */
  text: string
  /** When the agent asked or finished. */
  time?: string
}

/** The agents of one machine, and the one that is on the screen. */
export type InboxSource = {
  machineId: string
  entriesByKey: ReadonlyMap<string, AgentListEntry>
  activeAgent: { agentId: string; agentKey: string }
}

export type Inbox = {
  /** The agents with a question, then the finished ones; newest first. */
  items: ReadonlyArray<InboxItem>
  /** Done was pressed, but the agent list still says unread. */
  dismissedIds: ReadonlySet<string>
}

export const EMPTY_INBOX: Inbox = {
  items: [],
  dismissedIds: new Set(),
}

export function inboxItemId(machineId: string, agentKey: string) {
  return `${machineId}\0${agentKey}`
}

/** The key of the shown agent of a machine, or "" when it shows none. */
export function shownAgentKey({ entriesByKey, activeAgent }: InboxSource) {
  const { agentId, agentKey } = activeAgent
  if (agentKey && entriesByKey.has(agentKey)) return agentKey
  if (!agentId) return agentKey
  for (const [key, entry] of entriesByKey) if (entry.id === agentId) return key
  return agentKey || agentId
}

/**
 * Whether the inbox can have the agent. The result of a subagent goes to
 * its parent, so a finished subagent is not for the user. Its question is:
 * its own conversation always shows it, and only the user can answer it.
 */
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

/**
 * Questions first. Newest first in both groups: a question can only end
 * with an answer, so with the oldest first, a question that you leave open
 * for days would stay above each new one.
 */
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
    left.text === right.text &&
    left.time === right.time
  )
}

/**
 * The inbox after a change of the agents or of the shown agent. Gives
 * `previous.items` back when no item changes, so the list does not draw
 * again.
 */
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
        text:
          (group === "waiting" ? entry.question : entry.lastMessagePreview)
            // The marks of bold text and code are only noise here.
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

/**
 * The user pressed Done: the finished agents of `ids` leave at once. A
 * question stays: only an answer ends it.
 */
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

/** The server did not take Done: the agents of `ids` are still unread. */
export function undismissInboxItems(
  inbox: Inbox,
  ids: ReadonlySet<string>
): Inbox {
  return {
    ...inbox,
    dismissedIds: new Set([...inbox.dismissedIds].filter((id) => !ids.has(id))),
  }
}

/** The inbox button in words, for its label. */
export function inboxLabel(count: number) {
  if (count <= 0) return "Inbox"
  return `Inbox, ${count} agent${count === 1 ? "" : "s"} need${count === 1 ? "s" : ""} you`
}
