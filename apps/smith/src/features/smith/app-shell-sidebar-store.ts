import * as React from "react"

import { buildRequestUrl, fetchJson } from "@/features/smith/app-shell-utils"
import {
  applyStoreAction,
  createSmithStore,
  useSelector,
  type SmithStore,
} from "@/features/smith/tanstack-store-utils"
import type { ProjectState } from "@/lib/smith"
import { normalizeStoredProjectList, agentListEntryKey } from "@/lib/smith"
import type {
  ProjectAgentsIndexSnapshot,
  ProjectAgentsIndexesResponse,
  AgentListEntry,
  AgentStatusEvent,
  AgentsEvent,
} from "@/lib/smith/api"
import { createBatch } from "@/lib/smith/batch"
import {
  applyListUpdate,
  sameEntries,
  type TrackedAgents,
} from "@/lib/smith/list-changes"
import { isInShownMachineShell } from "@/lib/smith/machine-context"
import {
  NO_PROJECT,
  withShownFolder,
  withShownFolders,
} from "@/lib/smith/no-project"

export type ProjectAgentsIndexData = ProjectAgentsIndexSnapshot
type ProjectAgentsIndexesData = Extract<
  ProjectAgentsIndexesResponse,
  { ok: true }
>

export type TrackedProjectAgents = Map<string, TrackedAgents<AgentListEntry>>

export function trackProjectIndexes(
  tracked: TrackedProjectAgents,
  indexes: Record<string, ProjectAgentsIndexData>
) {
  for (const [project, { agents, cursor }] of Object.entries(indexes))
    if (cursor)
      tracked.set(
        project,
        applyListUpdate(tracked.get(project), { agents, cursor })
      )
}

type AppShellSidebarSnapshot = {
  baseSidebarProjects: Array<string>
  indexedProjects: Array<string>
  projectStateByPath: Map<string, ProjectState>
  projectIndexes: Record<string, Array<AgentListEntry>>
  sidebarAgents: Array<AgentListEntry>
  pinnedSidebarAgents: Array<AgentListEntry>
  selectedSidebarAgents: Array<AgentListEntry>
  sidebarAgentEntriesByKey: Map<string, AgentListEntry>
}

type AppShellSidebarState = {
  agentsEvent: AgentsEvent | null
  activeSidebarAgentId: string
  activeSidebarAgentKey: string
  activeSidebarAgentPath: string
  sidebarProjects: Array<string>
  initialSidebarBootstrapProjects: Array<string>
  projectIndexDataByPath: Record<string, ProjectAgentsIndexData>
  projectIndexLoading: Record<string, boolean>
  sidebarAgentStatusByKey: SidebarAgentStatusMap
  sidebarDeferredProjectLoadingReady: boolean
  pinnedSidebarAgentKeys: Array<string>
  selectedSidebarAgentKeys: Array<string>
  sidebarAgentSelectionAnchor: string
}

type AppShellSidebarDerived = AppShellSidebarSnapshot & {
  sidebarProjectIndexes: Record<string, Array<AgentListEntry>>
  workspaceVersion: string
}

export type AppShellSidebarStoreSnapshot = {
  state: AppShellSidebarState
  derived: AppShellSidebarDerived
  revision: number
}

type AppShellSidebarStateUpdate =
  | Partial<AppShellSidebarState>
  | ((
      current: AppShellSidebarState
    ) => Partial<AppShellSidebarState> | AppShellSidebarState)

export type AppShellSidebarStore = SmithStore<AppShellSidebarStoreSnapshot> & {
  getWorkspaceSnapshot: () => AppShellSidebarSnapshot
  getWorkspaceVersion: () => string
  setSidebarState: (update: AppShellSidebarStateUpdate) => void
  setAgentsEvent: React.Dispatch<React.SetStateAction<AgentsEvent | null>>
  setSidebarProjects: React.Dispatch<React.SetStateAction<Array<string>>>
  setProjectIndexDataByPath: React.Dispatch<
    React.SetStateAction<Record<string, ProjectAgentsIndexData>>
  >
  setProjectIndexLoading: React.Dispatch<
    React.SetStateAction<Record<string, boolean>>
  >
  setSidebarAgentStatusByKey: React.Dispatch<
    React.SetStateAction<SidebarAgentStatusMap>
  >
  hearAgentStatus: (event: AgentStatusEvent) => void
  setSidebarDeferredProjectLoadingReady: React.Dispatch<
    React.SetStateAction<boolean>
  >
  setPinnedSidebarAgentKeys: React.Dispatch<React.SetStateAction<Array<string>>>
  setSelectedSidebarAgentKeys: React.Dispatch<
    React.SetStateAction<Array<string>>
  >
  setSidebarAgentSelectionAnchor: React.Dispatch<React.SetStateAction<string>>
}

