import * as React from "react"
import {
  ConversationSearch,
  FIND_SHORTCUT,
  type SearchHit,
} from "./conversation-search"
import { ProfileMenuSub } from "@/features/smith/agent/profiles"
import { LOCAL_MACHINE_ID } from "@/lib/smith/machine"
import {
  ParentAgentButton,
  useAgentInfo,
} from "@/features/smith/agent/agent-lineage"
import {
  ArchiveIcon,
  ClockIcon,
  EllipsisIcon,
  PencilIcon,
  SquarePenIcon,
} from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { SidebarTrigger, useSidebar } from "@/components/ui/sidebar"
import type { AppShellSidebarStore } from "@/features/smith/app-shell-sidebar-store"
import { TitleTooltip } from "@/components/ui/tooltip"
import { useAgentExtensions } from "@/features/smith/agent/agent-extensions"
import { emitSmithEvent } from "@/features/smith/agent/events"
import {
  agentWaitingLabel,
  agentWaitingTab,
  headerShowsWaiting,
} from "@/features/smith/agent-waiting"
import { useAgentWaiting } from "@/features/smith/sidebar-store-context"
import {
  activeSubagents,
  SubagentsButton,
} from "@/features/smith/plugins/subagents"
import {
  formatDisplayPath,
  formatFolderName,
  getCurrentAgentTitleFromState,
  shallowRecordEqual,
} from "@/features/smith/app-shell-common"
import type { AppShellDisplaySettingsState } from "@/features/smith/app-shell-types"
import {
  appShortcut,
  formatShortcutLabel,
} from "@/features/smith/keyboard-shortcuts"
import {
  ConversationDragHandle,
  PaneRowStart,
  PaneViewButton,
  useConversationRow,
} from "@/features/smith/pane-row"
import { HeaderGitStatusText } from "@/features/smith/right-sidebar-git-header-actions"
import type { RightSidebarPluginTabId } from "@/features/smith/right-sidebar-types"
import { HeaderPrChip } from "@/features/smith/header-pr-chip"
import { HeaderLinearChip } from "@/features/smith/linear-issue-link"
import {
  useSelector,
  type SmithStore,
} from "@/features/smith/tanstack-store-utils"
import type { AgentState } from "@/lib/smith"
import { cn } from "@/lib/utils"
import { useActiveMachine, useMachines } from "@/features/smith/machine-store"
import { copyAgentId } from "@/features/smith/copy-agent-id"
import {
  machineHasBusyAgents,
  machineHasUnreadAgents,
  useHasMachineGroups,
} from "@/features/smith/machines"

export type AppShellAgentHeaderActions = {
  createAgent: (cwdOverride?: string) => void | Promise<unknown>
  onDeleteCurrentAgent: (options?: { removeWorktree?: boolean }) => void
  onForkAgent: () => void | Promise<unknown>
  onSearchHit: (
    hit: SearchHit,
    query: string,
    signal: AbortSignal
  ) => Promise<void>
  onOpenRightSidebarTab: (tab: RightSidebarPluginTabId) => void
  onRenameAgent: () => void
  onRestoreCurrentAgent: () => void
  onRunCompact: () => void | Promise<unknown>
  onToggleHideThinking: () => void | Promise<unknown>
  onToggleHideToolBlocks: () => void
  onTreeAgent: () => void | Promise<unknown>
}

/** Also in the top row of the desktop panes, while no sidebar has it. */
export function NewAgentButton({
  actionsRef,
  defaultNewAgentProject,
}: {
  actionsRef: React.RefObject<AppShellAgentHeaderActions>
  defaultNewAgentProject: string
}) {
  return (
    <TitleTooltip
      title={
        defaultNewAgentProject
          ? `Create a new agent in ${formatDisplayPath(defaultNewAgentProject)}`
          : "Create a new agent"
      }
      kbd={formatShortcutLabel(appShortcut("N"))}
    >
      <Button
        size="icon"
        variant="ghost"
        className="shrink-0"
        aria-label="Create a new agent"
        onClick={() => {
          void actionsRef.current.createAgent()
        }}
      >
        <SquarePenIcon />
      </Button>
    </TitleTooltip>
  )
}

type AppShellAgentHeaderProps = {
  actionsRef: React.RefObject<AppShellAgentHeaderActions>
  displayAgentCwd?: string
  loadingDisplayAgentTitle: string
  displaySettingsStore: SmithStore<AppShellDisplaySettingsState>
  isAgentViewLoading: boolean
  newAgentButton: React.ReactNode
  agentStore: SmithStore<AgentState>
  sidebarStore: AppShellSidebarStore
  viewerContextId: string
}

