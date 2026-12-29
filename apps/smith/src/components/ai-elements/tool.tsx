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

/**
 * Tool, the AI Elements pattern
 * (https://ui.shadcn.com/docs/ai-elements/base/tool): a tool call as one
 * Trace line that opens to show its input and output. The line names the
 * tool and summarizes the call; it shimmers while the tool runs and is red
 * when it fails.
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

function ToolHeader(props: React.ComponentProps<typeof ToolLine>) {
  return (
    <TraceCollapsibleTrigger
      data-conversation-tool-collapsible-trigger="true"
      // The time and the arrow are at the right, as in the row of the group.
      className="w-full gap-2"
    >
      <ToolLine {...props} />
    </TraceCollapsibleTrigger>
  )
}

/** The line of a tool call, without the button that opens it. */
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
  /**
   * When the model started to write the call, in epoch milliseconds. The
   * time counts from here: writing the arguments, then running.
   */
  callStartedAt?: number
  /** Trailing facts, as the line counts of an edit. */
  children?: React.ReactNode
  /** When the result arrived, in epoch milliseconds. */
  endedAt?: number
  isError?: boolean
  label: React.ReactNode
  running?: boolean
  /** When the call started to run, in epoch milliseconds. */
  startedAt?: number
  summary?: React.ReactNode
  summaryClassName?: string
}) {
  // The whole call: from when the model started to write it. Without a
  // start, no time shows. A call that ended without a result (stopped,
  // interrupted) has no end.
  const start = callStartedAt ?? startedAt
  const end = running ? undefined : endedAt
  return (
    <TraceLine className="w-full" status={traceStatus(running, isError)}>
      <TraceTitle className="shrink-0 overflow-visible font-medium whitespace-nowrap">
        {label}
      </TraceTitle>
      {summary ? (
        // Safari shows a cut text in full as a tooltip, and a command can be
        // very long. It does not when the pointer goes through the text to
        // the row. A link or a button in it still takes the pointer.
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
