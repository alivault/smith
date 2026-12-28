import * as React from "react"

import { useQueries } from "@tanstack/react-query"

import { useSmithEvent } from "@/features/smith/agent/events"
import { buildRequestUrl, fetchJson } from "@/features/smith/app-shell-utils"
import {
  hasServerFeature,
  viewerContextIdForSummaries,
  type MachineInfo,
} from "@/features/smith/machine-store"
import type {
  ProjectsColumn,
  ProjectsColumnAnswer,
} from "@/features/smith/plugins/contract"
import {
  sameRepository,
  type ProjectOverview,
} from "@/features/smith/projects-page-model"
import type { SidebarAgentSource } from "@/features/smith/sidebar"
import { createSmithQueryClient } from "@/lib/smith/query-client"

/**
 * What the Projects page loads for the projects of all machines, next to the
 * live agents: the overview of Smith, and the facts of the columns that
 * plugins add. Each is one request for each machine. They load again while
 * the page shows and is visible: after a change of the agents, after a git
 * event of the shown machine, and else each 30 seconds.
 */

const OVERVIEW_FEATURE = "projects-overview"
const REFRESH_MS = 30_000
/** Some projects take longer than their answer: ask again. */
const PENDING_MS = 1000
/** One request for the changes of a moment. */
const CHANGE_DELAY_MS = 400

/**
 * One cache for the page, because it shows all machines. The keys have the
 * machine. It stays while another page shows, so the page opens with the
 * facts that it had.
 */
export const projectsQueryClient = createSmithQueryClient()

export type MachineProjects = {
  machine: MachineInfo
  source: SidebarAgentSource
  projects: Array<string>
  /** Absent while it loads, and always from an older server. */
  overviews: Record<string, ProjectOverview> | undefined
  overviewLoading: boolean
  columns: Array<{
    column: ProjectsColumn
    /** By project. A project without facts still loads. */
    facts: Record<string, unknown>
    loading: boolean
  }>
}

type ColumnRequest = { machineId: string; column: ProjectsColumn }

const overviewKey = (machineId: string, projects?: Array<string>) => [
  "smith",
  "projects-overview",
  machineId,
  ...(projects ? [projects] : []),
]

const columnKey = (
  { machineId, column }: ColumnRequest,
  projects?: Array<string>
) => [
  "smith",
  "projects-column",
  machineId,
  column.feature,
  ...(projects ? [projects] : []),
]

/** The new facts; a project that is still pending keeps its old ones. */
function withAnswer(
  before: ProjectsColumnAnswer | undefined,
  next: ProjectsColumnAnswer,
  asked: ReadonlyArray<string>
): ProjectsColumnAnswer {
  return {
    facts: { ...before?.facts, ...next.facts },
    pending: [
      ...(before?.pending ?? []).filter((project) => !asked.includes(project)),
      ...next.pending,
    ],
  }
}

function overviewOptions(machine: MachineInfo, projects: Array<string>) {
  return {
    queryKey: overviewKey(machine.id, projects),
    queryFn: async ({ signal }: { signal: AbortSignal }) => {
      const answer = await fetchJson<{
        projects: Record<string, ProjectOverview>
      }>(
        buildRequestUrl("/api/projects/overview", {
          machineId: machine.id,
          contextId: viewerContextIdForSummaries(),
          searchParams: { project: projects },
        }),
        { signal }
      )
      return answer.projects
    },
    enabled:
      machine.state === "online" &&
      projects.length > 0 &&
      hasServerFeature(machine.features, OVERVIEW_FEATURE),
    refetchInterval: REFRESH_MS,
    // After a new or a removed project, the others keep their facts.
    placeholderData: (previous: Record<string, ProjectOverview> | undefined) =>
      previous,
  }
}

function columnOptions(
  machine: MachineInfo,
  column: ProjectsColumn,
  projects: Array<string>
) {
  const request = { machineId: machine.id, column }
  const queryKey = columnKey(request, projects)
  return {
    queryKey,
    queryFn: async ({ signal }: { signal: AbortSignal }) => {
      const before =
        projectsQueryClient.getQueryData<ProjectsColumnAnswer>(queryKey)
      const next = await column.load({
        machineId: machine.id,
        viewerContextId: viewerContextIdForSummaries(),
        projects,
        fresh: false,
        signal,
      })
      return withAnswer(before, next, projects)
    },
    enabled: machine.state === "online" && projects.length > 0,
    refetchInterval: (query: {
      state: { data: ProjectsColumnAnswer | undefined }
    }) => (query.state.data?.pending.length ? PENDING_MS : REFRESH_MS),
    placeholderData: (previous: ProjectsColumnAnswer | undefined) => previous,
  }
}

