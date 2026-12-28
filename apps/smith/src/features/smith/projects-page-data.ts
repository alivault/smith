import * as React from "react"

import { useQueries } from "@tanstack/react-query"

import { useSmithEvent } from "@/features/smith/agent/events"
import {
  hasServerFeature,
  viewerContextIdForSummaries,
  type MachineInfo,
} from "@/features/smith/machine-store"
import type {
  ProjectsColumn,
  ProjectsColumnAnswer,
} from "@/features/smith/plugins/contract"
import { sameRepository } from "@/features/smith/projects-page-model"
import type { SidebarAgentSource } from "@/features/smith/sidebar"
import { createSmithQueryClient } from "@/lib/smith/query-client"

/**
 * What the Projects page loads for the projects of all machines, next to the
 * live agents: the facts that plugins add, one request for each machine. They
 * load again while the page shows and is visible: after a git event of the
 * shown machine, and else each 30 seconds.
 */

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
  columns: Array<{
    column: ProjectsColumn
    /** By project. A project without facts still loads. */
    facts: Record<string, unknown>
  }>
}

type ColumnRequest = { machineId: string; column: ProjectsColumn }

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
  const answers = useQueries(
    {
      queries: requests.map(({ machine, column, projects }) =>
        columnOptions(machine, column, projects)
      ),
    },
    projectsQueryClient
  )

  useRefreshOnRepositoryChange(requests)

  return shown.map(({ machine, source, projects }) => ({
    machine,
    source,
    projects,
    columns: requests.flatMap((request, at) =>
      request.machine === machine
        ? [{ column: request.column, facts: answers[at]?.data?.facts ?? {} }]
        : []
    ),
  }))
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
