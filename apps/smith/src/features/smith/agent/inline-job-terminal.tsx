import * as React from "react"

import { useAgentJobs } from "@/features/smith/agent/job-state"
import {
  TerminalTabPane,
  type TerminalStatus,
} from "@/features/smith/terminal-panel"
import { useToolRenderContext } from "@/features/smith/tool-renderers/registry"
import { cn } from "@/lib/utils"

export default function InlineJobTerminal({
  jobId,
  hidden = false,
  inputRef,
}: {
  jobId: string
  hidden?: boolean
  inputRef?: React.Ref<((data: string) => boolean) | null>
}) {
  const { viewerContextId, agentId } = useToolRenderContext()
  const job = useAgentJobs(viewerContextId, agentId).jobs.find(
    (item) => item.id === jobId
  )
  const [active, setActive] = React.useState(false)
  const [status, setStatus] = React.useState<TerminalStatus>({
    type: "idle",
  })
  return (
    <div className={cn(hidden && "invisible h-0 overflow-hidden")}>
      <div
        className={cn(
          "relative h-56 overflow-hidden rounded-md border bg-background",
          active ? "border-ring" : "border-border/70"
        )}
        data-inline-job-terminal={jobId}
        onFocus={() => setActive(true)}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null))
            setActive(false)
        }}
      >
        <TerminalTabPane
          active={active}
          cwd="job"
          onStatusChange={(_tabId, next) => setStatus(next)}
          onTerminalIdChange={() => undefined}
          selected
          agentId={agentId}
          tabId={`job:${jobId}`}
          viewerContextId={viewerContextId}
          job={job}
          inputRef={inputRef}
        />
        {status.type === "error" ? (
          <div className="absolute inset-x-0 bottom-0 z-20 bg-destructive/10 px-2 py-1 text-xs text-destructive">
            {status.message}
          </div>
        ) : null}
      </div>
    </div>
  )
}
