import * as React from "react"

import { SquarePenIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuTrigger,
} from "@/components/ui/context-menu"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { Spinner } from "@/components/ui/spinner"
import { GroupTooltip, TitleTooltip } from "@/components/ui/tooltip"
import {
  formatDisplayPath,
  formatFolderName,
} from "@/features/smith/app-shell-common"
import { useSidebarMachines } from "@/features/smith/machines"
import { ProjectIcon } from "@/features/smith/project-icon"
import {
  ProjectAgentRows,
  ProjectMenuItems,
  useOrderedAgentSources,
  useProjectAgentKeys,
  useProjectHasActiveAgent,
  useProjectStatusCounts,
  type SidebarAgentSource,
} from "@/features/smith/sidebar"
import { SidebarAgentJobsContext } from "@/features/smith/sidebar-agent-jobs"
import { sidebarSlotRef } from "@/features/smith/sidebar-slots"
import {
  projectHue,
  stripGroups,
  stripProjectStatus,
  stripStatusText,
} from "@/features/smith/sidebar-strip-model"
import { stripTooltips } from "@/features/smith/sidebar-strip-tooltips"
import { MachineProvider } from "@/lib/smith/machine-context"
import { cn } from "@/lib/utils"

/**
 * The icon strip that stays when the left sidebar collapses on the desktop.
 * It is window UI, as the sidebar: one copy, with the projects of all
 * machines from the same agent sources. The shell of the shown machine
 * fills its button slots.
 */
