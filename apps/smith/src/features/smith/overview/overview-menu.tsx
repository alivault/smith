import * as React from "react"

import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuTrigger,
} from "@/components/ui/context-menu"
import { stopAgent, stopJob } from "@/features/smith/agent/stop-work"
import { AgentMenuItems } from "@/features/smith/agent-context-menu"
import { viewerContextIdForSummaries } from "@/features/smith/machine-store"
import { openOverviewNode } from "@/features/smith/overview/open-overview-node"
import {
  nodesWithStatus,
  type OverviewNode,
} from "@/features/smith/overview/overview-forest"
import {
  machineSummaryEntry,
  useOrderedAgentSources,
  useSidebarAgentSource,
} from "@/features/smith/sidebar"
import { openMachine } from "@/lib/smith/machine"

function workOwner({ machineId, agentId }: OverviewNode) {
  return { machineId, agentId, viewerContextId: viewerContextIdForSummaries() }
}

function AgentItems({
  node,
  onZoom,
}: {
  node: OverviewNode
  onZoom: () => void
}) {
  const source = useSidebarAgentSource(node.machineId)
  return (
    <>
      {node.children.length > 0 ? (
        <ContextMenuGroup>
          <ContextMenuItem onClick={onZoom}>Zoom to this group</ContextMenuItem>
        </ContextMenuGroup>
      ) : null}
      <AgentMenuItems
        entry={machineSummaryEntry(node.agent)}
        pinnedAgentKeys={source?.pinnedAgentKeys ?? []}
        moveTargetProjects={source?.moveTargetProjects}
        actions={{
          ...source?.agentActions,
          onStopAgent: () => stopAgent(workOwner(node)),
        }}
      />
    </>
  )
}

function JobItems({ node, jobId }: { node: OverviewNode; jobId: string }) {
  return (
    <ContextMenuGroup>
      <ContextMenuItem onClick={() => openOverviewNode(node)}>
        Open terminal
      </ContextMenuItem>
      <ContextMenuItem
        onClick={() => openMachine(node.machineId, { agentId: node.agentId })}
      >
        Open its agent
      </ContextMenuItem>
      <ContextMenuItem onClick={() => stopJob(workOwner(node), jobId)}>
        Stop job
      </ContextMenuItem>
    </ContextMenuGroup>
  )
}

function CanvasItems({
  forest,
  shownMachineId,
  onFit,
}: {
  forest: ReadonlyArray<OverviewNode>
  shownMachineId: string
  onFit: () => void
}) {
  const sources = useOrderedAgentSources([])
  const unread = nodesWithStatus(forest, "unread")
  const markAllRead = () => {
    for (const { machineId, projectActions } of sources) {
      const entries = unread
        .filter((node) => node.machineId === machineId)
        .map((node) => machineSummaryEntry(node.agent))
      if (entries.length > 0) void projectActions.onMarkAgentsRead?.(entries)
    }
  }
  return (
    <ContextMenuGroup>
      <ContextMenuItem
        onClick={() =>
          openMachine(shownMachineId, { action: { type: "new-agent" } })
        }
      >
        New agent
      </ContextMenuItem>
      {unread.length > 0 ? (
        <ContextMenuItem onClick={markAllRead}>
          Mark all as read
        </ContextMenuItem>
      ) : null}
      {forest.length > 0 ? (
        <ContextMenuItem onClick={onFit}>Fit everything</ContextMenuItem>
      ) : null}
    </ContextMenuGroup>
  )
}

export function OverviewMenu({
  target,
  forest,
  shownMachineId,
  onOpenChange,
  onZoom,
  onFit,
  children,
}: {
  target: OverviewNode | undefined
  forest: ReadonlyArray<OverviewNode>
  shownMachineId: string
  onOpenChange: (open: boolean, key: string | undefined) => void
  onZoom: (key: string) => void
  onFit: () => void
  children: React.ReactElement
}) {
  return (
    <ContextMenu
      onOpenChange={(open, { event }) => {
        const card =
          event.target instanceof Element
            ? event.target.closest<HTMLElement>("[data-overview-node]")
            : null
        onOpenChange(open, card?.dataset.overviewNode)
      }}
    >
      <ContextMenuTrigger render={children} />
      <ContextMenuContent className="w-max min-w-44">
        {!target ? (
          <CanvasItems
            forest={forest}
            shownMachineId={shownMachineId}
            onFit={onFit}
          />
        ) : target.kind === "agent" ? (
          <AgentItems node={target} onZoom={() => onZoom(target.key)} />
        ) : target.jobId ? (
          <JobItems node={target} jobId={target.jobId} />
        ) : (
          <ContextMenuGroup>
            <ContextMenuItem onClick={() => openOverviewNode(target)}>
              Open agent
            </ContextMenuItem>
          </ContextMenuGroup>
        )}
      </ContextMenuContent>
    </ContextMenu>
  )
}