export const AppShellAgentHeader = React.memo(function AppShellAgentHeader({
  actionsRef,
  displayAgentCwd,
  loadingDisplayAgentTitle,
  displaySettingsStore,
  isAgentViewLoading,
  newAgentButton,
  agentStore,
  sidebarStore,
  viewerContextId,
}: AppShellAgentHeaderProps) {
  const { isMobile } = useSidebar()
  const hasMachineGroups = useHasMachineGroups()
  const activeMachine = useActiveMachine()
  const agentHeaderState = useSelector(
    agentStore,
    (agentState) => ({
      firstMessage: agentState.firstMessage,
      hideThinkingBlock: agentState.hideThinkingBlock,
      agentHasFile: Boolean(agentState.agentFile),
      agentName: agentState.agentName,
      agentId: agentState.draft ? undefined : agentState.agentId,
      archived: Boolean(agentState.archived),
      cwd: agentState.cwd,
    }),
    { compare: shallowRecordEqual }
  )
  const sidebarAgentStatus = useSidebarAgentStatus(
    sidebarStore,
    agentHeaderState.agentId
  )
  const hideToolBlocks = useSelector(
    displaySettingsStore,
    (settings) => settings.hideToolBlocks
  )
  const displayAgentTitle = isAgentViewLoading
    ? loadingDisplayAgentTitle
    : getCurrentAgentTitleFromState(agentHeaderState)
  const agentInfo = useAgentInfo(viewerContextId, agentHeaderState.agentId)
  const waiting = useAgentWaiting(agentHeaderState.agentId)
  const extensions = useAgentExtensions(
    viewerContextId,
    agentHeaderState.agentId
  ).data
  const showsWaiting = headerShowsWaiting(
    waiting,
    Boolean(extensions && activeSubagents(extensions))
  )
  // A worktree folder has the branch name, so the branch text covers it.
  const showFolderName = Boolean(displayAgentCwd && !agentInfo?.worktree)
  // As in the sidebar: only another machine than the hub has its name here.
  const elsewhere = activeMachine && activeMachine.id !== LOCAL_MACHINE_ID
  // "machine:folder", like ssh and scp.
  const locationLabel = [
    elsewhere ? activeMachine.label : "",
    showFolderName && displayAgentCwd ? formatFolderName(displayAgentCwd) : "",
  ]
    .filter(Boolean)
    .join(":")
  const hostname = activeMachine?.summary?.hostname
  const locationTitle = displayAgentCwd
    ? [
        formatDisplayPath(displayAgentCwd),
        hasMachineGroups
          ? `on ${activeMachine?.label ?? "this machine"}${
              hostname && hostname !== activeMachine?.label
                ? ` (${hostname})`
                : ""
            }`
          : "",
      ]
        .filter(Boolean)
        .join(" ")
    : ""
  const searchableAgentId = isAgentViewLoading
    ? undefined
    : agentHeaderState.agentId
  /** The agent whose conversation search is open. */
  const [searchedAgentId, setSearchedAgentId] = React.useState<string>()
  const agentMenu = (
    <DropdownMenu>
      <TitleTooltip title="Agent menu">
        <DropdownMenuTrigger
          render={
            <Button size="icon" variant="ghost" aria-label="Agent menu" />
          }
        >
          <EllipsisIcon />
        </DropdownMenuTrigger>
      </TitleTooltip>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuItem
          disabled={!searchableAgentId}
          aria-keyshortcuts={FIND_SHORTCUT}
          onClick={() => setSearchedAgentId(searchableAgentId)}
        >
          <span>Search conversation</span>
          <DropdownMenuShortcut>
            {formatShortcutLabel(FIND_SHORTCUT)}
          </DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <ProfileMenuSub
          cwd={displayAgentCwd || agentHeaderState.cwd}
          agentId={agentHeaderState.agentId}
          viewerContextId={viewerContextId}
        />
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onClick={() => {
            void actionsRef.current.onRunCompact()
          }}
        >
          <span>Compact conversation</span>
        </DropdownMenuItem>
        <DropdownMenuItem
          onClick={() => {
            void actionsRef.current.onTreeAgent()
          }}
        >
          <span>Tree</span>
          <DropdownMenuShortcut>Esc Esc</DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuItem
          onClick={() => {
            void actionsRef.current.onForkAgent()
          }}
        >
          <span>Fork</span>
          <DropdownMenuShortcut>
            {formatShortcutLabel(appShortcut("F"))}
          </DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onClick={() => {
            void actionsRef.current.onToggleHideThinking()
          }}
        >
          <span>
            {agentHeaderState.hideThinkingBlock
              ? "Show thinking"
              : "Hide thinking"}
          </span>
          <DropdownMenuShortcut>
            {formatShortcutLabel(appShortcut("T"))}
          </DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuItem
          onClick={() => {
            actionsRef.current.onToggleHideToolBlocks()
          }}
        >
          <span>{hideToolBlocks ? "Show tools" : "Hide tools"}</span>
          <DropdownMenuShortcut>
            {formatShortcutLabel(appShortcut("O"))}
          </DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          disabled={!agentHeaderState.agentHasFile}
          onClick={() => {
            actionsRef.current.onRenameAgent()
          }}
        >
          <span>Rename agent</span>
          <DropdownMenuShortcut>
            {formatShortcutLabel(appShortcut("E"))}
          </DropdownMenuShortcut>
        </DropdownMenuItem>
        {agentHeaderState.agentId ? (
          <DropdownMenuItem
            onClick={() => {
              if (agentHeaderState.agentId)
                void copyAgentId(agentHeaderState.agentId)
            }}
          >
            <span>Copy agent ID</span>
          </DropdownMenuItem>
        ) : null}
        {agentHeaderState.archived ? (
          <DropdownMenuItem
            disabled={!agentHeaderState.agentHasFile}
            onClick={() => {
              actionsRef.current.onRestoreCurrentAgent()
            }}
          >
            <span>Restore agent</span>
          </DropdownMenuItem>
        ) : (
          <DropdownMenuItem
            variant="destructive"
            disabled={!agentHeaderState.agentHasFile}
            onClick={() => {
              actionsRef.current.onDeleteCurrentAgent()
            }}
          >
            <span>Archive agent</span>
            <DropdownMenuShortcut>
              {formatShortcutLabel(appShortcut("X"))}
            </DropdownMenuShortcut>
          </DropdownMenuItem>
        )}
        {agentInfo?.worktree && !agentHeaderState.archived ? (
          <DropdownMenuItem
            variant="destructive"
            disabled={!agentHeaderState.agentHasFile}
            onClick={() => {
              actionsRef.current.onDeleteCurrentAgent({
                removeWorktree: true,
              })
            }}
          >
            <span>Archive and remove worktree…</span>
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  )
  // Only on the desktop: this row is the top row of the pane.
  const row = useConversationRow()
  const TitleBox = row ? ConversationDragHandle : "div"
  // z-25: above the conversation (up to z-20), below the left sidebar (z-30),
  // so the sidebar rail's hover line is not cut where it meets the header.
  return (
    <div
      className={cn(
        "sticky top-0 z-25 flex w-full shrink-0 items-center border-b border-border/70 bg-background p-(--sidebar-gutter)",
        isMobile
          ? "h-[var(--header-height)] pt-[calc(var(--sidebar-gutter)+env(safe-area-inset-top))]"
          : "h-12"
      )}
    >
      <div className="@container flex w-full min-w-0 items-center gap-1">
        {isMobile ? (
          <>
            <SidebarTrigger
              className="shrink-0"
              busy={sidebarAgentStatus.busy}
              dot={sidebarAgentStatus.unread}
            />
            {newAgentButton}
          </>
        ) : row ? (
          <PaneRowStart row={row}>{newAgentButton}</PaneRowStart>
        ) : null}
        <TitleBox
          className={cn(
            "ml-1 flex min-w-0 flex-1 flex-col items-start justify-center gap-0 text-left",
            row && "select-none"
          )}
        >
          <div className="flex max-w-full min-w-0 items-center gap-1">
            {agentInfo?.parent && !isAgentViewLoading ? (
              <ParentAgentButton parent={agentInfo.parent} />
            ) : null}
            <TitleTooltip title={displayAgentTitle} onlyWhenTruncated>
              <h2 className="min-w-0 truncate text-[13px] leading-tight font-semibold">
                {displayAgentTitle}
              </h2>
            </TitleTooltip>
            {agentHeaderState.archived && !isAgentViewLoading ? (
              <TitleTooltip title="This agent is archived. Restore it to show it in the sidebar and send messages.">
                <span className="inline-flex shrink-0 items-center gap-0.5 rounded-sm bg-muted px-1 py-px text-[11px] leading-tight font-medium text-muted-foreground">
                  <ArchiveIcon className="size-3" />
                  Archived
                </span>
              </TitleTooltip>
            ) : null}
            {isMobile && agentHeaderState.agentHasFile ? (
              <TitleTooltip
                title={`Rename agent (${formatShortcutLabel(appShortcut("E"))})`}
              >
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label="Rename agent"
                  className="size-4 shrink-0 rounded-sm text-muted-foreground [&_svg:not([class*='size-'])]:size-2.5"
                  onClick={() => {
                    actionsRef.current.onRenameAgent()
                  }}
                >
                  <PencilIcon />
                </Button>
              </TitleTooltip>
            ) : null}
          </div>
          <div className="flex max-w-full min-w-0 items-center gap-x-1">
            {locationLabel ? (
              <TitleTooltip title={locationTitle}>
                <span className="inline-flex min-w-0 items-center text-xs text-muted-foreground">
                  <span className="truncate">{locationLabel}</span>
                </span>
              </TitleTooltip>
            ) : null}
            <HeaderGitStatusText
              viewerContextId={viewerContextId}
              className={cn(locationLabel && "before:content-['·']")}
              cwd={displayAgentCwd}
              worktreePath={agentInfo?.worktree?.path}
              onOpenTab={(tab) => {
                actionsRef.current.onOpenRightSidebarTab(tab)
              }}
            />
            <HeaderPrChip
              viewerContextId={viewerContextId}
              cwd={displayAgentCwd}
              worktreeBranch={agentInfo?.worktree?.branch}
              agentId={agentHeaderState.agentId}
              className="before:content-['·']"
            />
            <HeaderLinearChip
              viewerContextId={viewerContextId}
              agentId={agentHeaderState.agentId}
              className="before:content-['·']"
            />
          </div>
        </TitleBox>
        <div className="ml-auto flex shrink-0 flex-wrap items-center gap-1">
          {showsWaiting && !isAgentViewLoading ? (
            <TitleTooltip title={agentWaitingLabel(waiting)}>
              <Button
                type="button"
                variant="ghost"
                aria-label={agentWaitingLabel(waiting)}
                data-agent-waiting=""
                className="gap-1.5 px-2 font-normal text-muted-foreground"
                onClick={() =>
                  emitSmithEvent("smith:open-sidebar-tab", {
                    tab: agentWaitingTab(waiting),
                  })
                }
              >
                <ClockIcon />
                {/* In a narrow pane, the title needs the space. */}
                <span className="@max-lg:hidden">Waiting</span>
              </Button>
            </TitleTooltip>
          ) : null}
          {!isMobile && agentHeaderState.agentId && !isAgentViewLoading ? (
            <SubagentsButton
              key={`subagents:${agentHeaderState.agentId}`}
              variant="header"
              agentId={agentHeaderState.agentId}
              viewerContextId={viewerContextId}
            />
          ) : null}
          {searchableAgentId ? (
            <ConversationSearch
              key={searchableAgentId}
              agentId={searchableAgentId}
              contextId={viewerContextId}
              open={searchedAgentId === searchableAgentId}
              onOpenChange={(open) =>
                setSearchedAgentId(open ? searchableAgentId : undefined)
              }
              onJump={(hit, query, signal) =>
                actionsRef.current.onSearchHit(hit, query, signal)
              }
            />
          ) : null}
          {agentMenu}
          {row ? <PaneViewButton row={row} /> : null}
        </div>
      </div>
    </div>
  )
})

/**
 * On mobile, the sidebar is hidden, so its toggle shows the agent status in
 * its corner: a small spinner when another agent works, a dot when an agent
 * is done and not read, and the spinner around the dot for both. The open
 * agent does not count for the spinner: its conversation shows that it
 * works. Agents on the shown machine and on the other machines of the hub
 * count.
 */
function useSidebarAgentStatus(
  sidebarStore: AppShellSidebarStore,
  openAgentId: string | undefined
) {
  const { isMobile } = useSidebar()
  const activeMachine = useActiveMachine()
  const { machines } = useMachines()
  const shownMachineUnread = useSelector(sidebarStore, (snapshot) =>
    snapshot.derived.sidebarAgents.some(
      (agent) => Boolean(agent.unread) && !agent.streaming
    )
  )
  const shownMachineBusy = useSelector(sidebarStore, (snapshot) =>
    snapshot.derived.sidebarAgents.some(
      (agent) =>
        agent.id !== openAgentId &&
        Boolean(agent.streaming) &&
        !agent.needsInput
    )
  )
  if (!isMobile) return { busy: false, unread: false }
  const otherMachines = machines.filter(
    (machine) => machine.id !== activeMachine?.id
  )
  return {
    busy: shownMachineBusy || otherMachines.some(machineHasBusyAgents),
    unread: shownMachineUnread || otherMachines.some(machineHasUnreadAgents),
  }
}
