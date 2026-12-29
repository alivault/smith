import type { AgentListEntry } from "@/lib/smith/api"
import { agentStatusGroup } from "@/features/smith/agent-status-filter"
import {
  inboxItemId,
  shownAgentKey,
  type InboxSource,
} from "@/features/smith/inbox-model"

/**
 * The pure part of the notices for questions (see `question-notices.tsx`):
 * which agents of all machines started to wait for the user.
 */

export type AskingAgent = {
  /** As in the inbox (`inboxItemId`). */
  id: string
  machineId: string
  agentId: string
  title: string
  /** The question. An older server does not send it. */
  text: string
  /** The agent is on the screen, not behind a page of the window. */
  shown: boolean
}

export type AskingAgents = {
  /** The machines whose agents are known, so a change is news. */
  machineIds: ReadonlySet<string>
  /** The agents that wait for the user, as last seen. */
  ids: ReadonlySet<string>
}

export const NO_ASKING_AGENTS: AskingAgents = {
  machineIds: new Set(),
  ids: new Set(),
}

function isAsking(entry: AgentListEntry) {
  return agentStatusGroup(entry) === "waiting"
}

/**
 * `started`: the agents that ask since the last time. The questions that are
 * there when the page first sees a machine are not news: they are in the
 * inbox. `seen`: the agents whose notice is out of date, because the user
 * answered or looks at the agent.
 */
export function nextAskingAgents(
  previous: AskingAgents,
  sources: ReadonlyArray<InboxSource>
): { next: AskingAgents; started: Array<AskingAgent>; seen: Array<string> } {
  const machineIds = new Set(previous.machineIds)
  const ids = new Set(previous.ids)
  const started: Array<AskingAgent> = []
  const seen: Array<string> = []
  const covered = sources.some((source) => source.activeAgent.covered)
  for (const source of sources) {
    const { machineId, entriesByKey } = source
    // The list has not loaded yet.
    if (entriesByKey.size === 0) continue
    const known = machineIds.has(machineId)
    machineIds.add(machineId)
    const shownKey = covered ? "" : shownAgentKey(source)
    for (const [agentKey, entry] of entriesByKey) {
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