function sameStringArray(left: Array<string>, right: Array<string>) {
  if (left.length !== right.length) return false

  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) return false
  }

  return true
}

function sameReferenceArray<T>(left: Array<T>, right: Array<T>) {
  if (left.length !== right.length) return false

  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) return false
  }

  return true
}

export async function fetchProjectAgentsIndexes({
  tracked,
  ...options
}: {
  machineId: string
  viewerContextId: string
  projects: Array<string>
  tracked: TrackedProjectAgents
}): Promise<Record<string, ProjectAgentsIndexData>> {
  const projects = [...new Set(options.projects)]
  if (projects.length === 0) return {}

  const response = await fetchJson<ProjectAgentsIndexesData>(
    buildRequestUrl("/api/project-agents-indexes", {
      machineId: options.machineId,
      contextId: options.viewerContextId,
      searchParams: {
        project: projects,
        since: projects.map((project) => tracked.get(project)?.cursor ?? ""),
      },
    })
  )
  if (!response.lists) return withShownFolders(response.projectIndexes)
  return Object.fromEntries(
    Object.entries(response.lists).map(([project, update]) => {
      const list = applyListUpdate(
        tracked.get(project),
        "agents" in update
          ? { ...update, agents: update.agents.map(withShownFolder) }
          : { ...update, changed: update.changed.map(withShownFolder) }
      )
      tracked.set(project, list)
      const { totalCount, revision } = update
      return [project, { project, totalCount, revision, ...list }]
    })
  )
}

function sameIndexData(
  left: ProjectAgentsIndexData | undefined,
  right: ProjectAgentsIndexData | undefined
) {
  return (
    left === right ||
    (left !== undefined &&
      right !== undefined &&
      left.totalCount === right.totalCount &&
      left.revision === right.revision &&
      sameEntries(left.agents, right.agents))
  )
}

export function mergeProjectIndexData(
  current: Record<string, ProjectAgentsIndexData>,
  next: Record<string, ProjectAgentsIndexData>
) {
  let changed = false
  const merged = { ...current }

  for (const [project, payload] of Object.entries(next)) {
    if (sameIndexData(current[project], payload)) continue

    merged[project] = payload
    changed = true
  }

  return changed ? merged : current
}

export function sameProjectIndexDataRecord(
  left: Record<string, ProjectAgentsIndexData>,
  right: Record<string, ProjectAgentsIndexData>
) {
  const leftKeys = Object.keys(left).sort()
  const rightKeys = Object.keys(right).sort()
  if (!sameStringArray(leftKeys, rightKeys)) return false

  for (const key of leftKeys) {
    if (!sameIndexData(left[key], right[key])) return false
  }

  return true
}

export function updateProjectIndexLoadingState(
  current: Record<string, boolean>,
  projects: Array<string>,
  loading: boolean
) {
  let changed = false
  const next = { ...current }

  for (const project of projects) {
    if (Boolean(current[project]) === loading) continue
    next[project] = loading
    changed = true
  }

  return changed ? next : current
}

function normalizeOptimisticSidebarPreview(value: string) {
  const text = value.replace(/\s+/g, " ").trim()
  if (!text) return ""
  if (text.length <= 240) return text
  return `${text.slice(0, 239).trimEnd()}…`
}

function sidebarEntryMatchesIdentity(
  entry: AgentListEntry,
  identity: { agentId?: string; agentPath?: string }
) {
  const agentId = identity.agentId?.trim() || ""
  const agentPath = identity.agentPath?.trim() || ""

  return Boolean(
    (agentPath && entry.path === agentPath) || (agentId && entry.id === agentId)
  )
}

