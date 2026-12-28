import * as React from "react"

import { QueryClientProvider } from "@tanstack/react-query"
import {
  EllipsisVerticalIcon,
  FolderPlusIcon,
  MessageCircleQuestionIcon,
  SearchIcon,
  SquarePenIcon,
} from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from "@/components/ui/context-menu"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group"
import { useSidebar } from "@/components/ui/sidebar"
import { Spinner } from "@/components/ui/spinner"
import { TitleTooltip } from "@/components/ui/tooltip"
import {
  formatDisplayPath,
  formatFolderName,
} from "@/features/smith/app-shell-common"
import {
  appShortcut,
  formatShortcutLabel,
} from "@/features/smith/keyboard-shortcuts"
import {
  machineStateLabel,
  useSidebarMachines,
} from "@/features/smith/machines"
import type { MachineInfo } from "@/features/smith/machine-store"
import { loadProjectsColumns } from "@/features/smith/plugins/registry"
import { ProjectIcon } from "@/features/smith/project-icon"
import {
  projectsQueryClient,
  useProjectsPageData,
  type MachineProjects,
} from "@/features/smith/projects-page-data"
import {
  liveProject,
  projectMatches,
  PROJECT_STATUSES,
  sameLiveProject,
  sortByActivity,
  type ProjectStatus,
} from "@/features/smith/projects-page-model"
import {
  projectRowId,
  setProjectOpen,
  setProjectsSearch,
  useProjectOpen,
  useProjectsSearch,
} from "@/features/smith/projects-page-state"
import {
  ProjectAgentRows,
  ProjectMenuItems,
  SidebarAgentTime,
  useOrderedAgentSources,
  type SidebarAgentSource,
} from "@/features/smith/sidebar"
import { SidebarAgentJobsContext } from "@/features/smith/sidebar-agent-jobs"
import { useSelector } from "@/features/smith/tanstack-store-utils"
import { WindowPageFrame } from "@/features/smith/window-page-frame"
import type { WindowPageProps } from "@/features/smith/window-pages"
import { openMachine, queueMachineAction } from "@/lib/smith/machine"
import { MachineProvider } from "@/lib/smith/machine-context"
import { cn } from "@/lib/utils"

/**
 * The Projects page: the projects of all machines of the sidebar in one
 * list, a line for each. A line says only what can need you: the agents that
 * wait, work or are done and unread, the uncommitted changes (from the Git
 * plugin), and the last activity. It opens in place and shows its path, its
 * branch, and its agents with the rows of the sidebar.
 *
 * The agents are live, from the agent sources of the sidebar; a change of an
 * agent draws only its line. The rest comes from `projects-page-data.ts`.
 */

/** With fewer projects, you see them all: no search. */
const SEARCH_MIN_PROJECTS = 9

type Row = {
  id: string
  project: string
  machine: MachineInfo
  source: SidebarAgentSource
  columns: MachineProjects["columns"]
}

export function ProjectsPage({ shownMachineId }: WindowPageProps) {
  const machines = useSidebarMachines(shownMachineId)
  const sources = useOrderedAgentSources(machines)
  const columns = React.use(loadProjectsColumns())
  const data = useProjectsPageData(machines, sources, columns)
  const rows = useRowOrder(
    data.flatMap(({ projects, ...group }) =>
      projects.map((project) => ({
        ...group,
        project,
        id: projectRowId(group.machine.id, project),
      }))
    )
  )
  const search = useProjectsSearch()
  const searchable = rows.length >= SEARCH_MIN_PROJECTS
  const query = searchable ? search.trim() : ""
  const matching = query
    ? rows.filter((row) =>
        projectMatches(query, row.project, [
          row.machine.label,
          ...rowDetails(row),
        ])
      )
    : rows
  const labelled = machines.length > 1

  return (
    <WindowPageFrame
      shownMachineId={shownMachineId}
      className="text-sm"
      initialFocus={() => projectButtons()[0]}
      onKeyDown={moveFocus}
      actions={
        <AddProjectButton machines={machines} shownMachineId={shownMachineId} />
      }
    >
      {/* The favicons are in the same cache as the rest of the page. */}
      <QueryClientProvider client={projectsQueryClient}>
        {searchable ? (
          <InputGroup className="mb-3">
            <InputGroupAddon>
              <SearchIcon />
            </InputGroupAddon>
            <InputGroupInput
              type="search"
              value={search}
              placeholder="Search projects"
              aria-label="Search projects"
              onChange={(event) => setProjectsSearch(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== "Escape" || !search) return
                event.preventDefault()
                event.stopPropagation()
                setProjectsSearch("")
              }}
            />
          </InputGroup>
        ) : null}
        <ul className="flex flex-col gap-0.5">
          {matching.map((row) => (
            <MachineProvider key={row.id} machineId={row.machine.id}>
              <ProjectRow row={row} labelled={labelled} />
            </MachineProvider>
          ))}
        </ul>
        {query && matching.length === 0 ? (
          <p className="px-2 py-8 text-center text-muted-foreground">
            No project matches “{query}”.
          </p>
        ) : null}
        {rows.length === 0 ? (
          <div className="flex flex-col items-center gap-4 px-4 py-16 text-center">
            <p className="max-w-sm text-muted-foreground">
              No projects yet. Add a folder to start agents in it.
            </p>
            <AddProjectButton
              machines={machines}
              shownMachineId={shownMachineId}
              prominent
            />
          </div>
        ) : null}
      </QueryClientProvider>
    </WindowPageFrame>
  )
}

