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
import { Elapsed } from "@/components/ai-elements/elapsed"
import { toolDurationTitle } from "@/lib/smith/duration"
import { cn } from "@/lib/utils"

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

function ToolHeader(props: React.ComponentProps<typeof ToolLine>) {
  return (
    <TraceCollapsibleTrigger
      data-conversation-tool-collapsible-trigger="true"
      row
    >
      <ToolLine {...props} />
    </TraceCollapsibleTrigger>
  )
}

function ToolLine({
  callStartedAt,
  children,
  endedAt,
  isError = false,
  label,
  running = false,
  startedAt,
  summary,
  summaryClassName,
}: {
  callStartedAt?: number
  children?: React.ReactNode
  endedAt?: number
  isError?: boolean
  label: React.ReactNode
  running?: boolean
  startedAt?: number
  summary?: React.ReactNode
  summaryClassName?: string
}) {
  const start = callStartedAt ?? startedAt
  const end = running ? undefined : endedAt
  return (
    <TraceLine className="w-full" status={traceStatus(running, isError)}>
      <TraceTitle className="shrink-0 overflow-visible font-medium whitespace-nowrap">
        {label}
      </TraceTitle>
      {summary ? (
        <TraceSummary
          className={cn(
            "pointer-events-none [&_:is(a,button,[role=button],[role=link])]:pointer-events-auto",
            summaryClassName
          )}
        >
          {summary}
        </TraceSummary>
      ) : null}
      {children ? <TraceDescription>{children}</TraceDescription> : null}
      {start !== undefined && (running || end !== undefined) ? (
        <Elapsed
          className="ml-auto"
          data-tool-duration="true"
          endedAt={end}
          startedAt={start}
          title={toolDurationTitle({
            callStartedAt,
            endedAt: end,
            startedAt,
          })}
        />
      ) : null}
    </TraceLine>
  )
}

function ToolContent({
  className,
  ...props
}: React.ComponentProps<typeof TraceCollapsibleContent>) {
  return <TraceCollapsibleContent className={cn(className)} {...props} />
}

export { Tool, ToolHeader, ToolLine, ToolContent }