export function upsertOptimisticSidebarAgentEntry(
  current: Record<string, ProjectAgentsIndexData>,
  entry: AgentListEntry & { cwd: string; id: string }
) {
  const project = entry.cwd.trim()
  const optimisticId = entry.id.trim()
  if (!project || !optimisticId) return current

  const currentSnapshot = current[project]
  const currentAgents = currentSnapshot?.agents || []
  const existingEntry = currentAgents.find((agent) => agent.id === optimisticId)
  const nextEntry = {
    ...existingEntry,
    ...entry,
    id: optimisticId,
    cwd: project,
    optimistic: true,
  } satisfies AgentListEntry
  const nextAgents = [
    nextEntry,
    ...currentAgents.filter((agent) => agent.id !== optimisticId),
  ]
  const totalCountBaseline = Math.max(
    currentSnapshot?.totalCount ?? 0,
    currentAgents.length
  )

  return {
    ...current,
    [project]: {
      project,
      totalCount: existingEntry ? totalCountBaseline : totalCountBaseline + 1,
      revision: `optimistic:${optimisticId}:${
        currentSnapshot?.revision || "initial"
      }:${entry.modified || ""}`,
      agents: nextAgents,
    },
  }
}

export function updateOptimisticSidebarAgentPreviewEntry(
  current: Record<string, ProjectAgentsIndexData>,
  options: {
    agentId?: string
    agentPath?: string
    preview: string
    modified: string
  }
) {
  const preview = normalizeOptimisticSidebarPreview(options.preview)
  if (!preview) return current

  let changed = false
  const next: Record<string, ProjectAgentsIndexData> = { ...current }

  for (const [project, snapshot] of Object.entries(current)) {
    const updatedEntries: Array<AgentListEntry> = []
    let agentsChanged = false

    const agents = snapshot.agents.map((entry) => {
      if (!sidebarEntryMatchesIdentity(entry, options)) return entry

      const nextEntry = {
        ...entry,
        modified: options.modified,
        lastUserMessageAt: options.modified,
        lastMessageAt: options.modified,
        lastMessagePreview: preview,
        streaming: true,
        unread: false,
      } satisfies AgentListEntry

      updatedEntries.push(nextEntry)
      agentsChanged ||= nextEntry !== entry
      return nextEntry
    })

    if (!agentsChanged) continue

    const updatedKeys = new Set(updatedEntries.map(agentListEntryKey))
    next[project] = {
      ...snapshot,
      revision: `optimistic-preview:${options.modified}:${snapshot.revision}`,
      agents: [
        ...updatedEntries,
        ...agents.filter((entry) => !updatedKeys.has(agentListEntryKey(entry))),
      ],
    }
    changed = true
  }

  return changed ? next : current
}

export function removeOptimisticSidebarAgentEntry(
  current: Record<string, ProjectAgentsIndexData>,
  optimisticId: string | undefined
) {
  const targetId = optimisticId?.trim() || ""
  if (!targetId) return current

  let changed = false
  const next: Record<string, ProjectAgentsIndexData> = { ...current }

  for (const [project, snapshot] of Object.entries(current)) {
    const nextAgents = snapshot.agents.filter((entry) => entry.id !== targetId)
    if (nextAgents.length === snapshot.agents.length) continue

    changed = true
    next[project] = {
      ...snapshot,
      totalCount: Math.max(0, snapshot.totalCount - 1),
      revision: `remove-optimistic:${targetId}:${snapshot.revision}`,
      agents: nextAgents,
    }
  }

  return changed ? next : current
}

