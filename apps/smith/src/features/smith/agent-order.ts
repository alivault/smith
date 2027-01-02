import type { AgentListEntry } from "@/lib/smith/api"

function compareSidebarAgents(left: AgentListEntry, right: AgentListEntry) {
  const byGroup = agentGroup(left) - agentGroup(right)
  if (byGroup) return byGroup
  if (isUnreadDone(left)) {
    const byFinish = doneTime(right) - doneTime(left)
    if (byFinish) return byFinish
  }
  return (
    agentPromptTime(right) - agentPromptTime(left) ||
    timestampValue(right.modified) - timestampValue(left.modified)
  )
}

export function sortSidebarAgents(agents: Array<AgentListEntry>) {
  return agents.toSorted(compareSidebarAgents)
}

function agentGroup(entry: AgentListEntry) {
  if (isUnreadDone(entry)) return 0
  if (entry.streaming) return 1
  return 2
}

function isUnreadDone(entry: AgentListEntry) {
  return Boolean(entry.unread) && !entry.streaming
}

function doneTime(entry: AgentListEntry) {
  return timestampValue(entry.lastMessageAt || entry.modified)
}

export function agentPromptTime(entry: AgentListEntry) {
  return timestampValue(
    entry.lastUserMessageAt || entry.modified || entry.lastMessageAt
  )
}

function timestampValue(value: string | undefined) {
  if (!value) return 0
  const timestamp = new Date(value).getTime()
  return Number.isFinite(timestamp) ? timestamp : 0
}
