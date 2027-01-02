import * as React from "react"
import {
  BotIcon,
  FoldersIcon,
  PlusIcon,
  SearchIcon,
  ServerIcon,
} from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { subagentsWorkingLabel } from "@/features/smith/agent-rows"
import { useMachines } from "@/features/smith/machine-store"
import {
  searchProjects,
  type ProjectRow,
} from "@/features/smith/project-agents"
import { ProjectIcon } from "@/features/smith/project-icon"
import { removeProjectWithUndo } from "@/features/smith/remove-project"
import {
  AgentStatusIcon,
  SidebarAgentTime,
  useOrderedAgentSources,
  useProjectRows,
  type SidebarAgentSource,
} from "@/features/smith/sidebar"
import { useRevealInFinder } from "@/features/smith/use-reveal-in-finder"
import { useIsMobile } from "@/hooks/use-mobile"
import {
  LOCAL_MACHINE_ID,
  openMachine,
  queueMachineAction,
} from "@/lib/smith/machine"
import { MachineProvider } from "@/lib/smith/machine-context"

function openProject(
  { project, mainKey }: ProjectRow,
  source: SidebarAgentSource
) {
  const main = mainKey && source.store.state.entriesByKey.get(mainKey)
  if (main)
    source.agentActions.onAgentClick?.(main, {
      multiSelectKey: false,
      shiftKey: false,
    })
  else
    openMachine(source.machineId, { action: { type: "open-project", project } })
}

export function ProjectsPage({ shownMachineId }: { shownMachineId: string }) {
  const isMobile = useIsMobile()
  const { machines } = useMachines()
  const sources = useOrderedAgentSources(machines)
  const { rows, loading } = useProjectRows(sources)
  const [query, setQuery] = React.useState("")
  const shown = searchProjects(rows, query)
  const sourceOf = (row: ProjectRow) =>
    sources.find(({ machineId }) => machineId === row.machineId)
  const addProject = () =>
    queueMachineAction(shownMachineId, { type: "add-project" })
  const openFirst = () => {
    const [first] = shown
    const source = first && sourceOf(first)
    if (source) openProject(first, source)
  }
  return (
    <div
      data-projects-page=""
      className="absolute inset-0 z-30 flex flex-col bg-background"
    >
      <header className="flex h-(--header-height) shrink-0 items-center gap-1 border-b border-border/70 pt-[env(safe-area-inset-top)] pr-(--sidebar-gutter) pl-(--sidebar-gutter) md:h-12 md:pt-0">
        {isMobile ? <SidebarTrigger className="shrink-0" /> : null}
        <h1 className="ml-1 min-w-0 flex-1 truncate text-sm font-semibold">
          Projects
        </h1>
        <Button
          variant="outline"
          size={isMobile ? "default" : "sm"}
          onClick={addProject}
        >
          <PlusIcon />
          New project
        </Button>
      </header>
      {rows.length === 0 ? (
        loading ? null : (
          <NoProjects onAdd={addProject} />
        )
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pt-4 pb-[calc(env(safe-area-inset-bottom)+4rem)] md:px-6 md:pt-6">
          <div className="mx-auto flex w-full max-w-185 flex-col">
            <InputGroup className="mb-3 has-[[data-slot=input-group-control]:focus-visible]:ring-0">
              <InputGroupAddon>
                <SearchIcon />
              </InputGroupAddon>
              <InputGroupInput
                type="search"
                aria-label="Search projects"
                placeholder={
                  rows.length === 1
                    ? "Search 1 project"
                    : `Search ${rows.length} projects`
                }
                autoFocus={!isMobile}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.nativeEvent.isComposing)
                    openFirst()
                  if (event.key === "Escape") setQuery("")
                }}
              />
            </InputGroup>
            {shown.map((row) => {
              const source = sourceOf(row)
              return source ? (
                <MachineProvider
                  key={`${row.machineId}\n${row.project}`}
                  machineId={row.machineId}
                >
                  <ProjectListRow
                    row={row}
                    source={source}
                    machineLabel={
                      row.machineId === LOCAL_MACHINE_ID
                        ? undefined
                        : machines.find(({ id }) => id === row.machineId)?.label
                    }
                  />
                </MachineProvider>
              ) : null
            })}
            {shown.length === 0 ? (
              <p className="py-10 text-center text-sm text-muted-foreground">
                No project matches “{query.trim()}”.
              </p>
            ) : null}
          </div>
        </div>
      )}
    </div>
  )
}