export function bindOptimisticSidebarAgentEntries(
  current: Record<string, ProjectAgentsIndexData>,
  agent: { cwd?: string; agentId?: string; agentPath?: string }
) {
  const project = agent.cwd?.trim() || ""
  const agentId = agent.agentId?.trim() || ""
  const agentPath = agent.agentPath?.trim() || ""
  const snapshot = project ? current[project] : undefined
  if (!snapshot || !agentId) return current

  const pending = snapshot.agents.filter(
    (entry) => isOptimisticSidebarAgentEntry(entry) && !entry.path
  )
  if (pending.length === 0) return current

  const listed = snapshot.agents.some(
    (entry) =>
      !isOptimisticSidebarAgentEntry(entry) &&
      (entry.id === agentId || (agentPath && entry.path === agentPath))
  )
  const [first] = pending
  const agents = snapshot.agents.flatMap((entry) => {
    if (!pending.includes(entry)) return [entry]
    if (listed || entry !== first) return []
    return [
      {
        ...entry,
        id: agentId,
        ...(agentPath ? { path: agentPath } : {}),
        optimistic: true,
      } satisfies AgentListEntry,
    ]
  })
  const removed = snapshot.agents.length - agents.length

  return {
    ...current,
    [project]: {
      ...snapshot,
      totalCount: Math.max(0, snapshot.totalCount - removed),
      revision: `bind-optimistic:${agentId}:${snapshot.revision}`,
      agents,
    },
  }
}

export function bindOptimisticSidebarAgentEntryById(
  current: Record<string, ProjectAgentsIndexData>,
  optimisticId: string | undefined,
  agent: { agentId?: string; agentPath?: string }
) {
  const targetId = optimisticId?.trim() || ""
  const agentId = agent.agentId?.trim() || ""
  const agentPath = agent.agentPath?.trim() || ""
  if (!targetId || !agentId || targetId === agentId) return current

  let changed = false
  const next: Record<string, ProjectAgentsIndexData> = { ...current }

  for (const [project, snapshot] of Object.entries(current)) {
    const placeholder = snapshot.agents.find(
      (entry) => entry.id === targetId && isOptimisticSidebarAgentEntry(entry)
    )
    if (!placeholder) continue

    const listed = snapshot.agents.some(
      (entry) =>
        entry !== placeholder &&
        (entry.id === agentId || (agentPath && entry.path === agentPath))
    )
    const agents = snapshot.agents.flatMap((entry) => {
      if (entry !== placeholder) return [entry]
      if (listed) return []
      return [
        {
          ...entry,
          id: agentId,
          ...(agentPath ? { path: agentPath } : {}),
          optimistic: true,
        } satisfies AgentListEntry,
      ]
    })

    changed = true
    next[project] = {
      ...snapshot,
      totalCount: listed
        ? Math.max(0, snapshot.totalCount - 1)
        : snapshot.totalCount,
      revision: `bind-optimistic:${agentId}:${snapshot.revision}`,
      agents,
    }
  }

  return changed ? next : current
}

export function isOptimisticSidebarAgentEntry(entry: AgentListEntry) {
  return Boolean(
    entry.optimistic || (entry.id?.startsWith("optimistic:") && !entry.path)
  )
}

export function mergeProjectIndexDataPreservingOptimistic(
  current: Record<string, ProjectAgentsIndexData>,
  next: Record<string, ProjectAgentsIndexData>
) {
  let merged = mergeProjectIndexData(current, next)

  for (const [project, snapshot] of Object.entries(current)) {
    const optimisticAgents = snapshot.agents.filter(
      isOptimisticSidebarAgentEntry
    )
    if (optimisticAgents.length === 0) continue

    const targetSnapshot = merged[project]
    if (!targetSnapshot) continue

    const targetIds = new Set(
      targetSnapshot.agents.flatMap((entry) => (entry.id ? [entry.id] : []))
    )
    const missingOptimisticAgents = optimisticAgents.filter(
      (entry) => entry.id && !targetIds.has(entry.id)
    )
    if (missingOptimisticAgents.length === 0) continue

    merged = {
      ...merged,
      [project]: {
        ...targetSnapshot,
        totalCount: targetSnapshot.totalCount + missingOptimisticAgents.length,
        revision: `preserve-optimistic:${targetSnapshot.revision}`,
        agents: [...missingOptimisticAgents, ...targetSnapshot.agents],
      },
    }
  }

  return merged
}

export function sameAgentEntryRecord(
  left: Record<string, Array<AgentListEntry>>,
  right: Record<string, Array<AgentListEntry>>
) {
  const leftKeys = Object.keys(left)
  const rightKeys = Object.keys(right)
  if (!sameStringArray(leftKeys.sort(), rightKeys.sort())) return false

  for (const key of leftKeys) {
    if (!sameReferenceArray(left[key] || [], right[key] || [])) return false
  }

  return true
}

