import * as React from "react"

import { QueryClientProvider } from "@tanstack/react-query"
import {
  ArrowDownWideNarrowIcon,
  ChevronRightIcon,
  ClockIcon,
  EllipsisVerticalIcon,
  FolderPlusIcon,
  FolderXIcon,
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
import { emitSmithEvent } from "@/features/smith/agent/events"
import {
  agentMatchesStatusFilter,
  type AgentStatusFilter,
} from "@/features/smith/agent-status-filter"
import { PENDING_AGENTS_LABEL } from "@/features/smith/agent-waiting"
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
import type { ProjectsColumn } from "@/features/smith/plugins/contract"
import { loadProjectsColumns } from "@/features/smith/plugins/registry"
import { ProjectIcon } from "@/features/smith/project-icon"
import {
  ProjectCellButton,
  ProjectCellDetail,
} from "@/features/smith/projects-page-cell"
import {
  projectsQueryClient,
  useProjectsPageData,
  type MachineProjects,
} from "@/features/smith/projects-page-data"
import {
  agentCountText,
  jobCountText,
  liveProject,
  mergeProject,
  projectMatches,
  projectsSummary,
  sameLiveProject,
  sortByActivity,
  splitPath,
  worktreeCountText,
  type ProjectOverview,
  type ProjectStatus,
} from "@/features/smith/projects-page-model"
import {
  projectRowId,
  setOpenProject,
  setProjectsSearch,
  setProjectsSort,
  toggleOpenProject,
  useOpenProject,
  useProjectsSearch,
  useProjectsSort,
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
 * The Projects page: the projects of all machines of the sidebar, a row for
 * each. A row says who works or waits in the project, its latest agent, what
 * runs, and what the plugins know (the state of the repository). It opens in
 * place and shows its agents with the rows of the sidebar.
 *
 * The agents are live, from the agent sources of the sidebar; a change of an
 * agent draws only its row. The rest comes from `projects-page-data.ts`.
 */

/** With fewer projects, you see them all: no search. */
const SEARCH_MIN_PROJECTS = 9

export function ProjectsPage({ shownMachineId }: WindowPageProps) {
  const machines = useSidebarMachines(shownMachineId)
  const sources = useOrderedAgentSources(machines)
  const columns = React.use(loadProjectsColumns())
  const data = useProjectsPageData(machines, sources, columns)
  const search = useProjectsSearch()
  const count = data.reduce((sum, { projects }) => sum + projects.length, 0)
  // A machine that is away can have projects that nobody knows of here.
  const empty =
    count === 0 && data.every(({ machine }) => machine.state === "online")
  const searchable = count >= SEARCH_MIN_PROJECTS
  const query = searchable ? search.trim() : ""
  const groups = data.map((group) => ({
    ...group,
    matching: query
      ? group.projects.filter((project) =>
          projectMatches(
            query,
            project,
            group.columns.flatMap(({ column, facts }) =>
              project in facts ? column.searchText(facts[project]) : []
            )
          )
        )
      : group.projects,
  }))
  const matches = groups.reduce((sum, { matching }) => sum + matching.length, 0)
  // A machine without the data of a plugin leaves its place empty, so the
  // columns of all machines are in line.
  const columnCount = Math.max(0, ...data.map((group) => group.columns.length))

  return (
    <WindowPageFrame
      shownMachineId={shownMachineId}
      width="88rem"
      className="@container/projects text-sm"
      initialFocus={() => projectButtons()[0]}
      onKeyDown={moveFocus}
      actions={
        <>
          {count > 1 ? <SortButton /> : null}
          <AddProjectButton
            machines={machines}
            shownMachineId={shownMachineId}
          />
        </>
      }
    >
      {/* The favicons are in the same cache as the rest of the page. */}
      <QueryClientProvider client={projectsQueryClient}>
        {searchable ? (
          <InputGroup className="mb-3 max-w-sm">
            <InputGroupAddon>
              <SearchIcon />
            </InputGroupAddon>
            <InputGroupInput
              type="search"
              value={search}
              placeholder="Name, path or branch"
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
        {count > 0 ? <Summary groups={data} /> : null}
        {groups.map((group) =>
          empty || (query && group.matching.length === 0) ? null : (
            <MachineProvider
              key={group.machine.id}
              machineId={group.machine.id}
            >
              <MachineProjectList
                group={group}
                matching={group.matching}
                columnCount={columnCount}
                labelled={machines.length > 1}
                shown={group.machine.id === shownMachineId}
              />
            </MachineProvider>
          )
        )}
        {query && matches === 0 ? (
          <p className="px-2 py-8 text-center text-muted-foreground">
            No project matches “{query}”.
          </p>
        ) : null}
        {empty ? (
          <div className="flex flex-col items-center gap-4 px-4 py-16 text-center">
            <p className="max-w-sm text-muted-foreground">
              No projects yet. Add a folder, and Smith shows its agents, its
              repository and what runs in it here.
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

function SortButton() {
  const sort = useProjectsSort()
  const byActivity = sort === "activity"
  return (
    <TitleTooltip
      title={
        byActivity
          ? "Last activity first. Click for the order of the sidebar."
          : "The order of the sidebar. Click for the last activity first."
      }
    >
      <Button
        variant="ghost"
        size="icon"
        aria-label="Sort by last activity"
        aria-pressed={byActivity}
        className="aria-pressed:bg-muted"
        onClick={() => setProjectsSort(byActivity ? "sidebar" : "activity")}
      >
        <ArrowDownWideNarrowIcon />
      </Button>
    </TitleTooltip>
  )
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

/** Who works and waits, and what the columns add, in one line. */
function Summary({ groups }: { groups: Array<MachineProjects> }) {
  const online = groups.filter(({ machine }) => machine.state === "online")
  const subscribe = (listener: () => void) => {
    const subscriptions = online.map(({ source }) =>
      source.store.subscribe(listener)
    )
    return () => {
      for (const subscription of subscriptions) subscription.unsubscribe()
    }
  }
  const agents = React.useSyncExternalStore(subscribe, () => {
    let waiting = 0
    let working = 0
    for (const { source } of online)
      for (const entry of source.store.state.allEntriesByKey.values()) {
        if (agentMatchesStatusFilter(entry, "waiting")) waiting += 1
        if (agentMatchesStatusFilter(entry, "working")) working += 1
      }
    return `${waiting} ${working}`
  })
  const [waiting = 0, working = 0] = agents.split(" ").map(Number)
  const facts = new Map<ProjectsColumn, Array<unknown>>()
  for (const group of online)
    for (const entry of group.columns)
      facts.set(entry.column, [
        ...(facts.get(entry.column) ?? []),
        ...group.projects.flatMap((project) =>
          project in entry.facts ? [entry.facts[project]] : []
        ),
      ])
  const text = projectsSummary(
    groups.reduce((sum, { projects }) => sum + projects.length, 0),
    { waiting, working },
    [...facts].flatMap(([column, values]) => column.summary(values))
  )
  return (
    <p
      data-projects-summary
      className="mb-3 min-h-5 px-2 text-muted-foreground"
    >
      {text}
    </p>
  )
}

/** The order of the rows. It is the same for all columns of a machine. */
function useProjectOrder(group: MachineProjects) {
  const sort = useProjectsSort()
  const { source, projects, overviews, overviewLoading } = group
  const agentsLoading = useSelector(source.store, (state) =>
    projects.some((project) => state.loadingByProject[project])
  )
  const visits = React.useSyncExternalStore(subscribeVisits, () => visitCount)
  // The rows stay in place while you look at them: agents that work would
  // change the order all the time. They sort again when the page opens or
  // comes back, when the projects change, and when the data has loaded.
  const key = [sort, visits, overviewLoading, agentsLoading, ...projects].join(
    "\n"
  )
  const [order, setOrder] = React.useState<{
    key: string
    projects: Array<string>
  }>()
  if (order?.key === key) return order.projects
  const next =
    sort === "sidebar"
      ? projects
      : sortByActivity(
          projects,
          (project) =>
            mergeProject(
              liveProject(projectEntries(source, project)),
              overviews?.[project]
            ).latest?.time ?? 0
        )
  setOrder({ key, projects: next })
  return next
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

function projectEntries({ store }: SidebarAgentSource, project: string) {
  const { allAgentKeysByProject, allEntriesByKey } = store.state
  return (allAgentKeysByProject[project] ?? []).map((key) =>
    allEntriesByKey.get(key)
  )
}

// Cells of one column have the same left edge in all rows.
const GRID_CLASS = "@4xl/projects:grid @4xl/projects:grid-cols-(--projects)"

function gridStyle(columns: number) {
  return {
    "--projects": [
      "minmax(0,1.1fr)",
      "11.5rem",
      "minmax(0,1.2fr)",
      ...Array.from({ length: columns }, () => "minmax(0,1.5fr)"),
      "4.25rem",
    ].join(" "),
  } as React.CSSProperties
}

function MachineProjectList({
  group,
  matching,
  columnCount,
  labelled,
  shown,
}: {
  group: MachineProjects
  matching: Array<string>
  /** With more than one machine, the heading names the machine. */
  /** The most plugin columns of a machine. */
  columnCount: number
  labelled: boolean
  shown: boolean
}) {
  const { machine, source, overviews, overviewLoading, columns } = group
  const order = useProjectOrder(group)
  const matches = new Set(matching)
  const offline = machine.state !== "online"
  return (
    <section
      aria-label={labelled ? machine.label : "Projects"}
      data-projects-machine={machine.id}
      className="mb-6"
      style={gridStyle(columnCount)}
    >
      <div
        className={cn(
          "h-8 items-center gap-x-4 border-b border-border/70 px-2 text-xs text-muted-foreground",
          labelled ? "flex" : "hidden",
          GRID_CLASS
        )}
      >
        {labelled ? (
          <h2 className="flex min-w-0 items-center gap-2">
            <span className="truncate font-medium text-foreground">
              {machine.label}
            </span>
            {offline ? (
              <span className="shrink-0">
                {machineStateLabel(machine)}, as last seen
              </span>
            ) : null}
          </h2>
        ) : (
          <span>Project</span>
        )}
        <span className="hidden @4xl/projects:block">Now</span>
        <span className="hidden @4xl/projects:block">Latest agent</span>
        {columns.map(({ column }) => (
          <span key={column.feature} className="hidden @4xl/projects:block">
            {column.title}
          </span>
        ))}
      </div>
      {group.projects.length === 0 ? (
        <p className="px-2 py-3 text-muted-foreground">
          {offline ? "No known projects." : "No projects on this machine."}
        </p>
      ) : (
        <ul>
          {order
            .filter((project) => matches.has(project))
            .map((project) => (
              <ProjectRow
                key={project}
                project={project}
                source={source}
                overview={overviews?.[project]}
                loading={overviewLoading}
                columns={columns}
                online={!offline}
                shown={shown}
              />
            ))}
        </ul>
      )}
    </section>
  )
}

const STATUS_BUTTONS: ReadonlyArray<{
  status: ProjectStatus
  icon: React.ReactNode
  text: string
  title: string
  className?: string
}> = [
  {
    status: "waiting",
    icon: <MessageCircleQuestionIcon className="size-3.5" />,
    text: "waiting",
    title: "Waiting for you",
    className: "text-amber-600 dark:text-amber-500",
  },
  {
    status: "working",
    icon: <Spinner size="xs" />,
    text: "working",
    title: "Working",
  },
  {
    status: "pending",
    icon: <ClockIcon className="size-3.5" />,
    text: "pending",
    title: PENDING_AGENTS_LABEL,
  },
  {
    status: "done",
    icon: <span className="mx-0.5 size-2 rounded-full bg-primary" />,
    text: "done",
    title: "Done, and nobody has read it",
  },
]

function ProjectRow({
  project,
  source,
  overview,
  loading,
  columns,
  online,
  shown,
}: {
  project: string
  source: SidebarAgentSource
  overview: ProjectOverview | undefined
  loading: boolean
  columns: MachineProjects["columns"]
  online: boolean
  shown: boolean
}) {
  const { machineId, projectActions } = source
  const rowId = projectRowId(machineId, project)
  const shows = useOpenProject(rowId)
  const contentId = React.useId()
  const live = useSelector(
    source.store,
    (state) =>
      liveProject(
        (state.allAgentKeysByProject[project] ?? []).map((key) =>
          state.allEntriesByKey.get(key)
        )
      ),
    { compare: sameLiveProject }
  )
  const { agentCount, latest, jobs } = mergeProject(live, overview)
  const name = formatFolderName(project) || project
  const path = formatDisplayPath(project)
  const [pathStart, pathEnd] = splitPath(path)
  const missing = overview?.folder === "missing"
  const servers = overview?.servers ?? []
  const worktrees = overview?.worktrees ?? 0
  const createAgent = missing
    ? undefined
    : projectActions.onCreateAgentInProject
  const openTab =
    online && !missing && latest
      ? (tab: `plugin:${string}`) =>
          openMachine(machineId, {
            agentId: latest.id,
            action: { type: "open-agent-tab", agentId: latest.id, tab },
          })
      : undefined
  const tabs = columns.flatMap(({ column, facts }) => {
    const { tab } = column
    return tab && openTab && project in facts && tab.shows(facts[project])
      ? [{ title: tab.title, open: () => openTab(tab.id) }]
      : []
  })
  const actions = {
    ...projectActions,
    onCreateAgentInProject: createAgent,
  }
  const menuTabs = (Item: typeof DropdownMenuItem | typeof ContextMenuItem) =>
    tabs.map((tab) => (
      <Item key={tab.title} onClick={tab.open}>
        {tab.title}
      </Item>
    ))
  const hasActions = Object.values(actions).some(Boolean)
  const show = (filter: AgentStatusFilter) => toggleOpenProject(rowId, filter)
  const agentText = agentCountText(agentCount)

  const serverLinks = servers.map(({ port, label, agentId }) => {
    const text = `localhost:${port}`
    const title = `Dev server${label ? ` “${label}”` : ""} on port ${port}`
    return agentId ? (
      <TitleTooltip key={port} title={`${title}. Open its agent.`}>
        <ProjectCellButton onClick={() => openMachine(machineId, { agentId })}>
          {text}
        </ProjectCellButton>
      </TitleTooltip>
    ) : (
      <span key={port} title={title}>
        {text}
      </span>
    )
  })

  const row = (
    <div
      data-project-row={project}
      className={cn(
        "group/project relative grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 rounded-md px-2 py-2 hover:bg-muted/50 @4xl/projects:min-h-13 @4xl/projects:items-start @4xl/projects:gap-x-4",
        shows && "bg-muted/50",
        GRID_CLASS
      )}
    >
      <div className="flex min-w-0 items-center gap-2 @4xl/projects:items-start">
        <ProjectIcon project={project} className="@4xl/projects:mt-0.5" />
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-1">
            {/* The button covers the row; the other buttons are above it. */}
            <button
              type="button"
              data-project-toggle
              aria-expanded={Boolean(shows)}
              aria-controls={contentId}
              className="min-w-0 truncate text-left font-medium outline-none after:absolute after:inset-0 after:rounded-md focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset"
              title={path}
              onClick={() => setOpenProject(rowId, shows ? undefined : "all")}
            >
              {name}
            </button>
            <ChevronRightIcon
              aria-hidden="true"
              className={cn(
                "size-3.5 shrink-0 text-muted-foreground",
                shows && "rotate-90"
              )}
            />
          </div>
          {missing ? (
            <span className="flex items-center gap-1 text-xs text-destructive">
              <FolderXIcon className="size-3.5 shrink-0" />
              The folder does not exist
            </span>
          ) : (
            <ProjectCellDetail className="gap-0">
              {pathStart ? (
                <span
                  className={cn(
                    "shrink-[9999] truncate",
                    // "~…" stays when even the last folders do not fit.
                    pathStart.length > 3 && "min-w-5"
                  )}
                >
                  {pathStart}
                </span>
              ) : null}
              <span className="min-w-0 truncate">{pathEnd}</span>
            </ProjectCellDetail>
          )}
        </div>
      </div>

      <div className="flex min-w-0 items-center gap-x-3 gap-y-0.5 pr-17 text-xs leading-5 @4xl/projects:flex-wrap @4xl/projects:pr-0">
        {STATUS_BUTTONS.map(({ status, icon, text, title, className }) =>
          live.statuses[status] > 0 ? (
            <TitleTooltip key={status} title={title}>
              <ProjectCellButton
                data-project-status={status}
                className={className}
                aria-label={`${live.statuses[status]} ${text} in ${name}`}
                aria-pressed={shows === status}
                onClick={() => show(status)}
              >
                {icon}
                {live.statuses[status]}
                <span className="hidden @lg/projects:inline">{text}</span>
              </ProjectCellButton>
            </TitleTooltip>
          ) : null
        )}
        {jobs.length > 0 ? (
          <TitleTooltip
            title={jobs
              .map((job) => `${job.name}: ${job.agentTitle}`)
              .join("\n")}
          >
            <ProjectCellButton
              data-project-jobs
              aria-label={`${jobCountText(jobs.length)} in ${name}`}
              aria-pressed={shows === "live"}
              onClick={() => show("live")}
            >
              <span
                className={cn(
                  "mx-1 size-1.5 rounded-full bg-success",
                  jobs.some((job) => job.state === "input") &&
                    "animate-pulse bg-sky-500"
                )}
              />
              {jobs.length}
              <span className="hidden @lg/projects:inline">
                {jobs.length === 1 ? "job" : "jobs"}
              </span>
            </ProjectCellButton>
          </TitleTooltip>
        ) : null}
        <span className="hidden gap-x-3 @lg/projects:flex @lg/projects:empty:hidden">
          {serverLinks}
        </span>
      </div>

      <div className="col-span-2 min-w-0 pl-6 @4xl/projects:col-span-1 @4xl/projects:pl-0">
        {latest ? (
          <span className="flex min-w-0 items-baseline gap-2">
            <span className="truncate" title={latest.title}>
              {latest.title}
            </span>
            <SidebarAgentTime
              value={new Date(latest.time).toISOString()}
              className="shrink-0 text-xs text-muted-foreground"
            />
            <span className="shrink-0 text-xs text-muted-foreground @4xl/projects:hidden">
              {agentText}
            </span>
          </span>
        ) : loading ? (
          <span aria-hidden="true">&nbsp;</span>
        ) : (
          <span className="text-muted-foreground">No agents</span>
        )}
        {agentCount > 0 ? (
          <ProjectCellDetail>
            <span className="truncate">
              {[
                agentText,
                ...(worktrees > 0 ? [worktreeCountText(worktrees)] : []),
              ].join(" · ")}
            </span>
          </ProjectCellDetail>
        ) : null}
      </div>

      {columns.map(({ column, facts, loading: columnLoading }) => (
        <div
          key={column.feature}
          data-project-column={column.feature}
          className="col-span-2 min-h-5 min-w-0 pl-6 @4xl/projects:col-span-1 @4xl/projects:pl-0"
        >
          {missing ? null : project in facts ? (
            <column.Cell facts={facts[project]} openTab={openTab} />
          ) : columnLoading ? null : (
            <span className="text-muted-foreground">Not known</span>
          )}
        </div>
      ))}

      <div className="absolute top-0.5 right-1 z-1 flex items-center @4xl/projects:static @4xl/projects:col-start-[-2] @4xl/projects:row-start-1 @4xl/projects:-my-1.5 @4xl/projects:justify-end">
        {createAgent ? (
          <TitleTooltip title={`New agent in ${name}`}>
            <Button
              variant="ghost"
              size="icon"
              aria-label={`New agent in ${name}`}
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
              <ProjectMenuItems
                Item={DropdownMenuItem}
                project={project}
                store={source.store}
                actions={actions}
              >
                {menuTabs(DropdownMenuItem)}
              </ProjectMenuItems>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </div>
    </div>
  )

  return (
    <li className="border-b border-border/50 py-0.5">
      {hasActions ? (
        <ContextMenu>
          <ContextMenuTrigger render={row} />
          <ContextMenuContent className="w-48">
            <ProjectMenuItems
              Item={ContextMenuItem}
              project={project}
              store={source.store}
              actions={actions}
            >
              {menuTabs(ContextMenuItem)}
            </ProjectMenuItems>
          </ContextMenuContent>
        </ContextMenu>
      ) : (
        row
      )}
      <div id={contentId} hidden={!shows}>
        {shows ? (
          <ProjectDetails
            project={project}
            source={source}
            shows={shows}
            onShowAll={() => setOpenProject(rowId, "all")}
            agentCount={agentCount}
            archivedJobs={jobs.filter(
              (job) => !live.agentIds.includes(job.agentId)
            )}
            shown={shown}
            servers={serverLinks}
          >
            {createAgent ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => createAgent(project)}
              >
                <SquarePenIcon />
                New agent
              </Button>
            ) : null}
            {tabs.map((tab) => (
              <Button
                key={tab.title}
                variant="outline"
                size="sm"
                onClick={tab.open}
              >
                {tab.title}
              </Button>
            ))}
          </ProjectDetails>
        ) : null}
      </div>
    </li>
  )
}

const FILTER_TITLES: Record<AgentStatusFilter, string> = {
  waiting: "Agents that wait for you",
  working: "Agents that work",
  pending: "Agents that wait for subagents, jobs, timers or watches",
  done: "Finished agents that nobody has read",
  live: "Agents with running jobs",
}

/** The agents of an open row, with the rows and the actions of the sidebar. */
function ProjectDetails({
  project,
  source,
  shows,
  onShowAll,
  agentCount,
  archivedJobs,
  shown,
  servers,
  children,
}: {
  project: string
  source: SidebarAgentSource
  shows: AgentStatusFilter | "all"
  onShowAll: () => void
  agentCount: number
  /** Jobs of agents that are not in the list. */
  archivedJobs: Array<{ id: string }>
  shown: boolean
  /** The dev servers, for a window without the space for them in the row. */
  servers: Array<React.ReactNode>
  children: React.ReactNode
}) {
  const { machineId, store, agentActions, jobActions } = source
  const agentKeys = useSelector(
    store,
    (state) => {
      const keys = state.allAgentKeysByProject[project] ?? []
      if (shows === "all") return keys
      return keys.filter((key) => {
        const entry = state.allEntriesByKey.get(key)
        return entry ? agentMatchesStatusFilter(entry, shows) : false
      })
    },
    {
      compare: (left, right) =>
        left.length === right.length &&
        left.every((key, index) => key === right[index]),
    }
  )
  // The summary of another machine has only its newest agents.
  const more = shows === "all" && agentKeys.length === 0 && agentCount > 0
  return (
    <SidebarAgentJobsContext value={jobActions}>
      <div className="flex flex-col gap-2 py-2 pl-2">
        <p className="truncate px-2 text-xs text-muted-foreground @4xl/projects:hidden">
          {formatDisplayPath(project)}
        </p>
        {servers.length > 0 ? (
          <div className="flex flex-wrap gap-x-3 px-2 text-xs @lg/projects:hidden">
            {servers}
          </div>
        ) : null}
        {shows === "all" ? null : (
          <p className="flex items-center gap-2 px-2 text-xs text-muted-foreground">
            {FILTER_TITLES[shows]}
            <ProjectCellButton
              className="text-foreground underline"
              onClick={onShowAll}
            >
              Show all
            </ProjectCellButton>
          </p>
        )}
        {agentKeys.length > 0 ? (
          <div className="max-w-3xl text-sidebar-foreground">
            <ProjectAgentRows
              project={project}
              agentKeys={agentKeys}
              showAll={shows !== "all"}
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
        ) : more ? null : (
          <p className="px-2 text-muted-foreground">
            {shows === "all" ? "No agents." : "None now."}
          </p>
        )}
        {shows === "live" && archivedJobs.length > 0 && shown ? (
          <ProjectCellButton
            className="px-2 text-muted-foreground"
            onClick={() =>
              emitSmithEvent("smith:open-archived-agents", {
                project,
                jobs: true,
              })
            }
          >
            {jobCountText(archivedJobs.length)} of archived agents…
          </ProjectCellButton>
        ) : null}
        {more ? (
          <ProjectCellButton
            className="px-2 text-muted-foreground"
            onClick={() => openMachine(machineId)}
          >
            {agentCountText(agentCount)}. Open the machine to see them.
          </ProjectCellButton>
        ) : null}
        <div className="flex flex-wrap gap-2 px-2 empty:hidden">{children}</div>
      </div>
    </SidebarAgentJobsContext>
  )
}
