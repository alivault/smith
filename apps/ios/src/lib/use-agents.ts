/**
 * The agent list, grouped by project like the web sidebar. The project
 * order comes from the shared sidebar state (`/api/sidebar-state`), then
 * the other projects. An `agents` event on the event stream tells which
 * projects changed (their revision); the hook fetches only those.
 */
import {
  createContext,
  createElement,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react"
import { AppState } from "react-native"

import { apiGet, buildUrl } from "./api"
import { contextIds, useServer } from "./server"
import { openEventStream, type EventStream } from "./sse"
import type { AgentsEvent, ProjectIndex } from "./types"

type SidebarState = { projects?: string[]; pinnedAgentKeys?: string[] }

export type AgentsData = {
  projects: string[]
  indexes: Record<string, ProjectIndex>
  pinnedKeys: string[]
}

function useAgentsSource() {
  const { server, installId } = useServer()
  const [data, setData] = useState<AgentsData>({
    projects: [],
    indexes: {},
    pinnedKeys: [],
  })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string>()
  const [connected, setConnected] = useState(false)
  const revisions = useRef<Record<string, string>>({})
  const order = useRef<string[]>([])
  const streamRef = useRef<EventStream | undefined>(undefined)

  const fetchIndexes = useCallback(
    async (projects: string[]) => {
      if (!server || projects.length === 0) return {}
      const result = await apiGet<{
        projectIndexes: Record<string, ProjectIndex>
      }>(server, "/api/project-agents-indexes", { project: projects })
      for (const [project, index] of Object.entries(result.projectIndexes))
        revisions.current[project] = index.revision
      return result.projectIndexes
    },
    [server]
  )

  const applyProjects = useCallback(
    async (allProjects: string[], changed: string[]) => {
      const sidebar = await apiGet<SidebarState>(
        server,
        "/api/sidebar-state"
      ).catch(() => ({}) as SidebarState)
      const stored = (sidebar.projects ?? []).filter((project) =>
        allProjects.includes(project)
      )
      const projects = [
        ...stored,
        ...allProjects.filter((project) => !stored.includes(project)),
      ]
      order.current = projects
      const fetched = await fetchIndexes(changed)
      setData((previous) => {
        const indexes: Record<string, ProjectIndex> = {}
        for (const project of projects) {
          const index = fetched[project] ?? previous.indexes[project]
          if (index) indexes[project] = index
        }
        return {
          projects,
          indexes,
          pinnedKeys: sidebar.pinnedAgentKeys ?? previous.pinnedKeys,
        }
      })
      setError(undefined)
    },
    [server, fetchIndexes]
  )

  const onAgentsEvent = useCallback(
    (event: AgentsEvent) => {
      const states = event.projectStates ?? []
      const all = event.projects ?? states.map((state) => state.path)
      const changed = states
        .filter((state) => revisions.current[state.path] !== state.revision)
        .map((state) => state.path)
      void applyProjects(all, changed)
        .catch((reason: unknown) =>
          setError(reason instanceof Error ? reason.message : String(reason))
        )
        .finally(() => setLoading(false))
    },
    [applyProjects]
  )

  useEffect(() => {
    if (!server || !installId) {
      setData({ projects: [], indexes: {}, pinnedKeys: [] })
      return
    }
    setLoading(true)
    const context = contextIds(installId).list
    revisions.current = {}
    const stream = openEventStream({
      url: () => buildUrl(server, "/events", { context }),
      onStatus: (status) => {
        setConnected(status === "open")
        if (status === "closed") setLoading(false)
      },
      onEvent: (data) => {
        const event = data as { type?: string }
        if (event.type === "agents") onAgentsEvent(event as AgentsEvent)
      },
    })
    streamRef.current = stream
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") stream.restart()
    })
    return () => {
      subscription.remove()
      stream.close()
      streamRef.current = undefined
    }
  }, [server, installId, onAgentsEvent])

  /** Fetch every project again (pull to refresh). */
  const refresh = useCallback(async () => {
    try {
      const indexes = await fetchIndexes(order.current)
      setData((previous) => ({
        ...previous,
        indexes: { ...previous.indexes, ...indexes },
      }))
      setError(undefined)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    }
    streamRef.current?.restart()
  }, [fetchIndexes])

  return { data, loading, error, connected, refresh }
}

type AgentsValue = ReturnType<typeof useAgentsSource>

const AgentsContext = createContext<AgentsValue | undefined>(undefined)

/** One live agent list for all screens. */
export function AgentsProvider({ children }: { children: ReactNode }) {
  const value = useAgentsSource()
  return createElement(AgentsContext.Provider, { value }, children)
}

export function useAgents() {
  const value = useContext(AgentsContext)
  if (!value) throw new Error("useAgents needs an AgentsProvider")
  return value
}