export function getRenderedSidebarAgentKeys(machineId: string) {
  if (typeof document === "undefined") return []

  return Array.from(
    document.querySelectorAll<HTMLElement>("[data-sidebar-agent-item]")
  ).flatMap((element) => {
    if (!isInShownMachineShell(element)) return []
    if (element.dataset.agentMachine !== machineId) return []
    const key = element.dataset.agentKey?.trim() || ""
    return key.length > 0 ? [key] : []
  })
}

export function clearUnreadForActiveSidebarAgent(
  current: Record<string, ProjectAgentsIndexData>,
  activeAgent: {
    agentId?: string
    agentPath?: string
  }
) {
  const activeAgentId = activeAgent.agentId?.trim() || ""
  const activeAgentPath = activeAgent.agentPath?.trim() || ""
  if (!activeAgentId && !activeAgentPath) {
    return current
  }

  let changed = false
  const next: Record<string, ProjectAgentsIndexData> = { ...current }

  for (const [project, snapshot] of Object.entries(current)) {
    let agentsChanged = false
    const agents = snapshot.agents.map((entry) => {
      const matchesActiveAgent =
        (activeAgentId && entry.id === activeAgentId) ||
        (activeAgentPath && entry.path === activeAgentPath)
      if (!matchesActiveAgent || !entry.unread) {
        return entry
      }

      agentsChanged = true
      changed = true
      return {
        ...entry,
        unread: false,
      }
    })

    if (agentsChanged) {
      next[project] = {
        ...snapshot,
        agents,
      }
    }
  }

  return changed ? next : current
}

type SidebarAgentStatus = Omit<AgentStatusEvent, "type">
type SidebarAgentStatusMap = Record<string, SidebarAgentStatus>

function sidebarAgentStatusKeys(status: SidebarAgentStatus) {
  const keys: Array<string> = []
  const agentPath = status.agentPath?.trim() || ""
  const agentId = status.agentId?.trim() || ""
  const agentKey = status.agentKey?.trim() || ""

  if (agentPath) keys.push(`path:${agentPath}`)
  if (agentId) keys.push(`id:${agentId}`)
  if (agentKey) keys.push(`key:${agentKey}`)

  return keys
}

function sameSidebarAgentStatus(
  left: SidebarAgentStatus | undefined,
  right: SidebarAgentStatus
) {
  return (
    left?.agentKey === right.agentKey &&
    left?.agentId === right.agentId &&
    left?.agentPath === right.agentPath &&
    left?.streaming === right.streaming &&
    left?.unread === right.unread &&
    left?.needsInput === right.needsInput &&
    left?.question === right.question &&
    left?.lastMessageAt === right.lastMessageAt &&
    left?.lastMessagePreview === right.lastMessagePreview &&
    left?.turnStartedAt === right.turnStartedAt &&
    left?.waiting === right.waiting &&
    left?.jobs === right.jobs
  )
}

export function mergeSidebarAgentStatusMap(
  current: SidebarAgentStatusMap,
  event: AgentStatusEvent
) {
  const keys = sidebarAgentStatusKeys(event)
  if (keys.length === 0) return current

  let changed = false
  const next: SidebarAgentStatusMap = { ...current }

  for (const key of keys) {
    const previous = current[key]
    const status: SidebarAgentStatus = {
      agentKey: event.agentKey ?? previous?.agentKey,
      agentId: event.agentId ?? previous?.agentId,
      agentPath: event.agentPath ?? previous?.agentPath,
      streaming:
        typeof event.streaming === "boolean"
          ? event.streaming
          : previous?.streaming,
      unread:
        typeof event.unread === "boolean" ? event.unread : previous?.unread,
      needsInput:
        typeof event.needsInput === "boolean"
          ? event.needsInput
          : previous?.needsInput,
      question:
        typeof event.question === "string"
          ? event.question
          : previous?.question,
      lastMessageAt: event.lastMessageAt ?? previous?.lastMessageAt,
      lastMessagePreview: event.lastMessageAt
        ? event.lastMessagePreview
        : previous?.lastMessagePreview,
      turnStartedAt:
        event.streaming === false
          ? undefined
          : (event.turnStartedAt ?? previous?.turnStartedAt),
      waiting:
        typeof event.waiting === "string" ? event.waiting : previous?.waiting,
      jobs: Array.isArray(event.jobs) ? event.jobs : previous?.jobs,
    }

    if (sameSidebarAgentStatus(previous, status)) continue
    next[key] = status
    changed = true
  }

  return changed ? next : current
}

