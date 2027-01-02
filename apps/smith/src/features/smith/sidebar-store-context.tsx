import * as React from "react"

import { agentsWithWorkingSubagents } from "@/features/smith/agent-rows"
import { agentStatusGroup } from "@/features/smith/agent-status"
import type {
  AppShellSidebarStore,
  AppShellSidebarStoreSnapshot,
} from "@/features/smith/app-shell-sidebar-store"
import {
  createSmithStore,
  useSelector,
} from "@/features/smith/tanstack-store-utils"
import { normalizeCwd } from "@/features/smith/right-sidebar-shared"

const SidebarStoreContext = React.createContext<AppShellSidebarStore | null>(
  null
)

export const SidebarStoreProvider = SidebarStoreContext.Provider

const NO_IDS: ReadonlySet<string> = new Set()

function workingParentsOf(snapshot: Partial<AppShellSidebarStoreSnapshot>) {
  const entries = snapshot.derived?.sidebarAgentEntriesByKey
  return entries ? agentsWithWorkingSubagents(entries) : NO_IDS
}

export function useWorkingParents() {
  const store = React.useContext(SidebarStoreContext)
  const source: typeof EMPTY_STORE = store ?? EMPTY_STORE
  return useSelector(source, workingParentsOf, {
    compare: (left, right) =>
      left.size === right.size && [...left].every((id) => right.has(id)),
  })
}

export function useAgentWaiting(agentId: string | undefined) {
  const store = React.useContext(SidebarStoreContext)
  const source: typeof EMPTY_STORE = store ?? EMPTY_STORE
  return useSelector(source, (snapshot) => {
    const agent = agentId
      ? snapshot.derived?.sidebarAgents.find((entry) => entry.id === agentId)
      : undefined
    return agent?.waiting &&
      agentStatusGroup(agent) === "pending" &&
      !workingParentsOf(snapshot).has(agent.id ?? "")
      ? agent.waiting
      : ""
  })
}

export function useSidebarAgent(key: string) {
  const store = React.useContext(SidebarStoreContext)
  const source: typeof EMPTY_STORE = store ?? EMPTY_STORE
  const entry = useSelector(source, (snapshot) =>
    snapshot.derived?.sidebarAgentEntriesByKey.get(key)
  )
  const pinned = useSelector(
    source,
    (snapshot) => snapshot.state?.pinnedSidebarAgentKeys.includes(key) === true
  )
  return { entry, pinned }
}

export type BranchAgent = { id: string; title: string }

const EMPTY_STORE = createSmithStore<Partial<AppShellSidebarStoreSnapshot>>({})

export function useBranchAgents(cwd: string) {
  const store = React.useContext(SidebarStoreContext)
  const target = normalizeCwd(cwd)
  const source: typeof EMPTY_STORE = store ?? EMPTY_STORE
  const serialized = useSelector(source, (snapshot) => {
    const indexes = snapshot.derived?.projectIndexes ?? {}
    const pairs: Array<[string, BranchAgent]> = []
    for (const [project, entries] of Object.entries(indexes)) {
      const inProject =
        normalizeCwd(project) === target ||
        entries.some((entry) => normalizeCwd(entry.cwd) === target)
      if (!inProject) continue
      for (const entry of entries) {
        if (!entry.worktreeBranch || !entry.id) continue
        pairs.push([
          entry.worktreeBranch,
          { id: entry.id, title: entry.name || entry.title },
        ])
      }
    }
    return JSON.stringify(pairs)
  })
  return React.useMemo(
    () => new Map(JSON.parse(serialized) as Array<[string, BranchAgent]>),
    [serialized]
  )
}
