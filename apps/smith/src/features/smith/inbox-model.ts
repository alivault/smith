import type { AgentListEntry } from "@/lib/smith/api"
import { agentStatusGroup } from "@/features/smith/agent-status-filter"

/**
 * The pure part of the inbox (see `inbox-page.tsx`): which agents of all
 * machines need the user now, and in which order.
 *
 * An agent leaves the inbox when the user has dealt with it, not when the
 * user looks at it. To open a finished agent marks it read, so the inbox
 * keeps it as the "opened" agent, also when the user comes back to the page,
 * until the user goes to another agent, sends a message to it (it works
 * again), or presses Done.
 */

export type InboxGroup = "waiting" | "done"

export type InboxItem = {
  /** `<machine>\0<agent key>`; see `inboxItemId`. */
  id: string
  machineId: string
  agentKey: string
  group: InboxGroup
  /** Nobody has read the last turn yet. */
  unread: boolean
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
  activeAgent: {
    agentId: string
    agentKey: string
    /** A page of the window, such as the inbox, is in front of the agent. */
    covered?: boolean
  }
}

export type Inbox = {
  /** The agents with a question, then the finished ones; newest first. */
  items: ReadonlyArray<InboxItem>
  /** The items that are not on the screen now and that nobody has read. */
  count: number
  /** The agent that is on the screen, or "". */
  shownId: string
  /** The finished agent that the user opened: read, but not dealt with. */
  openedId: string
  /** The finished agents that nobody has read, as last seen. */
  unreadIds: ReadonlySet<string>
  /** Done was pressed, but the agent list still says unread. */
  dismissedIds: ReadonlySet<string>
}

export const EMPTY_INBOX: Inbox = {
  items: [],
  count: 0,
  shownId: "",
  openedId: "",
  unreadIds: new Set(),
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
    left.unread === right.unread &&
    left.title === right.title &&
    left.project === right.project &&
    left.text === right.text &&
    left.time === right.time
  )
}

function countItems(items: ReadonlyArray<InboxItem>, shownId: string) {
  return items.filter(
    (item) => item.id !== shownId && (item.group === "waiting" || item.unread)
  ).length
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
  let shownId = ""
  const covered = sources.some((source) => source.activeAgent.covered)
  for (const source of sources) {
    const key = shownAgentKey(source)
    if (key) shownId = inboxItemId(source.machineId, key)
  }
  // The list of a machine can be away for a moment while the page opens the
  // machine. Forget an unread agent only when its entry says that it is read.
  const unreadIds = new Set(previous.unreadIds)
  const dismissedIds = new Set(previous.dismissedIds)
  let openedId = ""
  // The user looks at the inbox: the agent that was opened last stays.
  if (covered) openedId = previous.openedId
  else if (shownId && shownId === previous.shownId) openedId = previous.openedId
  else if (previous.unreadIds.has(shownId)) openedId = shownId
  // The user goes back from the inbox to the agent.
  else if (shownId === previous.openedId) openedId = shownId

  const items: Array<InboxItem> = []
  for (const { machineId, entriesByKey } of sources) {
    for (const [agentKey, entry] of entriesByKey) {
      const id = inboxItemId(machineId, agentKey)
      let group = inboxGroup(entry)
      const unread = group === "done"
      if (!unread) dismissedIds.delete(id)
      else if (dismissedIds.has(id)) continue
      if (unread) unreadIds.add(id)
      else unreadIds.delete(id)
      if (id === openedId && !unread) {
        // It works or asks again: the user dealt with the last turn.
        if (agentStatusGroup(entry) === "idle") group = "done"
        else openedId = ""
      }
      if (!group) continue
      items.push({
        id,
        machineId,
        agentKey,
        group,
        unread,
        title: entry.title,
        project: entry.cwd?.trim() ?? "",
        text:
          (group === "waiting"
            ? entry.question
            : entry.lastMessagePreview
          )?.trim() ?? "",
        time: itemTime(entry),
      })
    }
  }
  items.sort(compareItems)
  const sameItems =
    items.length === previous.items.length &&
    items.every((item, index) => sameItem(item, previous.items[index]))
  return {
    items: sameItems ? previous.items : items,
    count: countItems(items, shownId),
    shownId,
    openedId,
    unreadIds,
    dismissedIds,
  }
}

/**
 * The user pressed Done: the finished agents of `ids` leave at once, also
 * the open one. A question stays: only an answer ends it.
 */
export function dismissInboxItems(
  inbox: Inbox,
  ids: ReadonlySet<string>
): Inbox {
  const done = inbox.items.filter(
    (item) => ids.has(item.id) && item.group === "done"
  )
  if (done.length === 0) return inbox
  const items = inbox.items.filter((item) => !done.includes(item))
  const unreadIds = new Set(inbox.unreadIds)
  const dismissedIds = new Set(inbox.dismissedIds)
  for (const item of done) {
    unreadIds.delete(item.id)
    if (item.unread) dismissedIds.add(item.id)
  }
  return {
    ...inbox,
    items,
    count: countItems(items, inbox.shownId),
    openedId: ids.has(inbox.openedId) ? "" : inbox.openedId,
    unreadIds,
    dismissedIds,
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