function sidebarStatusForEntry(
  entry: AgentListEntry,
  statuses: SidebarAgentStatusMap
) {
  const pathKey = entry.path ? `path:${entry.path}` : ""
  const idKey = entry.id ? `id:${entry.id}` : ""
  return (
    (pathKey ? statuses[pathKey] : undefined) ||
    (idKey ? statuses[idKey] : undefined)
  )
}

function applySidebarAgentStatus(
  entry: AgentListEntry,
  status: SidebarAgentStatus | undefined
) {
  if (!status) return entry

  const nextStreaming =
    typeof status.streaming === "boolean" ? status.streaming : entry.streaming
  const nextUnread =
    typeof status.unread === "boolean" ? status.unread : entry.unread
  const nextNeedsInput =
    typeof status.needsInput === "boolean"
      ? status.needsInput
      : entry.needsInput
  const nextQuestion =
    (nextNeedsInput &&
      (typeof status.question === "string"
        ? status.question
        : entry.question)) ||
    undefined
  const newerMessage =
    status.lastMessageAt && status.lastMessageAt > (entry.lastMessageAt ?? "")
      ? {
          lastMessageAt: status.lastMessageAt,
          lastMessagePreview: status.lastMessagePreview,
        }
      : undefined
  const newerTurn =
    status.turnStartedAt && status.turnStartedAt > (entry.turnStartedAt ?? "")
      ? { turnStartedAt: status.turnStartedAt }
      : undefined
  const nextWaiting =
    (typeof status.waiting === "string" ? status.waiting : entry.waiting) ||
    undefined

  const nextJobs = status.jobs
    ? status.jobs.length > 0
      ? status.jobs
      : undefined
    : entry.jobs

  if (
    Boolean(entry.streaming) === Boolean(nextStreaming) &&
    Boolean(entry.unread) === Boolean(nextUnread) &&
    Boolean(entry.needsInput) === Boolean(nextNeedsInput) &&
    entry.question === nextQuestion &&
    !newerMessage &&
    !newerTurn &&
    entry.waiting === nextWaiting &&
    entry.jobs === nextJobs
  ) {
    return entry
  }

  const { question: _question, waiting: _waiting, jobs: _jobs, ...rest } = entry
  return {
    ...rest,
    ...newerMessage,
    ...newerTurn,
    streaming: nextStreaming,
    unread: nextUnread,
    needsInput: nextNeedsInput,
    ...(nextQuestion ? { question: nextQuestion } : {}),
    ...(nextWaiting ? { waiting: nextWaiting } : {}),
    ...(nextJobs ? { jobs: nextJobs } : {}),
  }
}

function applySidebarAgentStatusOverlay(
  indexes: Record<string, Array<AgentListEntry>>,
  statuses: SidebarAgentStatusMap
) {
  if (Object.keys(statuses).length === 0) return indexes

  let changed = false
  const nextIndexes: Record<string, Array<AgentListEntry>> = {}

  for (const [project, agents] of Object.entries(indexes)) {
    let agentsChanged = false
    const nextAgents = agents.map((entry) => {
      const nextEntry = applySidebarAgentStatus(
        entry,
        sidebarStatusForEntry(entry, statuses)
      )
      if (nextEntry !== entry) {
        agentsChanged = true
        changed = true
      }
      return nextEntry
    })

    nextIndexes[project] = agentsChanged ? nextAgents : agents
  }

  return changed ? nextIndexes : indexes
}

function createInitialSidebarState(): AppShellSidebarState {
  return {
    agentsEvent: null,
    activeSidebarAgentId: "",
    activeSidebarAgentKey: "",
    activeSidebarAgentPath: "",
    sidebarProjects: [],
    initialSidebarBootstrapProjects: [],
    projectIndexDataByPath: {},
    projectIndexLoading: {},
    sidebarAgentStatusByKey: {},
    sidebarDeferredProjectLoadingReady: false,
    pinnedSidebarAgentKeys: [],
    selectedSidebarAgentKeys: [],
    sidebarAgentSelectionAnchor: "",
  }
}

