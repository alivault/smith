import { AgentContextMenu } from "@/features/smith/agent-context-menu"

import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { GroupTooltip, TitleTooltip } from "@/components/ui/tooltip"
import { agentRowStatus, type AgentRow } from "@/features/smith/agent-rows"
import { formatFolderName } from "@/features/smith/app-shell-common"
import type { MachineInfo } from "@/features/smith/machine-store"
import { useSidebarMachines } from "@/features/smith/machines"
import {
  useAgentLists,
  useOrderedAgentSources,
  useProjectAgentEntry,
  useSidebarAgentActive,
  useSubagentCount,
  type SidebarAgentSource,
} from "@/features/smith/sidebar"
import { ProjectIcon } from "@/features/smith/project-icon"
import { sidebarSlotRef } from "@/features/smith/sidebar-slots"
import {
  initials,
  projectHue,
  STRIP_STATUS_TEXT,
} from "@/features/smith/sidebar-strip-model"
import { stripTooltips } from "@/features/smith/sidebar-strip-tooltips"
import { LOCAL_MACHINE_ID } from "@/lib/smith/machine"
import { MachineProvider } from "@/lib/smith/machine-context"
import { cn } from "@/lib/utils"

/**
 * The icon strip that stays when the left sidebar collapses on the desktop.
 * It is window UI, as the sidebar: one copy, with the same pinned and recent
 * agents. The shell of the shown machine fills its button slots.
 */
export function SidebarStrip({ shownMachineId }: { shownMachineId: string }) {
  const machines = useSidebarMachines(shownMachineId)
  const sources = useOrderedAgentSources(machines)
  const { pinned, recent } = useAgentLists(sources)
  const agents = (rows: Array<AgentRow>) =>
    rows.map(({ machineId, key }) => {
      const source = sources.find((item) => item.machineId === machineId)
      return source ? (
        <StripAgent
          key={`${machineId}\n${key}`}
          entryKey={key}
          source={source}
          machine={machines.find(({ id }) => id === machineId)}
        />
      ) : null
    })
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center pt-[env(safe-area-inset-top)]">
      {/* The window's sidebar button is over this row, which is as high as
          the conversation header. */}
      <div className="h-12 w-full shrink-0 border-b border-border/70" />
      <div
        key={`strip-top:${shownMachineId}`}
        ref={sidebarSlotRef("strip-top", shownMachineId)}
        className="flex w-full shrink-0 flex-col items-start gap-1 border-b border-border/70 py-(--sidebar-gutter) pl-(--sidebar-gutter)"
      />
      <nav
        aria-label="Agents"
        className="no-scrollbar flex min-h-0 w-full flex-1 flex-col items-start gap-1 overflow-y-auto py-(--sidebar-gutter) pl-(--sidebar-gutter)"
      >
        {agents(pinned)}
        {pinned.length > 0 && recent.length > 0 ? (
          <div
            role="separator"
            className="my-1 ml-1 h-(--line-width) w-6 shrink-0 bg-sidebar-border"
          />
        ) : null}
        {agents(recent)}
      </nav>
      <div
        key={`strip-bottom:${shownMachineId}`}
        ref={sidebarSlotRef("strip-bottom", shownMachineId)}
        className="flex h-12 w-full shrink-0 items-center border-t border-border/70 pl-(--sidebar-gutter)"
      />
      <GroupTooltip group={stripTooltips} side="right" />
    </div>
  )
}

/**
 * An agent in the strip: the icon of its project, or the initials of the
 * project in its color, with the state of the agent. A right click opens the menu of its row.
 */
function StripAgent({
  entryKey,
  source,
  machine,
}: {
  entryKey: string
  source: SidebarAgentSource
  machine: MachineInfo | undefined
}) {
  const { machineId, store, agentActions, pinnedAgentKeys } = source
  const entry = useProjectAgentEntry(store, entryKey)
  const subagents = useSubagentCount(store, entryKey)
  const active = useSidebarAgentActive(
    source.activeAgentStore,
    store,
    entryKey,
    pinnedAgentKeys
  )
  if (!entry) return null
  const project = entry.cwd?.trim() ?? ""
  const place = [
    formatFolderName(project),
    machineId === LOCAL_MACHINE_ID ? "" : machine?.label,
  ]
    .filter(Boolean)
    .join(" · ")
  // The question of a subagent also needs the user.
  const status = subagents?.asks ? "waiting" : agentRowStatus(entry, subagents)
  const statusText = STRIP_STATUS_TEXT[status]
  const title = entry.title || "Agent"
  return (
    <MachineProvider machineId={machineId}>
      <AgentContextMenu
        entry={entry}
        label={title}
        pinnedAgentKeys={pinnedAgentKeys}
        moveTargetProjects={source.moveTargetProjects}
        actions={agentActions}
      >
        <div className="shrink-0">
          <TitleTooltip
            title={place ? `${title} · ${place}` : title}
            group={stripTooltips}
          >
            <Button
              variant="ghost"
              size="icon"
              data-strip-agent={entryKey}
              aria-label={[title, place, statusText].filter(Boolean).join(", ")}
              aria-current={active || undefined}
              className={cn(
                "relative",
                active
                  ? "bg-sidebar-accent hover:bg-sidebar-accent"
                  : "hover:bg-sidebar-accent/50"
              )}
              onClick={() =>
                agentActions.onAgentClick?.(entry, {
                  multiSelectKey: false,
                  shiftKey: false,
                })
              }
            >
              <ProjectIcon
                project={project}
                letterHue={projectHue(machineId, project)}
                letters={initials(formatFolderName(project))}
                className={cn(
                  "size-5.5 rounded-[5px] text-[10px]",
                  // The place of the spinner or the dot below.
                  status === "working"
                    ? "cutout [--cutout-at:21px_1px] [--cutout-r:7px]"
                    : (status === "waiting" || status === "done") &&
                        "cutout [--cutout-at:20px_2px] [--cutout-r:6px]"
                )}
              />
              {status === "working" ? (
                <span
                  aria-hidden="true"
                  data-status={status}
                  className="absolute -top-0.5 -right-0.5 p-px"
                >
                  <Spinner size="xs" strokeWidth={3} />
                </span>
              ) : status === "waiting" || status === "done" ? (
                <span
                  data-status={status}
                  className={cn(
                    "absolute top-0.5 right-0.5 size-2 rounded-full",
                    status === "waiting" ? "bg-amber-500" : "bg-primary"
                  )}
                />
              ) : null}
            </Button>
          </TitleTooltip>
        </div>
      </AgentContextMenu>
    </MachineProvider>
  )
}
