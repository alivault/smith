import { useSmithEvent } from "@/features/smith/agent/events"
import { openMachine } from "@/lib/smith/machine"
import { uiShowPlan } from "@/features/smith/ui-show"

/**
 * Follows `ui_show` (see `ui-show.ts`): goes to the agent, or starts a new
 * agent in the project. One for the page, in the route.
 */
export function UiShowFollower({
  shownMachineId,
  shownAgentId,
  onNavigate,
}: {
  shownMachineId: string
  shownAgentId: string | undefined
  onNavigate: (machineId: string, agentId: string) => void
}) {
  useSmithEvent("smith:ui-show", (detail) => {
    const plan = uiShowPlan(
      { type: "ui_show", ...detail },
      { machineId: shownMachineId, agentId: shownAgentId }
    )
    if (plan.navigate)
      onNavigate(plan.navigate.machineId, plan.navigate.agentId)
    if (plan.newAgent)
      openMachine(plan.newAgent.machineId, {
        action: { type: "new-agent", project: plan.newAgent.project },
      })
  })
  return null
}