function NoProjects({ onAdd }: { onAdd: () => void }) {
  return (
    <Empty>
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <FoldersIcon />
        </EmptyMedia>
        <EmptyTitle>No projects yet</EmptyTitle>
        <EmptyDescription>
          A project is a folder with one main agent that runs it. Bring it your
          ideas, bugs and questions.
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button onClick={onAdd}>
          <PlusIcon />
          New project
        </Button>
      </EmptyContent>
    </Empty>
  )
}

function ProjectListRow({
  row,
  source,
  machineLabel,
}: {
  row: ProjectRow
  source: SidebarAgentSource
  machineLabel: string | undefined
}) {
  const { project, title, text, folder, lastAt, mark, workingSubagents } = row
  return (
    <ContextMenu>
      <ContextMenuTrigger
        render={
          <button
            type="button"
            data-project-row={project}
            className="flex w-full min-w-0 items-center gap-3 rounded-lg px-3 py-3 text-left outline-none hover:bg-hover focus-visible:bg-hover data-popup-open:bg-hover"
            onClick={() => openProject(row, source)}
          />
        }
      >
        <ProjectIcon project={project} className="size-10 rounded-[9px]" />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex min-w-0 items-center gap-2">
            <span className="truncate text-sm font-medium">{title}</span>
            {folder ? (
              <span className="truncate text-xs text-muted-foreground">
                {folder}
              </span>
            ) : null}
            {machineLabel ? (
              <span className="flex min-w-0 shrink items-center gap-1 text-xs text-muted-foreground">
                <ServerIcon className="size-3 shrink-0" aria-hidden="true" />
                <span className="truncate">{machineLabel}</span>
              </span>
            ) : null}
          </span>
          <span className="truncate text-[13px] text-muted-foreground">
            {text || "No messages yet"}
          </span>
        </span>
        <span className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground tabular-nums">
          {workingSubagents > 0 ? (
            <span
              className="flex items-center gap-1"
              aria-label={subagentsWorkingLabel(workingSubagents)}
            >
              <BotIcon className="size-3.5" aria-hidden="true" />
              {workingSubagents}
            </span>
          ) : null}
          <AgentStatusIcon entry={mark} className="static" />
          <span className="min-w-8 text-right md:min-w-12">
            {lastAt > 0 ? (
              <SidebarAgentTime value={new Date(lastAt).toISOString()} />
            ) : null}
          </span>
        </span>
      </ContextMenuTrigger>
      <ProjectMenu row={row} source={source} />
    </ContextMenu>
  )
}

function ProjectMenu({
  row,
  source,
}: {
  row: ProjectRow
  source: SidebarAgentSource
}) {
  const { project, mainKey } = row
  const reveal = useRevealInFinder(project)
  const main = mainKey
    ? source.store.state.entriesByKey.get(mainKey)
    : undefined
  const { onTogglePinnedAgent } = source.agentActions
  const isPinned = Boolean(mainKey) && source.pinnedAgentKeys.includes(mainKey!)
  return (
    <ContextMenuContent>
      <ContextMenuItem onClick={() => openProject(row, source)}>
        Open
      </ContextMenuItem>
      <ContextMenuItem
        onClick={() =>
          openMachine(source.machineId, {
            action: { type: "new-agent", project },
          })
        }
      >
        New agent
      </ContextMenuItem>
      {main && onTogglePinnedAgent ? (
        <ContextMenuItem onClick={() => onTogglePinnedAgent(main)}>
          {isPinned ? "Unpin" : "Pin"}
        </ContextMenuItem>
      ) : null}
      {reveal ? (
        <ContextMenuItem onClick={() => reveal(project)}>
          Reveal in Finder
        </ContextMenuItem>
      ) : null}
      {source.projectActions.onRemoveProject ? (
        <>
          <ContextMenuSeparator />
          <ContextMenuItem
            onClick={() =>
              removeProjectWithUndo(project, source.projectActions)
            }
          >
            Remove project
          </ContextMenuItem>
        </>
      ) : null}
    </ContextMenuContent>
  )
}
