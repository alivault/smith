import { CornerLeftUpIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { TitleTooltip } from "@/components/ui/tooltip"
import { emitSmithEvent } from "@/features/smith/agent/events"
import { useAgentExtensions } from "@/features/smith/agent/agent-extensions"

type AgentInfo = {
  parent?: { id: string; title: string }
  worktree?: { path: string; branch: string }
  /** The Linear issue that the agent works on. */
  linearIssue?: { id: string; identifier: string; title: string; url: string }
}

export function useAgentInfo(viewerContextId: string, agentId?: string) {
  const query = useAgentExtensions(viewerContextId, agentId)
  return query.data?.agent as AgentInfo | undefined
}

/** Goes up to the parent agent, left of both lines of the agent header. */
export function ParentAgentButton({
  parent,
}: {
  parent: NonNullable<AgentInfo["parent"]>
}) {
  const label = `Open the parent agent, ${parent.title}`
  return (
    <TitleTooltip title={label}>
      <Button
        size="icon"
        variant="ghost"
        aria-label={label}
        data-parent-agent=""
        className="shrink-0"
        onClick={() =>
          emitSmithEvent("smith:open-agent", { agentId: parent.id })
        }
      >
        <CornerLeftUpIcon />
      </Button>
    </TitleTooltip>
  )
}
