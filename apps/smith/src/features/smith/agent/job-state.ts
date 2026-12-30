import * as React from "react"

import { openJobTerminal } from "@/features/smith/agent/events"
import { useAgentExtensions } from "@/features/smith/agent/agent-extensions"
import { jobFocusSeen, rememberJobFocusSeen } from "@/lib/smith/storage"
import { useMachineId } from "@/lib/smith/machine-context"

export type AgentJob = {
  id: string
  name: string
  command: string
  status: "running" | "exited" | "stopped" | "lost" | "failed"
  exitCode?: number
  startedAt: number
  endedAt?: number
  waiting?: { since: number; prompt: string; secret: boolean }
  focus?: { prompt: string; at: number; inline?: boolean }
  callId?: string
  cwd?: string
  waitOnExit?: boolean
  devServer?: { port: number; path: string }
}

export function useAgentJobs(
  viewerContextId: string,
  agentId: string | undefined
) {
  const query = useAgentExtensions(viewerContextId, agentId)
  const jobs = query.data?.jobs
  return {
    loaded: query.isSuccess,
    jobs: Array.isArray(jobs) ? (jobs as Array<AgentJob>) : [],
  }
}

export function jobPrompt(job: AgentJob | undefined) {
  if (!job || job.status !== "running") return undefined
  if (job.focus)
    return { text: job.focus.prompt, secret: job.waiting?.secret, quiet: false }
  if (job.waiting?.secret)
    return {
      text: job.waiting.prompt
        ? `Waits for input: ${job.waiting.prompt}`
        : "Waits for input",
      secret: true,
      quiet: false,
    }
  if (job.waiting)
    return {
      text: job.waiting.prompt
        ? `May wait for input: ${job.waiting.prompt}`
        : "May wait for input",
      secret: false,
      quiet: true,
    }
  return undefined
}

export function JobFocusWatcher({
  agentId,
  viewerContextId,
}: {
  agentId: string | undefined
  viewerContextId: string
}) {
  const machineId = useMachineId()
  const { jobs } = useAgentJobs(viewerContextId, agentId)
  React.useEffect(() => {
    for (const job of jobs) {
      if (job.status !== "running" || !job.focus || job.focus.inline) continue
      if (jobFocusSeen(machineId, job.id, job.focus.at)) continue
      rememberJobFocusSeen(machineId, job.id, job.focus.at)
      openJobTerminal(job.id)
    }
  }, [jobs, machineId])
  return null
}
