import * as React from "react"

import { updateInbox } from "@/features/smith/inbox-state"
import { answerWhenInFront } from "@/features/smith/desktop-notice"
import { announceQuestions } from "@/features/smith/question-notices"
import type { MachineInfo } from "@/features/smith/machine-store"
import { useOrderedAgentSources } from "@/features/smith/sidebar"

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
    const update = () => {
      if (scheduled) return
      scheduled = true
      queueMicrotask(() => {
        scheduled = false
        if (stopped) return
        const inboxSources = online.map((source) => ({
          machineId: source.machineId,
          entriesByKey: source.store.state.entriesByKey,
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
