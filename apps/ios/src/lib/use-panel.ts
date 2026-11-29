/**
 * The Agent panel state of an agent (`/api/agent/extensions`): its plan,
 * jobs, timers, subagents, scratchpad, profile, and instructions. It loads
 * again when the conversation stream says that the state changed, and
 * every few seconds while a job or a subagent runs.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react"

import { agentApi } from "./agent-api"
import { onAgentExtensions } from "./events"
import { agentContext, useServer } from "./server"

export type TodoStatus = "pending" | "active" | "done" | "blocked"
export type TodoItem = {
  id: string
  text: string
  status: TodoStatus
  note?: string
}

export type PanelJob = {
  id: string
  name: string
  command: string
  cwd: string
  status: "running" | "exited" | "stopped" | "lost" | "failed"
  exitCode?: number
  startedAt: number
  endedAt?: number
  /** The job waits for input. */
  waiting?: { since: number; prompt: string; secret: boolean }
}

export type TimerItem = {
  id: string
  kind: "timer" | "watch"
  label: string
  message: string
  status: "pending" | "done" | "cancelled" | "failed"
  nextAt?: number
  every?: string
  cron?: string
  timeoutAt?: number
  runs: number
  lastAt?: number
  lastOutput?: string
  endedAt?: number
}

export type Subagent = {
  id: string
  title: string
  cwd: string
  busy: boolean
  needsInput: boolean
  waiting?: string
  worktreeBranch?: string
  messageCount: number
  lastMessagePreview?: string
  lastMessageAt?: number
}

export type ScratchEntry = {
  id: string
  name: string
  bytes: number
  lines: number
  createdAt: number
  /** The tool whose output was spilled here, if any. */
  source?: string
}

export type PanelState = {
  todo: TodoItem[]
  jobs: PanelJob[]
  timers: TimerItem[]
  subagents: Subagent[]
  scratch: ScratchEntry[]
  profile?: string
  instructions?: { cwd: string; files: Array<{ path: string }> }
  raw: Record<string, unknown>
}

function parse(raw: Record<string, unknown>): PanelState {
  const todo = raw.todo as { items?: TodoItem[] } | undefined
  return {
    todo: Array.isArray(todo?.items) ? todo.items : [],
    jobs: Array.isArray(raw.jobs) ? (raw.jobs as PanelJob[]) : [],
    timers: Array.isArray(raw.timers) ? (raw.timers as TimerItem[]) : [],
    subagents: Array.isArray(raw.subagents)
      ? (raw.subagents as Subagent[])
      : [],
    scratch: Array.isArray(raw.scratch) ? (raw.scratch as ScratchEntry[]) : [],
    ...(typeof raw.profile === "string" ? { profile: raw.profile } : {}),
    ...(raw.instructions
      ? { instructions: raw.instructions as PanelState["instructions"] }
      : {}),
    raw,
  }
}

export function jobRunning(job: PanelJob) {
  return job.status === "running"
}

export function useAgentApi(agentPath: string) {
  const { server, installId } = useServer()
  return useMemo(
    () => agentApi(server, agentContext(installId, agentPath), agentPath),
    [server, installId, agentPath]
  )
}

export function usePanel(agentPath: string) {
  const api = useAgentApi(agentPath)
  const agentId = agentPath.replace(/^smith:/, "")
  const [state, setState] = useState<PanelState>()
  const [error, setError] = useState<string>()
  const loading = useRef(false)

  const load = useCallback(async () => {
    if (loading.current) return
    loading.current = true
    try {
      const result = await api.extensions()
      setState(parse(result.state))
      setError(undefined)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      loading.current = false
    }
  }, [api])

  useEffect(() => {
    void load()
    return onAgentExtensions((changed) => {
      if (changed === agentId || changed === "*") void load()
    })
  }, [load, agentId])

  // Running jobs and subagents change without an event for each change
  // (their status lines); read the state again while they run.
  const live = Boolean(
    state?.jobs.some(jobRunning) || state?.subagents.some((agent) => agent.busy)
  )
  useEffect(() => {
    if (!live) return
    const timer = setInterval(() => void load(), 4000)
    return () => clearInterval(timer)
  }, [live, load])

  return { state, error, reload: load, api }
}
