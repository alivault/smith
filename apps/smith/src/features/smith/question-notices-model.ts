import type { AgentListEntry } from "@/lib/smith/api"
import { agentStatusGroup } from "@/features/smith/agent-status"
import {
  inboxItemId,
  shownAgentKey,
  type InboxSource,
} from "@/features/smith/inbox-model"

export type AskingAgent = {
  id: string
  machineId: string
  agentId: string
  title: string
  text: string
  shown: boolean
}

export type AskingAgents = {
  machineIds: ReadonlySet<string>
  ids: ReadonlySet<string>
}

export const NO_ASKING_AGENTS: AskingAgents = {
  machineIds: new Set(),
  ids: new Set(),
}

function isAsking(entry: AgentListEntry) {
  return agentStatusGroup(entry) === "waiting"
}

export function nextAskingAgents(
  previous: AskingAgents,
  sources: ReadonlyArray<InboxSource>
): { next: AskingAgents; started: Array<AskingAgent>; seen: Array<string> } {
  const machineIds = new Set(previous.machineIds)
  const ids = new Set(previous.ids)
  const started: Array<AskingAgent> = []
  const seen: Array<string> = []
  for (const source of sources) {
    const { machineId, entriesByKey } = source
    if (entriesByKey.size === 0) continue
    const known = machineIds.has(machineId)
    machineIds.add(machineId)
    const shownKey = shownAgentKey(source)
    for (const [agentKey, entry] of entriesByKey) {
      if (entry.parent) continue
      const id = inboxItemId(machineId, agentKey)
      const shown = agentKey === shownKey
      if (!isAsking(entry)) {
        if (ids.delete(id)) seen.push(id)
        continue
      }
      if (shown) seen.push(id)
      if (ids.has(id)) continue
      ids.add(id)
      if (!known || !entry.id) continue
      started.push({
        id,
        machineId,
        agentId: entry.id,
        title: entry.title,
        text: entry.question?.trim() ?? "",
        shown,
      })
    }
  }
  return { next: { machineIds, ids }, started, seen }
}