function listedAgents(
  state: AppShellSidebarState,
  indexedProjects: Array<string>
) {
  const projectIndexes: Record<string, Array<AgentListEntry>> = {}

  for (const project of indexedProjects) {
    projectIndexes[project] =
      state.projectIndexDataByPath[project]?.agents || []
  }

  const sidebarProjectIndexes = applySidebarAgentStatusOverlay(
    projectIndexes,
    state.sidebarAgentStatusByKey
  )
  const sidebarAgentEntriesByKey = new Map<string, AgentListEntry>()
  for (const entries of Object.values(sidebarProjectIndexes)) {
    for (const entry of entries) {
      const key = agentListEntryKey(entry)
      if (!key || sidebarAgentEntriesByKey.has(key)) continue
      sidebarAgentEntriesByKey.set(key, entry)
    }
  }

  return {
    sidebarProjectIndexes,
    sidebarAgentEntriesByKey,
    sidebarAgents: Array.from(sidebarAgentEntriesByKey.values()),
  }
}

function computeAppShellSidebarDerived(
  state: AppShellSidebarState,
  previous?: AppShellSidebarStoreSnapshot
): AppShellSidebarDerived {
  const projectStates = state.agentsEvent?.projectStates || []
  const projectStateByPath = new Map(
    projectStates.map((projectState) => [projectState.path, projectState])
  )
  const baseSidebarProjects = normalizeStoredProjectList(state.sidebarProjects)
  const indexedProjects = [...baseSidebarProjects, NO_PROJECT]
  const sameAgents =
    previous?.state.sidebarProjects === state.sidebarProjects &&
    previous.state.projectIndexDataByPath === state.projectIndexDataByPath &&
    previous.state.sidebarAgentStatusByKey === state.sidebarAgentStatusByKey
  const { sidebarProjectIndexes, sidebarAgentEntriesByKey, sidebarAgents } =
    sameAgents ? previous.derived : listedAgents(state, indexedProjects)

  const pinnedSidebarAgents = state.pinnedSidebarAgentKeys.flatMap((key) => {
    const entry = sidebarAgentEntriesByKey.get(key)
    return entry?.path || (entry?.id && !isOptimisticSidebarAgentEntry(entry))
      ? [entry]
      : []
  })
  const selectedSidebarAgents = state.selectedSidebarAgentKeys.flatMap(
    (key) => {
      const entry = sidebarAgentEntriesByKey.get(key)
      return entry?.path || (entry?.id && !isOptimisticSidebarAgentEntry(entry))
        ? [entry]
        : []
    }
  )
  const workspaceVersion = [
    baseSidebarProjects.join("\n"),
    state.pinnedSidebarAgentKeys.join("\n"),
    state.selectedSidebarAgentKeys.join("\n"),
  ].join("\0")

  return {
    baseSidebarProjects,
    indexedProjects,
    projectStateByPath,
    projectIndexes: sidebarProjectIndexes,
    sidebarProjectIndexes,
    sidebarAgents,
    pinnedSidebarAgents,
    selectedSidebarAgents,
    sidebarAgentEntriesByKey,
    workspaceVersion,
  }
}