function projectButtons() {
  return Array.from(
    document.querySelectorAll<HTMLElement>(
      '[data-window-page="projects"] [data-project-toggle], [data-window-page="projects"] [data-sidebar-agent-item]'
    )
  )
}

/** The arrow keys, Home and End go over the projects and the open agents. */
function moveFocus(event: React.KeyboardEvent<HTMLElement>) {
  if (event.altKey || event.ctrlKey || event.metaKey) return
  const target = event.target as HTMLElement
  // A menu is in the React tree of the page, but not in its element.
  if (!event.currentTarget.contains(target)) return
  if (target.closest("input") && event.key !== "ArrowDown") return
  const rows = projectButtons()
  const row = target.closest("[data-project-row]")
  const current = rows.findIndex(
    (element) =>
      element === target ||
      (!rows.includes(target) && row?.contains(element) === true)
  )
  const next = {
    ArrowDown: Math.min(current + 1, rows.length - 1),
    ArrowUp: current < 0 ? rows.length - 1 : Math.max(current - 1, 0),
    Home: 0,
    End: rows.length - 1,
  }[event.key]
  if (next === undefined) return
  event.preventDefault()
  event.stopPropagation()
  rows[next]?.focus()
}

/**
 * Add project, with the dialog of the machine. As in the sidebar, another
 * machine opens for it, because the dialog completes paths there.
 */