export function SidebarStrip({ shownMachineId }: { shownMachineId: string }) {
  const machines = useSidebarMachines(shownMachineId)
  const [openKey, setOpenKey] = React.useState<string>()
  const groups = stripGroups(
    useOrderedAgentSources(machines),
    new Map(machines.map((machine) => [machine.id, machine.label]))
  )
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
        aria-label="Projects"
        className="no-scrollbar flex min-h-0 w-full flex-1 flex-col items-start gap-1 overflow-y-auto py-(--sidebar-gutter) pl-(--sidebar-gutter)"
      >
        {groups.map(({ source, machineLabel }, index) => (
          <React.Fragment key={source.machineId}>
            {index > 0 ? (
              <div
                role="separator"
                className="my-1 ml-1 h-px w-6 shrink-0 bg-sidebar-border"
              />
            ) : null}
            <MachineProvider machineId={source.machineId}>
              {source.projects.map((project) => (
                <StripProject
                  key={project}
                  project={project}
                  machineLabel={machineLabel}
                  source={source}
                  open={openKey === `${source.machineId}\n${project}`}
                  anyOpen={openKey !== undefined}
                  onOpenChange={(open) => {
                    const key = `${source.machineId}\n${project}`
                    // A late close must not close the next project.
                    setOpenKey((current) =>
                      open ? key : current === key ? undefined : current
                    )
                  }}
                />
              ))}
            </MachineProvider>
          </React.Fragment>
        ))}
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

// The colors of the agent rows. Working has their spinner in place of a dot.
const STATUS_DOT_CLASS = {
  waiting: "bg-amber-500",
  done: "bg-primary",
}

/** The pointer rests on a project for this long before its agents show. */
const OPEN_DELAY_MS = 150
/** The same while the agents of another project show. */
const NEXT_OPEN_DELAY_MS = 40
/** The time to go from the icon to the popover. */
const CLOSE_DELAY_MS = 150

/**
 * A project in the strip. The pointer or a click shows its agents in a popover,
 * a right click its menu.
 */
function StripProject({
  project,
  machineLabel,
  source,
  open,
  anyOpen,
  onOpenChange,
}: {
  project: string
  /** The machine of the project, when the strip shows more than one. */
  machineLabel: string
  source: SidebarAgentSource
  open: boolean
  /** The popover of this or another project shows. */
  anyOpen: boolean
  /** Closes also the popover of another project. */
  onOpenChange: (open: boolean) => void
}) {
  const counts = useProjectStatusCounts(source.store, project)
  const active = useProjectHasActiveAgent(
    source.store,
    source.activeAgentStore,
    project
  )
  // After a click on the icon or in the popover, it stays when the pointer
  // leaves, for example to the menu of an agent.
  const keepsOpenRef = React.useRef(false)
  const status = stripProjectStatus(counts)
  const statusText = stripStatusText(counts)
  const name = [formatFolderName(project) || project, machineLabel]
    .filter(Boolean)
    .join(" · ")
  return (
    <Popover
      open={open}
      onOpenChange={(nextOpen, details) => {
        const isPress = details.reason === "trigger-press"
        if (!nextOpen && isPress && !keepsOpenRef.current) {
          // The pointer opened it before the click.
          keepsOpenRef.current = true
          return
        }
        if (
          !nextOpen &&
          details.reason === "trigger-hover" &&
          keepsOpenRef.current
        )
          return
        keepsOpenRef.current = nextOpen && isPress
        onOpenChange(nextOpen)
      }}
    >
      <ContextMenu onOpenChange={(menuOpen) => menuOpen && onOpenChange(false)}>
        <ContextMenuTrigger
          render={
            <PopoverTrigger
              openOnHover
              delay={anyOpen ? NEXT_OPEN_DELAY_MS : OPEN_DELAY_MS}
              closeDelay={CLOSE_DELAY_MS}
              render={
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={[name, statusText].filter(Boolean).join(", ")}
                  aria-current={active || undefined}
                  className={cn(
                    "relative shrink-0 hover:bg-sidebar-accent/50 aria-expanded:bg-sidebar-accent data-popup-open:bg-sidebar-accent",
                    active && "bg-sidebar-accent hover:bg-sidebar-accent"
                  )}
                />
              }
            />
          }
        >
          <ProjectIcon
            project={project}
            letterHue={projectHue(source.machineId, project)}
          />
          {status === "working" ? (
            // Its center is the center of the dots.
            <span
              aria-hidden="true"
              data-status={status}
              className="absolute top-0.5 right-0.5 rounded-full bg-sidebar"
            >
              <Spinner size="xs" strokeWidth={3} />
            </span>
          ) : status ? (
            <span
              data-status={status}
              className={cn(
                "absolute top-1 right-1 size-2 rounded-full ring-2 ring-sidebar",
                STATUS_DOT_CLASS[status]
              )}
            />
          ) : null}
        </ContextMenuTrigger>
        <ContextMenuContent className="w-52">
          <ContextMenuGroup>
            {/* The strip shows only an icon. */}
            <ContextMenuLabel className="truncate">{name}</ContextMenuLabel>
            <ProjectMenuItems
              Item={ContextMenuItem}
              project={project}
              store={source.store}
              actions={source.projectActions}
            />
          </ContextMenuGroup>
        </ContextMenuContent>
      </ContextMenu>
      <PopoverContent
        side="right"
        align="start"
        aria-label={`Agents in ${name}`}
        onPointerDown={() => {
          keepsOpenRef.current = true
        }}
        className="max-h-[min(36rem,var(--available-height))] w-80 gap-1 bg-sidebar p-1.5 text-sidebar-foreground"
      >
        <StripProjectAgents
          project={project}
          machineLabel={machineLabel}
          source={source}
          onClose={() => onOpenChange(false)}
        />
      </PopoverContent>
    </Popover>
  )
}

/** The agents of a project, with the rows and actions of the sidebar. */
function StripProjectAgents({
  project,
  machineLabel,
  source,
  onClose,
}: {
  project: string
  machineLabel: string
  source: SidebarAgentSource
  onClose: () => void
}) {
  const agentKeys = useProjectAgentKeys(source.store, project)
  const { agentActions, projectActions, jobActions } = source
  const createAgent = projectActions.onCreateAgentInProject
  // An action that shows an agent or a dialog leaves the popover.
  const closing =
    <Args extends Array<unknown>>(
      action: ((...args: Args) => void) | undefined
    ) =>
    (...args: Args) => {
      onClose()
      action?.(...args)
    }
  return (
    <SidebarAgentJobsContext
      value={{ ...jobActions, openJob: closing(jobActions.openJob) }}
    >
      <div className="flex shrink-0 items-center gap-2 pl-(--sidebar-item-pad)">
        <ProjectIcon project={project} />
        <TitleTooltip title={formatDisplayPath(project)}>
          <span className="min-w-0 flex-1 truncate font-medium">
            {formatFolderName(project) || project}
            {machineLabel ? (
              <span className="font-normal text-sidebar-foreground/50">
                {` · ${machineLabel}`}
              </span>
            ) : null}
          </span>
        </TitleTooltip>
        {createAgent ? (
          <Button
            variant="ghost"
            size="sm"
            className="shrink-0 hover:bg-sidebar-accent/50 hover:text-sidebar-accent-foreground"
            onClick={() => {
              onClose()
              createAgent(project)
            }}
          >
            <SquarePenIcon />
            New agent
          </Button>
        ) : null}
      </div>
      <div className="no-scrollbar min-h-0 overflow-y-auto">
        {agentKeys.length > 0 ? (
          <ProjectAgentRows
            project={project}
            agentKeys={agentKeys}
            projectAgentsStore={source.store}
            activeAgentStore={source.activeAgentStore}
            selectedAgentKeyStore={source.selectedAgentKeyStore}
            pinnedAgentKeys={source.pinnedAgentKeys}
            moveTargetProjects={source.moveTargetProjects}
            agentsDraggable={false}
            isMobile={false}
            setOpenMobile={() => {}}
            {...agentActions}
            onAgentClick={(entry) => {
              onClose()
              agentActions.onAgentClick?.(entry, {
                multiSelectKey: false,
                shiftKey: false,
              })
            }}
            onRenameAgent={
              agentActions.onRenameAgent && closing(agentActions.onRenameAgent)
            }
            onDeleteAgent={
              agentActions.onDeleteAgent && closing(agentActions.onDeleteAgent)
            }
            onMoveAgentAnyProject={
              agentActions.onMoveAgentAnyProject &&
              closing(agentActions.onMoveAgentAnyProject)
            }
          />
        ) : (
          <p className="p-2 text-sidebar-foreground/70">No agents.</p>
        )}
      </div>
    </SidebarAgentJobsContext>
  )
}
