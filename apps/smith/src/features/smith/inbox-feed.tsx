import * as React from "react"

import { updateInbox } from "@/features/smith/inbox-state"
import { answerWhenInFront } from "@/features/smith/desktop-notice"
import { announceQuestions } from "@/features/smith/question-notices"
import type { MachineInfo } from "@/features/smith/machine-store"
import { useOrderedAgentSources } from "@/features/smith/sidebar"

/**
 * Keeps the inbox current, also while its page does not show: its button has
 * the count. It draws nothing, so a change of an agent draws only the parts
 * of the inbox that show it. The agents come from the agent sources of the
 * sidebar; `inbox-model.ts` says which of them are in the list. The agents of
 * a machine that is not online are out: the state can be old, and the user
 * cannot act there.
 */
export function InboxFeed({ machines }: { machines: Array<MachineInfo> }) {
  const sources = useOrderedAgentSources(machines)
  React.useEffect(answerWhenInFront, [])
  React.useEffect(() => {
    const offline = new Set(
      machines.flatMap((machine) =>
        machine.state === "online" ? [] : [machine.id]
      )
    )
    const online = sources.filter((source) => !offline.has(source.machineId))
    let scheduled = false
    let stopped = false
    // One update after all changes of a commit: when the page opens another
    // agent, the shown agent and the read states change one after the other.
    const update = () => {
      if (scheduled) return
      scheduled = true
      queueMicrotask(() => {
        scheduled = false
        if (stopped) return
        const inboxSources = online.map((source) => ({
          machineId: source.machineId,
          entriesByKey: source.store.state.allEntriesByKey,
          activeAgent: source.activeAgentStore.state,
        }))
        updateInbox(inboxSources)
        announceQuestions(inboxSources)
      })
    }
    const subscriptions = online.flatMap((source) => [
      source.store.subscribe(update),
      source.activeAgentStore.subscribe(update),
    ])
    update()
    return () => {
      stopped = true
      for (const subscription of subscriptions) subscription.unsubscribe()
    }
  }, [machines, sources])
  return null
}
