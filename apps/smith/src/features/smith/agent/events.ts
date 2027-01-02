import * as React from "react"

import type { AgentListEntry } from "@/lib/smith/api"
import type { RightSidebarTabValue } from "@/features/smith/right-sidebar-types"
import type { TabsChange } from "@/features/smith/tabs-request"

export type SmithEventMap = {
  "smith:agent-extensions": { agentId: string; kind?: string }
  "smith:open-agent": { agentId: string }
  "smith:agent-menu": {
    machineId: string
    entry: AgentListEntry
    action:
      | "pin"
      | "main"
      | "rename"
      | "read"
      | "unread"
      | "archive"
      | "removeWorktree"
  }
  "smith:preview-available": {
    machineId: string
    agentId: string
    cwd: string
    port: number
    path: string
    label?: string
    open?: boolean
  }
  "smith:open-file": {
    machineId: string
    agentId: string
    path: string
    line?: number
    endLine?: number
    pin?: boolean
  }
  "smith:agent-open-file": {
    machineId: string
    agentId: string
    cwd: string
    path: string
    line?: number
    endLine?: number
    note?: string
    callId: string
  }
  "smith:tabs-request": {
    machineId: string
    id: string
    agentId: string
    changes?: Array<TabsChange>
  }
  "smith:show-message": { machineId: string; agentId: string; entryId: string }
  "smith:add-images": {
    machineId: string
    agentId: string
    files: Array<File>
  }
  "smith:project-file-moved": {
    machineId: string
    cwd: string
    from: string
    to?: string
  }
  "smith:add-file-mention": { machineId: string; mention: string }
  "smith:open-sidebar-tab": {
    tab: Exclude<RightSidebarTabValue, "document">
  }
  "smith:open-github-item": { machineId: string }
  "smith:open-job-terminal": { jobId: string }
  "smith:reveal-job": { jobId: string }
  "smith:plugin-data": { machineId: string; pluginId: string }
  "smith:git-changed": {
    machineId: string
    cwd: string
    repositoryRoot?: string
  }
  "smith:sidebar-state": {
    machineId: string
    changed: Array<
      "projects" | "pinnedAgentKeys" | "collapsedProjects" | "pinOrder"
    >
  }
  "smith:discard-draft": { machineId: string; project: string }
  "smith:ui-show": {
    id: string
    machineId: string
    project?: string
    agentId?: string
  }
  "smith:open-agent-settings": { page?: string }
  "smith:open-inbox": Record<string, never>
  "smith:agent-message": {
    machineId: string
    from: string
    to: string
    text: string
  }
  "smith:open-machines": Record<string, never>
  "smith:remove-machine": { machineId: string }
  "smith:add-machine": { target?: string }
  "smith:repair-machine": { machineId: string }
  "smith:move-project": { machineId: string; project: string }
  "smith:open-cookie-import": { machineId: string }
  "smith:open-resources": Record<string, never>
  "smith:open-archived-agents": { project?: string; jobs?: boolean }
}

export function emitSmithEvent<K extends keyof SmithEventMap>(
  name: K,
  detail: SmithEventMap[K]
) {
  if (typeof window === "undefined") return
  window.dispatchEvent(new CustomEvent(name, { detail }))
}

const pendingJobTerminals: Array<{ jobId: string; agentId?: string }> = []

export function openJobTerminal(jobId: string, agentId?: string) {
  if (!pendingJobTerminals.some((entry) => entry.jobId === jobId))
    pendingJobTerminals.push({ jobId, ...(agentId ? { agentId } : {}) })
  emitSmithEvent("smith:open-job-terminal", { jobId })
}

export function hasPendingJobTerminal(agentId: string | undefined) {
  return pendingJobTerminals.some(
    (entry) => !entry.agentId || entry.agentId === agentId
  )
}

export function takePendingJobTerminals(agentId: string | undefined) {
  const taken: Array<string> = []
  for (let index = pendingJobTerminals.length - 1; index >= 0; index--) {
    const entry = pendingJobTerminals[index]
    if (entry.agentId && entry.agentId !== agentId) continue
    taken.unshift(entry.jobId)
    pendingJobTerminals.splice(index, 1)
  }
  return taken
}

let pendingRevealJob: { jobId: string; at: number } | undefined

export function revealJob(jobId: string) {
  pendingRevealJob = { jobId, at: Date.now() }
  emitSmithEvent("smith:open-sidebar-tab", { tab: "plugin:jobs" })
  emitSmithEvent("smith:reveal-job", { jobId })
}

export function takePendingRevealJob(jobIds: ReadonlyArray<string>) {
  const pending = pendingRevealJob
  if (!pending) return undefined
  if (Date.now() - pending.at > 10_000) {
    pendingRevealJob = undefined
    return undefined
  }
  if (!jobIds.includes(pending.jobId)) return undefined
  pendingRevealJob = undefined
  return pending.jobId
}

export function useSmithEvent<K extends keyof SmithEventMap>(
  name: K,
  handler: (detail: SmithEventMap[K]) => void
) {
  const onEvent = React.useEffectEvent(handler)
  React.useEffect(() => {
    const listener = (event: Event) => {
      onEvent((event as CustomEvent<SmithEventMap[K]>).detail)
    }
    window.addEventListener(name, listener)
    return () => window.removeEventListener(name, listener)
  }, [name])
}
