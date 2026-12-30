import { CornerLeftUpIcon } from "lucide-react"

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

/** Goes up to the parent agent, left of the title in the agent header. */
export function ParentAgentButton({
  parent,
}: {
  parent: NonNullable<AgentInfo["parent"]>
}) {
  const label = `Open the parent agent, ${parent.title}`
  return (
    <TitleTooltip title={label}>
      <button
        type="button"
        aria-label={label}
        data-parent-agent=""
        className="-my-1 -ml-0.5 inline-flex shrink-0 items-center rounded-md p-0.5 text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
        onClick={() =>
          emitSmithEvent("smith:open-agent", { agentId: parent.id })
        }
      >
        <CornerLeftUpIcon className="size-3.5" />
      </button>
    </TitleTooltip>
  )
}