function AddProjectButton({
  machines,
  shownMachineId,
  prominent = false,
}: {
  machines: Array<MachineInfo>
  shownMachineId: string
  prominent?: boolean
}) {
  const { isMobile } = useSidebar()
  const online = machines.filter(
    ({ id, state }) => id === shownMachineId || state === "online"
  )
  const add = (machineId: string) => {
    const action = { type: "add-project" } as const
    if (machineId === shownMachineId) queueMachineAction(machineId, action)
    else openMachine(machineId, { action })
  }
  const iconOnly = isMobile && !prominent
  const props = {
    variant: prominent ? ("default" as const) : ("ghost" as const),
    size: iconOnly ? ("icon" as const) : ("default" as const),
    "aria-label": iconOnly ? "Add project" : undefined,
  }
  const content = (
    <>
      <FolderPlusIcon />
      {iconOnly ? null : "Add project"}
    </>
  )
  if (online.length < 2)
    return (
      <TitleTooltip
        title="Add project"
        kbd={formatShortcutLabel(appShortcut("D"))}
      >
        <Button {...props} onClick={() => add(shownMachineId)}>
          {content}
        </Button>
      </TitleTooltip>
    )
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button {...props} />}>
        {content}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        {online.map(({ id, label }) => (
          <DropdownMenuItem key={id} onClick={() => add(id)}>
            <span className="truncate">On {label}</span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** What the plugins say of the project in its open row, as the branch. */
function rowDetails({ project, columns }: Row) {
  return columns.flatMap(({ column, facts }) =>
    project in facts ? column.details(facts[project]) : []
  )
}

/** The last activity first. */
function useRowOrder(rows: Array<Row>) {
  // The rows stay in place while you look at them: agents that work would
  // change the order all the time. They sort again when the page opens or
  // comes back, when the projects change, and when the agents have loaded.
  const loaded = React.useSyncExternalStore(
    (listener) => {
      const subscriptions = [
        ...new Set(rows.map(({ source }) => source.store)),
      ].map((store) => store.subscribe(listener))
      return () => {
        for (const subscription of subscriptions) subscription.unsubscribe()
      }
    },
    () =>
      rows
        .map(({ project, source }) => {
          const { allAgentKeysByProject, loadingByProject } = source.store.state
          if (loadingByProject[project]) return "loading"
          return allAgentKeysByProject[project]?.length ? "agents" : "none"
        })
        .join()
  )
  const visits = React.useSyncExternalStore(subscribeVisits, () => visitCount)
  const key = [visits, loaded, ...rows.map(({ id }) => id)].join("\n")
  const [order, setOrder] = React.useState<{
    key: string
    ids: Array<string>
  }>()
  let ids = order?.ids
  if (!ids || order?.key !== key) {
    ids = sortByActivity(
      rows,
      ({ project, source }) =>
        projectAgents(source.store.state, project).latest?.time ?? 0
    ).map(({ id }) => id)
    setOrder({ key, ids })
  }
  const byId = new Map(rows.map((row) => [row.id, row]))
  return ids.flatMap((id) => byId.get(id) ?? [])
}

let visitCount = 0

function subscribeVisits(listener: () => void) {
  const onChange = () => {
    if (document.visibilityState !== "visible") return
    visitCount += 1
    listener()
  }
  document.addEventListener("visibilitychange", onChange)
  return () => document.removeEventListener("visibilitychange", onChange)
}

function projectAgents(
  state: SidebarAgentSource["store"]["state"],
  project: string
) {
  return liveProject(
    (state.allAgentKeysByProject[project] ?? []).map((key) =>
      state.allEntriesByKey.get(key)
    )
  )
}

const STATUS_ICONS: Record<
  ProjectStatus,
  { icon: React.ReactNode; title: string; className?: string }
> = {
  waiting: {
    icon: <MessageCircleQuestionIcon className="size-3.5" />,
    title: "waiting for you",
    className: "text-amber-600 dark:text-amber-500",
  },
  working: { icon: <Spinner size="xs" />, title: "working" },
  done: {
    icon: <span className="size-2 rounded-full bg-primary" />,
    title: "done",
  },
}

function ProjectRow({
  row,
  labelled,
}: {
  row: Row
  /** With more than one machine, the row names its machine. */
  labelled: boolean
}) {
  const { id, project, machine, source, columns } = row
  const { projectActions } = source
  const isOpen = useProjectOpen(id)
  const contentId = React.useId()
  const { statuses, latest } = useSelector(
    source.store,
    (state) => projectAgents(state, project),
    { compare: sameLiveProject }
  )
  const name = formatFolderName(project) || project
  const online = machine.state === "online"
  const createAgent = projectActions.onCreateAgentInProject
  const openTab =
    online && latest
      ? (tab: `plugin:${string}`) =>
          openMachine(machine.id, {
            agentId: latest.id,
            action: { type: "open-agent-tab", agentId: latest.id, tab },
          })
      : undefined
  const menuItems = (
    Item: typeof DropdownMenuItem | typeof ContextMenuItem
  ) => (
    <ProjectMenuItems
      Item={Item}
      project={project}
      store={source.store}
      actions={projectActions}
    >
      {columns.map(({ column: { feature, tab }, facts }) =>
        tab && openTab && project in facts && tab.shows(facts[project]) ? (
          <Item key={feature} onClick={() => openTab(tab.id)}>
            {tab.title}
          </Item>
        ) : null
      )}
    </ProjectMenuItems>
  )
  const hasActions = Object.values(projectActions).some(Boolean)
  const machineText = [
    labelled ? machine.label : "",
    online ? "" : machineStateLabel(machine),
  ]
    .filter(Boolean)
    .join(" · ")

  const line = (
    <div
      data-project-row={project}
      className={cn(
        "group/project relative flex h-10 items-center gap-3 rounded-md pr-1 pl-2 hover:bg-muted/50",
        isOpen && "bg-muted/50"
      )}
    >
      <span className="flex min-w-0 flex-1 items-center gap-2">
        <ProjectIcon project={project} />
        {/* The button covers the row; the other buttons are above it. */}
        <button
          type="button"
          data-project-toggle
          aria-expanded={isOpen}
          aria-controls={contentId}
          className="min-w-0 truncate text-left font-medium outline-none after:absolute after:inset-0 after:rounded-md focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset"
          onClick={() => setProjectOpen(id, !isOpen)}
        >
          {name}
        </button>
        {machineText ? (
          <span className="min-w-0 shrink-[2] truncate text-muted-foreground">
            {machineText}
          </span>
        ) : null}
      </span>
      <span className="flex shrink-0 items-center gap-3 text-xs">
        {PROJECT_STATUSES.map((status) => {
          const count = statuses[status]
          const { icon, title, className } = STATUS_ICONS[status]
          return count > 0 ? (
            <TitleTooltip key={status} title={`${count} ${title}`}>
              <span
                role="img"
                aria-label={`${count} ${title}`}
                data-project-status={status}
                className={cn(
                  "relative flex items-center gap-1 tabular-nums",
                  className
                )}
              >
                {icon}
                {count}
              </span>
            </TitleTooltip>
          ) : null
        })}
      </span>
      {columns.map(({ column, facts }) => (
        <span
          key={column.feature}
          data-project-column={column.feature}
          className="flex shrink-0 justify-end text-xs text-muted-foreground sm:w-20"
        >
          {project in facts ? (
            <column.Cell facts={facts[project]} openTab={openTab} />
          ) : null}
        </span>
      ))}
      {/* The actions take the place of the time; a touch screen has both. */}
      <span className="relative flex h-9 shrink-0 items-center justify-end sm:w-18 [@media(hover:none)]:w-auto">
        <SidebarAgentTime
          value={latest ? new Date(latest.time).toISOString() : undefined}
          className="pr-2 text-xs text-muted-foreground group-hover/project:opacity-0 group-has-focus-visible/project:opacity-0 group-has-data-popup-open/project:opacity-0 [@media(hover:none)]:opacity-100!"
        />
        <span className="absolute right-0 z-1 flex opacity-0 group-hover/project:opacity-100 group-has-focus-visible/project:opacity-100 has-data-popup-open:opacity-100 [@media(hover:none)]:static [@media(hover:none)]:opacity-100">
          {createAgent ? (
            <TitleTooltip title="New agent">
              <Button
                variant="ghost"
                size="icon"
                aria-label={`New agent in ${name}`}
                className="[@media(hover:none)]:hidden"
                onClick={() => createAgent(project)}
              >
                <SquarePenIcon />
              </Button>
            </TitleTooltip>
          ) : null}
          {hasActions ? (
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Project actions for ${name}`}
                  />
                }
              >
                <EllipsisVerticalIcon />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-48">
                {menuItems(DropdownMenuItem)}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
        </span>
      </span>
    </div>
  )

  return (
    <li>
      {hasActions ? (
        <ContextMenu>
          <ContextMenuTrigger render={line} />
          <ContextMenuContent className="w-48">
            {menuItems(ContextMenuItem)}
          </ContextMenuContent>
        </ContextMenu>
      ) : (
        line
      )}
      <div id={contentId} hidden={!isOpen}>
        {isOpen ? <ProjectDetails row={row} /> : null}
      </div>
    </li>
  )
}

const NO_AGENTS: Array<string> = []

/** The path, the branch, and the agents, with the rows of the sidebar. */
function ProjectDetails({ row }: { row: Row }) {
  const { project, source } = row
  const { store, agentActions, jobActions } = source
  const agentKeys = useSelector(
    store,
    (state) => state.allAgentKeysByProject[project] ?? NO_AGENTS
  )
  return (
    <SidebarAgentJobsContext value={jobActions}>
      <div className="flex flex-col gap-1 pt-2 pb-3">
        <p className="truncate pl-8 text-xs text-muted-foreground">
          {[formatDisplayPath(project), ...rowDetails(row)].join(" · ")}
        </p>
        {agentKeys.length > 0 ? (
          <div className="pl-2 text-sidebar-foreground">
            <ProjectAgentRows
              project={project}
              agentKeys={agentKeys}
              projectAgentsStore={store}
              activeAgentStore={source.activeAgentStore}
              selectedAgentKeyStore={source.selectedAgentKeyStore}
              pinnedAgentKeys={source.pinnedAgentKeys}
              moveTargetProjects={source.moveTargetProjects}
              agentsDraggable={false}
              isMobile={false}
              setOpenMobile={() => {}}
              {...agentActions}
              onAgentClick={(entry) =>
                agentActions.onAgentClick?.(entry, {
                  multiSelectKey: false,
                  shiftKey: false,
                })
              }
            />
          </div>
        ) : (
          <p className="pl-8 text-muted-foreground">No agents.</p>
        )}
      </div>
    </SidebarAgentJobsContext>
  )
}
