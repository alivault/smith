import * as React from "react"

import { emitSmithEvent, revealJob } from "@/features/smith/agent/events"
import { useAgentJobs } from "@/features/smith/agent/job-state"
import { useNow } from "@/features/smith/agent/shared"
import {
  formatTimeLeft,
  terminalCall,
  terminalJobLabel,
  terminalLabel,
  terminalSummary,
  terminalWaitDeadline,
  terminalWaitOutcome,
  type TerminalCall,
} from "@/features/smith/agent/terminal-call"
import {
  registerToolRenderer,
  useToolRenderContext,
  type ToolRendererProps,
} from "@/features/smith/tool-renderers/registry"
import { useMachineResources } from "@/features/smith/resources-dialog"
import { FILE_LINK_CLASS } from "@/features/smith/file-links"
import { cn } from "@/lib/utils"

function useTerminalJob(call: TerminalCall) {
  const { viewerContextId, agentId } = useToolRenderContext()
  const lookup = Boolean(call.id && !call.name)
  const { jobs } = useAgentJobs(viewerContextId, lookup ? agentId : undefined)
  const resources = useMachineResources(viewerContextId, false)
  const own = call.id ? jobs.find((job) => job.id === call.id) : undefined
  const other =
    lookup && !own
      ? resources.data?.jobs.find((job) => job.id === call.id)
      : undefined
  const label = terminalJobLabel(call, () => own?.name ?? other?.name)
  const jobAgentId =
    call.agentId ??
    (other && other.agentId !== agentId ? other.agentId : undefined)
  return { label, jobAgentId, known: Boolean(call.name || own || other) }
}

function JobName({ call }: { call: TerminalCall }) {
  const { label, jobAgentId, known } = useTerminalJob(call)
  if (!label) return null
  const jobId = call.id
  if (!jobId || !known || jobId.startsWith("u-"))
    return <span className="font-medium text-foreground/90">{label}</span>
  const open = (event: React.MouseEvent | React.KeyboardEvent) => {
    event.preventDefault()
    event.stopPropagation()
    if (jobAgentId) emitSmithEvent("smith:open-agent", { agentId: jobAgentId })
    revealJob(jobId)
  }
  return (
    <span
      role="link"
      tabIndex={0}
      title={`${jobId}${jobAgentId ? ` · a job of agent ${jobAgentId}` : ""}: show it in the Jobs tab`}
      data-terminal-job={jobId}
      className={cn("font-medium text-foreground/90", FILE_LINK_CLASS)}
      onClick={open}
      onKeyDown={(event) => {
        if (event.key === "Enter") open(event)
      }}
    >
      {label}
    </span>
  )
}

function TimeLeft({ deadline }: { deadline: number }) {
  const now = useNow(1000)
  return <span className="tabular-nums">{formatTimeLeft(deadline - now)}</span>
}

function TerminalSummary({ block }: ToolRendererProps) {
  const call = terminalCall(block)
  if (call.action !== "wait") {
    if (!call.id) return <>{terminalSummary(block)}</>
    return (
      <>
        {call.action}
        {" · "}
        <JobName call={call} />
      </>
    )
  }
  const deadline = block.running
    ? terminalWaitDeadline(call, block.startedAt ?? block.callStartedAt)
    : undefined
  const outcome = block.running
    ? undefined
    : terminalWaitOutcome(call.result, block.output)
  return (
    <>
      <JobName call={call} />
      {call.pattern ? (
        <span className="text-muted-foreground"> until {call.pattern}</span>
      ) : null}
      {deadline !== undefined ? (
        <span className="text-muted-foreground">
          {" · "}
          <TimeLeft deadline={deadline} />
        </span>
      ) : outcome ? (
        <span className="text-muted-foreground"> · {outcome}</span>
      ) : null}
    </>
  )
}

registerToolRenderer("terminal", {
  summary: (block) => terminalSummary(block),
  Summary: TerminalSummary,
  label: terminalLabel,
})