export function useProjectsPageData(
  machines: Array<MachineInfo>,
  sources: Array<SidebarAgentSource>,
  columns: ReadonlyArray<ProjectsColumn>
): Array<MachineProjects> {
  const shown = sources.flatMap((source) => {
    const machine = machines.find((entry) => entry.id === source.machineId)
    return machine ? [{ machine, source, projects: source.allProjects }] : []
  })
  const requests = shown.flatMap(({ machine, projects }) =>
    columns
      .filter((column) => hasServerFeature(machine.features, column.feature))
      .map((column) => ({
        machine,
        machineId: machine.id,
        column,
        projects,
      }))
  )
  const overviews = useQueries(
    {
      queries: shown.map(({ machine, projects }) =>
        overviewOptions(machine, projects)
      ),
    },
    projectsQueryClient
  )
  const answers = useQueries(
    {
      queries: requests.map(({ machine, column, projects }) =>
        columnOptions(machine, column, projects)
      ),
    },
    projectsQueryClient
  )

  useRefreshOnAgentChange(shown.map(({ source }) => source))
  useRefreshOnRepositoryChange(requests)

  return shown.map(({ machine, source, projects }, index) => {
    const overview = overviews[index]
    return {
      machine,
      source,
      projects,
      overviews: overview?.data,
      overviewLoading: Boolean(overview?.isLoading),
      columns: requests.flatMap((request, at) =>
        request.machine === machine &&
        // Nothing to show: the page never read the machine, or cannot.
        (answers[at]?.data || answers[at]?.isLoading)
          ? [
              {
                column: request.column,
                facts: answers[at]?.data?.facts ?? {},
                loading: Boolean(
                  answers[at]?.isLoading || answers[at]?.data?.pending.length
                ),
              },
            ]
          : []
      ),
    }
  })
}

/** What the overview counts: the agents of the projects and their jobs. */
function countedAgents(source: SidebarAgentSource) {
  const { allEntriesByKey } = source.store.state
  return [...allEntriesByKey]
    .map(([key, entry]) =>
      [key, ...(entry.jobs ?? []).map((job) => `${job.id}:${job.state}`)].join()
    )
    .join("\n")
}

/** A new or archived agent, or a job that starts or ends. Draws nothing. */
function useRefreshOnAgentChange(sources: Array<SidebarAgentSource>) {
  // By machine. They stay while the sources change: the machine list is new
  // after each change of an agent.
  const countedRef = React.useRef(new Map<string, string>())
  const timersRef = React.useRef(new Map<string, number>())
  React.useEffect(() => {
    const check = (source: SidebarAgentSource) => {
      const { machineId } = source
      const now = countedAgents(source)
      const before = countedRef.current.get(machineId)
      countedRef.current.set(machineId, now)
      const timers = timersRef.current
      if (before === undefined || now === before || timers.has(machineId))
        return
      timers.set(
        machineId,
        window.setTimeout(() => {
          timers.delete(machineId)
          void projectsQueryClient.invalidateQueries({
            queryKey: overviewKey(machineId),
          })
        }, CHANGE_DELAY_MS)
      )
    }
    const subscriptions = sources.map((source) => {
      check(source)
      return source.store.subscribe(() => check(source))
    })
    return () => {
      for (const subscription of subscriptions) subscription.unsubscribe()
    }
  }, [sources])
  React.useEffect(() => {
    const timers = timersRef.current
    return () => {
      for (const timer of timers.values()) window.clearTimeout(timer)
      timers.clear()
    }
  }, [])
}

/** Reads the changed repository again, and not the others. */
function useRefreshOnRepositoryChange(
  requests: Array<ColumnRequest & { projects: Array<string> }>
) {
  const changedRef = React.useRef(new Map<string, Set<string>>())
  const timerRef = React.useRef<number>(undefined)
  const refresh = React.useEffectEvent(() => {
    timerRef.current = undefined
    const changed = changedRef.current
    changedRef.current = new Map()
    for (const request of requests) {
      const asked = [...(changed.get(request.machineId) ?? [])]
      if (asked.length === 0) continue
      void request.column
        .load({
          machineId: request.machineId,
          viewerContextId: viewerContextIdForSummaries(),
          projects: asked,
          fresh: true,
        })
        .then((next) =>
          projectsQueryClient.setQueryData<ProjectsColumnAnswer>(
            columnKey(request, request.projects),
            (before) => before && withAnswer(before, next, asked)
          )
        )
        // The next regular refresh tries again.
        .catch(() => undefined)
    }
  })
  useSmithEvent("smith:git-changed", ({ machineId, cwd, repositoryRoot }) => {
    const projects = requests
      .filter((request) => request.machineId === machineId)
      .flatMap((request) => request.projects)
      .filter((project) => sameRepository(project, repositoryRoot || cwd))
    if (projects.length === 0) return
    const changed = changedRef.current.get(machineId) ?? new Set()
    for (const project of projects) changed.add(project)
    changedRef.current.set(machineId, changed)
    timerRef.current ??= window.setTimeout(refresh, CHANGE_DELAY_MS)
  })
  React.useEffect(
    () => () => {
      window.clearTimeout(timerRef.current)
      timerRef.current = undefined
    },
    []
  )
}
