import { ClockIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { TitleTooltip } from "@/components/ui/tooltip"
import {
  agentWaitingLabel,
  agentWaitingTab,
  agentWaitingText,
  waitingHasButton,
} from "@/features/smith/agent-waiting"
import {
  useAgentExtensions,
  type AgentExtensionState,
} from "@/features/smith/agent/agent-extensions"
import { emitSmithEvent } from "@/features/smith/agent/events"
import { FLOATING_BUTTON_CLASS } from "@/features/smith/agent/shared"
import { activeSubagents } from "@/features/smith/plugins/subagents"
import { useAgentWaiting } from "@/features/smith/sidebar-store-context"
import { cn } from "@/lib/utils"

const hasActiveSubagents = (state: AgentExtensionState) =>
  Boolean(activeSubagents(state))

/** What the button says that the agent waits on, or "" without a button. */
export function useShownWaiting(viewerContextId: string, agentId?: string) {
  const waiting = useAgentWaiting(agentId)
  const active = useAgentExtensions(
    viewerContextId,
    agentId,
    true,
    hasActiveSubagents
  ).data
  return waitingHasButton(waiting, active === true) ? waiting : ""
}

/**
 * Floats above the composer while the agent waits on a job, a timer, a watch
 * or subagents. A click opens the tab that shows it.
 */
export function WaitingButton({ waiting }: { waiting: string }) {
  const label = agentWaitingLabel(waiting)
  return (
    <TitleTooltip title={label}>
      <Button
        type="button"
        variant="outline"
        aria-label={label}
        data-agent-waiting=""
        className={cn(
          FLOATING_BUTTON_CLASS,
          "max-w-96 min-w-0 shrink shadow-md dark:shadow-black/40"
        )}
        onClick={() =>
          emitSmithEvent("smith:open-sidebar-tab", {
            tab: agentWaitingTab(waiting),
          })
        }
      >
        <ClockIcon className="text-muted-foreground" />
        <span className="truncate">{agentWaitingText(waiting)}</span>
      </Button>
    </TitleTooltip>
  )
}
