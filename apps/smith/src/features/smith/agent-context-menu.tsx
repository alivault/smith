import * as React from "react"

import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from "@/components/ui/context-menu"
import { formatDisplayPath } from "@/features/smith/app-shell-common"
import { copyAgentId, copyBranchName } from "@/features/smith/copy-agent-id"
import { agentListEntryKey } from "@/lib/smith"
import type { AgentListEntry } from "@/lib/smith/api"

/** What the menu can do; without an action, its item does not show. */
export type AgentMenuActions = {
  onRenameAgent?: (entry: AgentListEntry) => void
  onDeleteAgent?: (
    entry: AgentListEntry,
    options?: { removeWorktree?: boolean }
  ) => void
  onSetAgentUnread?: (entry: AgentListEntry, unread: boolean) => void
  onMoveAgent?: (entry: AgentListEntry, project: string) => void
  onMoveAgentAnyProject?: (entry: AgentListEntry) => void
  onTogglePinnedAgent?: (entry: AgentListEntry) => void
  /** Only while the agent works. */
  onStopAgent?: (entry: AgentListEntry) => void
}

/**
 * The context menu of an agent, on its row or on its icon in the strip
 * (`children`, one element), and on the row of a subagent (`subagents.tsx`).
 */
export function AgentContextMenu({
  entry,
  label,
  pinnedAgentKeys,
  moveTargetProjects = [],
  actions: {
    onRenameAgent,
    onDeleteAgent,
    onSetAgentUnread,
    onMoveAgent,
    onMoveAgentAnyProject,
    onTogglePinnedAgent,
    onStopAgent,
  },
  children,
}: {
  entry: AgentListEntry
  /** The name of the agent, where the menu opens from an icon only. */
  label?: string
  pinnedAgentKeys: Array<string>
  moveTargetProjects?: Array<string>
  actions: AgentMenuActions
  children: React.ReactElement
}) {
  const isPinned = pinnedAgentKeys.includes(agentListEntryKey(entry))
  const isOptimisticAgent = Boolean(
    entry.optimistic || (entry.id?.startsWith("optimistic:") && !entry.path)
  )
  const availableMoveTargetProjects = moveTargetProjects.filter(
    (project) => project && project !== entry.cwd
  )
  const canMoveAnyProject = Boolean(entry.path && onMoveAgentAnyProject)
  const hasMoveTargets =
    Boolean(entry.path && onMoveAgent) && availableMoveTargetProjects.length > 0
  const hasMoveActions = hasMoveTargets || canMoveAnyProject
  const hasAgentActions = Boolean(
    (!isOptimisticAgent && onTogglePinnedAgent) ||
    (entry.path && (onRenameAgent || onDeleteAgent || onSetAgentUnread)) ||
    (entry.id && !isOptimisticAgent) ||
    hasMoveActions
  )

  if (!hasAgentActions) return children
  return (
    <ContextMenu>
      <ContextMenuTrigger render={children} />
      <ContextMenuContent className="w-max min-w-44">
        <ContextMenuGroup>
          {label ? (
            <ContextMenuLabel className="truncate">{label}</ContextMenuLabel>
          ) : null}
          {onStopAgent && entry.streaming ? (
            <ContextMenuItem onClick={() => onStopAgent(entry)}>
              Stop
            </ContextMenuItem>
          ) : null}
          {onTogglePinnedAgent && !isOptimisticAgent ? (
            <ContextMenuItem onClick={() => onTogglePinnedAgent(entry)}>
              {isPinned ? "Unpin" : "Pin to sidebar"}
            </ContextMenuItem>
          ) : null}
          {onSetAgentUnread && entry.path ? (
            <ContextMenuItem
              onClick={() => onSetAgentUnread(entry, !entry.unread)}
            >
              {entry.unread ? "Mark as read" : "Mark as unread"}
            </ContextMenuItem>
          ) : null}
          {hasMoveActions ? (
            <ContextMenuSub>
              <ContextMenuSubTrigger>Move to…</ContextMenuSubTrigger>
              <ContextMenuSubContent className="w-72">
                {availableMoveTargetProjects.map((project) => (
                  <ContextMenuItem
                    key={project}
                    onClick={() => onMoveAgent?.(entry, project)}
                  >
                    <span className="truncate">
                      {formatDisplayPath(project)}
                    </span>
                  </ContextMenuItem>
                ))}
                {canMoveAnyProject ? (
                  <ContextMenuItem
                    onClick={() => onMoveAgentAnyProject?.(entry)}
                  >
                    Other project…
                  </ContextMenuItem>
                ) : null}
              </ContextMenuSubContent>
            </ContextMenuSub>
          ) : null}
          {onRenameAgent && entry.path ? (
            <ContextMenuItem onClick={() => onRenameAgent(entry)}>
              Rename
            </ContextMenuItem>
          ) : null}
          {entry.id && !isOptimisticAgent ? (
            <ContextMenuItem
              onClick={() => {
                if (entry.id) void copyAgentId(entry.id)
              }}
            >
              Copy agent ID
            </ContextMenuItem>
          ) : null}
          {entry.worktreeBranch ? (
            <ContextMenuItem
              onClick={() => void copyBranchName(entry.worktreeBranch!)}
            >
              Copy branch name
            </ContextMenuItem>
          ) : null}
          {onDeleteAgent && entry.path ? (
            <ContextMenuItem
              variant="destructive"
              onClick={() => onDeleteAgent(entry)}
            >
              Archive
            </ContextMenuItem>
          ) : null}
          {onDeleteAgent && entry.path && entry.worktreeBranch ? (
            <ContextMenuItem
              variant="destructive"
              onClick={() => onDeleteAgent(entry, { removeWorktree: true })}
            >
              Archive and remove worktree…
            </ContextMenuItem>
          ) : null}
        </ContextMenuGroup>
      </ContextMenuContent>
    </ContextMenu>
  )
}
