/**
 * The agent list, grouped by project like the web sidebar, and the shared
 * sidebar state (`/api/sidebar-state`: the projects, the pins, and the
 * collapsed projects) that all devices of a Smith use.
 *
 * - An `agents` event on the event stream tells which projects changed
 *   (their revision); the hook fetches only those.
 * - A `sidebar_state` event tells that another device changed the shared
 *   state.
 * - The projects: as on the web, the stored list when the server has one,
 *   else the projects of the agents.
 */
import {
  createContext,
  createElement,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react"
import { AppState } from "react-native"

import { agentKey } from "./agent-list"
import { apiGet, apiPost, buildUrl } from "./api"
import { contextIds, useServer } from "./server"
import { openEventStream, type EventStream } from "./sse"
import type { AgentSummary, AgentsEvent, ProjectIndex } from "./types"

export type SidebarState = {
  projects: string[]
  pinnedAgentKeys: string[]
  collapsedProjects: Record<string, true>
  initialized: boolean
}

const EMPTY_SIDEBAR: SidebarState = {
  projects: [],
  pinnedAgentKeys: [],
  collapsedProjects: {},
  initialized: false,
}

export type AgentsData = {
  /** The projects in sidebar order. */
  projects: string[]
  indexes: Record<string, ProjectIndex>
  pinnedKeys: string[]
  collapsed: Record<string, true>
  /** The projects that the server has agents in. */
  serverProjects: string[]
}

/** A random ID, so this device skips the echo of its own changes. */
const CLIENT_ID = `ios-${Math.random().toString(36).slice(2, 10)}`

function visibleProjects(sidebar: SidebarState, serverProjects: string[]) {
  if (sidebar.initialized) return sidebar.projects
  return [
    ...sidebar.projects,
    ...serverProjects.filter((project) => !sidebar.projects.includes(project)),
  ]
}

function useAgentsSource() {
  const { server, installId } = useServer()
  const [indexes, setIndexes] = useState<Record<string, ProjectIndex>>({})
  const [sidebar, setSidebar] = useState<SidebarState>(EMPTY_SIDEBAR)
  const [serverProjects, setServerProjects] = useState<string[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string>()
  const [connected, setConnected] = useState(false)
  const revisions = useRef<Record<string, string>>({})
  const sidebarRef = useRef(sidebar)
  sidebarRef.current = sidebar
  const serverProjectsRef = useRef(serverProjects)
  serverProjectsRef.current = serverProjects
  const streamRef = useRef<EventStream | undefined>(undefined)

  const fetchIndexes = useCallback(
    async (projects: string[]) => {
      if (!server || projects.length === 0) return
      const result = await apiGet<{
        projectIndexes: Record<string, ProjectIndex>
      }>(server, "/api/project-agents-indexes", { project: projects })
      for (const [project, index] of Object.entries(result.projectIndexes))
        revisions.current[project] = index.revision
      setIndexes((previous) => ({ ...previous, ...result.projectIndexes }))
    },
    [server]
  )

  const loadSidebar = useCallback(async () => {
    const state = await apiGet<Partial<SidebarState>>(
      server,
      "/api/sidebar-state"
    )
    const next = { ...EMPTY_SIDEBAR, ...state }
    setSidebar(next)
    return next
  }, [server])

  const onAgentsEvent = useCallback(
    (event: AgentsEvent) => {
      const states = event.projectStates ?? []
      const all = event.projects ?? states.map((state) => state.path)
      setServerProjects(all)
      void (async () => {
        const state = await loadSidebar().catch(() => sidebarRef.current)
        const shown = new Set([...visibleProjects(state, all), ...all])
        const changed = [...shown].filter(
          (project) =>
            revisions.current[project] === undefined ||
            states.some(
              (entry) =>
                entry.path === project &&
                entry.revision !== revisions.current[project]
            )
        )
        await fetchIndexes(changed)
        setError(undefined)
      })()
        .catch((reason: unknown) =>
          setError(reason instanceof Error ? reason.message : String(reason))
        )
        .finally(() => setLoading(false))
    },
    [fetchIndexes, loadSidebar]
  )

  useEffect(() => {
    // A new server or machine: drop the last one's list.
    setIndexes({})
    setSidebar(EMPTY_SIDEBAR)
    setServerProjects([])
    if (!server || !installId) return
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
        const event = data as { type?: string; clientId?: string }
        if (event.type === "agents") onAgentsEvent(event as AgentsEvent)
        if (event.type === "sidebar_state" && event.clientId !== CLIENT_ID) {
          const state = event as unknown as Partial<SidebarState>
          setSidebar((previous) => ({ ...previous, ...state }))
        }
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
      const state = await loadSidebar()
      await fetchIndexes([
        ...new Set([
          ...visibleProjects(state, serverProjectsRef.current),
          ...serverProjectsRef.current,
        ]),
      ])
      setError(undefined)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    }
    streamRef.current?.restart()
  }, [fetchIndexes, loadSidebar])

  /** Change the shared state: now on this device, then on the server. */
  const updateSidebar = useCallback(
    async (change: Partial<Omit<SidebarState, "initialized">>) => {
      const previous = sidebarRef.current
      // The first change stores the list that this device shows.
      const base = previous.initialized
        ? {}
        : { projects: visibleProjects(previous, serverProjectsRef.current) }
      const next = { ...previous, ...base, ...change, initialized: true }
      setSidebar(next)
      try {
        const saved = await apiPost<Partial<SidebarState>>(
          server,
          "/api/sidebar-state",
          { ...base, ...change, clientId: CLIENT_ID }
        )
        setSidebar((current) => ({ ...current, ...saved }))
      } catch (reason) {
        setSidebar(previous)
        throw reason
      }
    },
    [server]
  )

  const data = useMemo<AgentsData>(
    () => ({
      projects: visibleProjects(sidebar, serverProjects),
      indexes,
      pinnedKeys: sidebar.pinnedAgentKeys,
      collapsed: sidebar.collapsedProjects,
      serverProjects,
    }),
    [sidebar, serverProjects, indexes]
  )

  const allAgents = useMemo(() => {
    const seen = new Set<string>()
    const agents: AgentSummary[] = []
    for (const index of Object.values(indexes))
      for (const agent of index.agents)
        if (!seen.has(agent.id)) {
          seen.add(agent.id)
          agents.push(agent)
        }
    return agents
  }, [indexes])

  const actions = useMemo(
    () => ({
      togglePin: (agent: AgentSummary) => {
        const key = agentKey(agent)
        const keys = sidebarRef.current.pinnedAgentKeys
        return updateSidebar({
          pinnedAgentKeys: keys.includes(key)
            ? keys.filter((entry) => entry !== key)
            : [...keys, key],
        })
      },
      setCollapsed: (project: string, collapsed: boolean) => {
        const next = { ...sidebarRef.current.collapsedProjects }
        if (collapsed) next[project] = true
        else delete next[project]
        return updateSidebar({ collapsedProjects: next })
      },
      /** Resolve a folder on the Mac and add it to the sidebar. */
      addProject: async (path: string) => {
        const resolved = await apiPost<{ path: string }>(
          server,
          "/api/directory/resolve",
          { path }
        )
        const projects = visibleProjects(
          sidebarRef.current,
          serverProjectsRef.current
        )
        if (!projects.includes(resolved.path))
          await updateSidebar({ projects: [...projects, resolved.path] })
        await fetchIndexes([resolved.path])
        return resolved.path
      },
      removeProject: (project: string) => {
        const projects = visibleProjects(
          sidebarRef.current,
          serverProjectsRef.current
        ).filter((entry) => entry !== project)
        const collapsed = { ...sidebarRef.current.collapsedProjects }
        delete collapsed[project]
        return updateSidebar({ projects, collapsedProjects: collapsed })
      },
      moveProject: (project: string, offset: number) => {
        const projects = [
          ...visibleProjects(sidebarRef.current, serverProjectsRef.current),
        ]
        const from = projects.indexOf(project)
        const to = from + offset
        if (from < 0 || to < 0 || to >= projects.length) return
        projects.splice(from, 1)
        projects.splice(to, 0, project)
        return updateSidebar({ projects })
      },
      /** The projects in a new order (the reorder sheet). */
      setProjectOrder: (projects: string[]) => updateSidebar({ projects }),
      /** The pins in a new order (the reorder sheet). */
      setPinOrder: (pinnedAgentKeys: string[]) =>
        updateSidebar({ pinnedAgentKeys }),
      /** Show the project of an agent that this device made. */
      ensureProject: async (project: string) => {
        const projects = visibleProjects(
          sidebarRef.current,
          serverProjectsRef.current
        )
        if (!projects.includes(project))
          await updateSidebar({ projects: [project, ...projects] })
      },
      rename: (agent: AgentSummary, name: string) =>
        apiPost(server, "/api/agent/rename", { path: agent.path, name }),
      archive: (agents: AgentSummary[], removeWorktree = false) =>
        apiPost(server, "/api/agents/delete", {
          paths: agents.map((agent) => agent.path),
          ...(removeWorktree ? { removeWorktree: true } : {}),
        }),
      setUnread: (agent: AgentSummary, unread: boolean) =>
        apiPost(server, "/api/agent/read-state", { path: agent.path, unread }),
      move: (agent: AgentSummary, cwd: string) =>
        apiPost(server, "/api/agent/move", { path: agent.path, cwd }),
      cleanup: (project: string, olderThanMs: number, dryRun: boolean) =>
        apiPost<{ deletedAgentIds: string[]; matchingAgents?: unknown[] }>(
          server,
          "/api/project-agents/cleanup",
          { project, olderThanMs, dryRun }
        ),
    }),
    [server, updateSidebar, fetchIndexes]
  )

  return {
    data,
    allAgents,
    loading,
    error,
    connected,
    refresh,
    actions,
  }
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
