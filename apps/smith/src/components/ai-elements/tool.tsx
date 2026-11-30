import * as React from "react"

import {
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceDescription,
  TraceLine,
  TraceSummary,
  TraceTitle,
} from "@/components/ui/trace"
import { traceStatus } from "@/components/ai-elements/status-icon"
import { TitleTooltip } from "@/components/ui/tooltip"
import {
  formatClockTime,
  formatDuration,
  useSecondClock,
} from "@/lib/smith/duration"
import { cn } from "@/lib/utils"

/**
 * Tool, the AI Elements pattern
 * (https://ui.shadcn.com/docs/ai-elements/base/tool): a tool call as one
 * Trace line that opens to show its input and output. The line names the
 * tool and summarizes the call; the title shimmers while the tool runs and
 * red when it fails.
 */
function Tool({
  className,
  ...props
}: React.ComponentProps<typeof TraceCollapsible>) {
  return (
    <TraceCollapsible
      data-conversation-row="true"
      className={className}
      {...props}
    />
  )
}

/** How long a call ran, or runs: it counts up while `endedAt` is absent. */
function ToolDuration({
  endedAt,
  running,
  startedAt,
}: {
  endedAt?: number
  running: boolean
  startedAt: number
}) {
  const title =
    endedAt === undefined
      ? `Started ${formatClockTime(startedAt)}`
      : `Started ${formatClockTime(startedAt)} · Ended ${formatClockTime(endedAt)}`
  return (
    <TitleTooltip title={title}>
      <TraceDescription data-tool-duration="true">
        {running ? (
          <RunningDuration startedAt={startedAt} />
        ) : (
          formatDuration((endedAt ?? startedAt) - startedAt)
        )}
      </TraceDescription>
    </TitleTooltip>
  )
}

function RunningDuration({ startedAt }: { startedAt: number }) {
  const now = useSecondClock()
  return formatDuration(now - startedAt)
}

function ToolHeader({
  children,
  endedAt,
  isError = false,
  label,
  running = false,
  startedAt,
  summary,
  summaryClassName,
}: {
  /** Trailing facts, as the line counts of an edit. */
  children?: React.ReactNode
  /** When the result arrived, in epoch milliseconds. */
  endedAt?: number
  isError?: boolean
  label: React.ReactNode
  running?: boolean
  /** When the call started, in epoch milliseconds. Without it, no time shows. */
  startedAt?: number
  summary?: React.ReactNode
  summaryClassName?: string
}) {
  // A call that ended without a result (stopped, interrupted) has no end.
  const showDuration =
    startedAt !== undefined && (running || endedAt !== undefined)
  return (
    <TraceCollapsibleTrigger data-conversation-tool-collapsible-trigger="true">
      <TraceLine status={traceStatus(running, isError)}>
        <TraceTitle className="shrink-0 overflow-visible font-medium whitespace-nowrap">
          {label}
        </TraceTitle>
        {summary ? (
          <TraceSummary className={summaryClassName}>{summary}</TraceSummary>
        ) : null}
        {children ? <TraceDescription>{children}</TraceDescription> : null}
        {showDuration ? (
          <ToolDuration
            endedAt={running ? undefined : endedAt}
            running={running}
            startedAt={startedAt}
          />
        ) : null}
      </TraceLine>
    </TraceCollapsibleTrigger>
  )
}

function ToolContent({
  className,
  ...props
}: React.ComponentProps<typeof TraceCollapsibleContent>) {
  return <TraceCollapsibleContent className={cn(className)} {...props} />
}

export { Tool, ToolHeader, ToolContent }