export function createAppShellSidebarStore(): AppShellSidebarStore {
  const initialState = createInitialSidebarState()
  const store = createSmithStore<AppShellSidebarStoreSnapshot>({
    state: initialState,
    derived: computeAppShellSidebarDerived(initialState),
    revision: 0,
  }) as AppShellSidebarStore

  const setSidebarState = (update: AppShellSidebarStateUpdate) => {
    const currentState = store.state.state
    const partial = typeof update === "function" ? update(currentState) : update
    if (partial === currentState) return

    const entries = Object.entries(partial) as Array<
      [
        keyof AppShellSidebarState,
        AppShellSidebarState[keyof AppShellSidebarState],
      ]
    >
    if (entries.every(([key, value]) => Object.is(currentState[key], value))) {
      return
    }

    const nextState = {
      ...currentState,
      ...partial,
    }

    store.setState((current) => ({
      state: nextState,
      derived: computeAppShellSidebarDerived(nextState, current),
      revision: current.revision + 1,
    }))
  }

  const applyStatuses = (
    action: React.SetStateAction<SidebarAgentStatusMap>
  ) => {
    const current = store.state.state.sidebarAgentStatusByKey
    const sidebarAgentStatusByKey = applyStoreAction(current, action)
    if (sidebarAgentStatusByKey === current) return
    setSidebarState({ sidebarAgentStatusByKey })
  }
  const heardStatuses = createBatch<AgentStatusEvent>((events) =>
    applyStatuses((current) =>
      events.reduce(mergeSidebarAgentStatusMap, current)
    )
  )

  Object.assign(store, {
    getWorkspaceSnapshot: () => store.state.derived,
    getWorkspaceVersion: () => store.state.derived.workspaceVersion,
    setSidebarState,
    setAgentsEvent: (action) => {
      const agentsEvent = applyStoreAction(
        store.state.state.agentsEvent,
        action
      )
      if (agentsEvent === store.state.state.agentsEvent) return
      setSidebarState({ agentsEvent })
    },
    setSidebarProjects: (action) => {
      const sidebarProjects = applyStoreAction(
        store.state.state.sidebarProjects,
        action
      )
      if (sidebarProjects === store.state.state.sidebarProjects) return
      setSidebarState({ sidebarProjects })
    },
    setProjectIndexDataByPath: (action) => {
      const projectIndexDataByPath = applyStoreAction(
        store.state.state.projectIndexDataByPath,
        action
      )
      if (projectIndexDataByPath === store.state.state.projectIndexDataByPath) {
        return
      }
      setSidebarState({ projectIndexDataByPath })
    },
    setProjectIndexLoading: (action) => {
      const projectIndexLoading = applyStoreAction(
        store.state.state.projectIndexLoading,
        action
      )
      if (projectIndexLoading === store.state.state.projectIndexLoading) return
      setSidebarState({ projectIndexLoading })
    },
    setSidebarAgentStatusByKey: (action) => {
      heardStatuses.flush()
      applyStatuses(action)
    },
    hearAgentStatus: heardStatuses.add,
    setSidebarDeferredProjectLoadingReady: (action) => {
      const sidebarDeferredProjectLoadingReady = applyStoreAction(
        store.state.state.sidebarDeferredProjectLoadingReady,
        action
      )
      if (
        sidebarDeferredProjectLoadingReady ===
        store.state.state.sidebarDeferredProjectLoadingReady
      ) {
        return
      }
      setSidebarState({ sidebarDeferredProjectLoadingReady })
    },
    setPinnedSidebarAgentKeys: (action) => {
      const pinnedSidebarAgentKeys = applyStoreAction(
        store.state.state.pinnedSidebarAgentKeys,
        action
      )
      if (pinnedSidebarAgentKeys === store.state.state.pinnedSidebarAgentKeys) {
        return
      }
      setSidebarState({ pinnedSidebarAgentKeys })
    },
    setSelectedSidebarAgentKeys: (action) => {
      const selectedSidebarAgentKeys = applyStoreAction(
        store.state.state.selectedSidebarAgentKeys,
        action
      )
      if (
        selectedSidebarAgentKeys === store.state.state.selectedSidebarAgentKeys
      ) {
        return
      }
      setSidebarState({ selectedSidebarAgentKeys })
    },
    setSidebarAgentSelectionAnchor: (action) => {
      const sidebarAgentSelectionAnchor = applyStoreAction(
        store.state.state.sidebarAgentSelectionAnchor,
        action
      )
      if (
        sidebarAgentSelectionAnchor ===
        store.state.state.sidebarAgentSelectionAnchor
      ) {
        return
      }
      setSidebarState({ sidebarAgentSelectionAnchor })
    },
  } satisfies Omit<
    AppShellSidebarStore,
    keyof SmithStore<AppShellSidebarStoreSnapshot>
  >)

  return store
}

export function useAppShellSidebarValue<T>(
  store: AppShellSidebarStore,
  selector: (snapshot: AppShellSidebarStoreSnapshot) => T,
  isEqual: (left: T, right: T) => boolean = Object.is
) {
  return useSelector(store, selector, { compare: isEqual })
}
