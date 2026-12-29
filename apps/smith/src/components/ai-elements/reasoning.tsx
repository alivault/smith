import * as React from "react"

import {
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceLine,
  TraceTitle,
} from "@/components/ui/trace"
import { traceStatus } from "@/components/ai-elements/status-icon"
import { cn } from "@/lib/utils"

/**
 * Reasoning, the AI Elements pattern
 * (https://ui.shadcn.com/docs/ai-elements/base/reasoning): the agent's
 * thinking as a Trace line that opens to show the text. The title
 * shimmers while the thinking streams.
 */
function Reasoning(props: React.ComponentProps<typeof TraceCollapsible>) {
  return <TraceCollapsible data-conversation-row="true" {...props} />
}

function ReasoningTrigger(props: React.ComponentProps<typeof ReasoningLine>) {
  return (
    <TraceCollapsibleTrigger
      data-conversation-tool-collapsible-trigger="true"
      // The time and the arrow are at the right, as in the row of the group.
      className="w-full gap-2"
    >
      <ReasoningLine {...props} />
    </TraceCollapsibleTrigger>
  )
}

/** The line of the thinking, without the button that opens it. */
function ReasoningLine({
  children,
  label,
  streaming = false,
}: {
  /** Trailing facts, as how long the thinking took. */
  children?: React.ReactNode
  label: React.ReactNode
  streaming?: boolean
}) {
  return (
    <TraceLine className="w-full" status={traceStatus(streaming, false)}>
      <TraceTitle>{label}</TraceTitle>
      {children}
    </TraceLine>
  )
}

/** The rail of thinking text, open or in a Reasoning line. */
const REASONING_TEXT_CLASS =
  "border-l-2 border-amber-500/45 pl-4 text-sm text-muted-foreground"

function ReasoningContent({
  className,
  children,
  ...props
}: React.ComponentProps<typeof TraceCollapsibleContent>) {
  return (
    <TraceCollapsibleContent className={className} {...props}>
      {children}
    </TraceCollapsibleContent>
  )
}

/** Thinking text with its amber rail, for thinking that shows open. */
function ReasoningText({
  className,
  ...props
}: React.ComponentProps<"section">) {
  return (
    <section
      data-slot="reasoning-text"
      className={cn(REASONING_TEXT_CLASS, className)}
      {...props}
    />
  )
}

export {
  Reasoning,
  ReasoningTrigger,
  ReasoningLine,
  ReasoningContent,
  ReasoningText,
}
