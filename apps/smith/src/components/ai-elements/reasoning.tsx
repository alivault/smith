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

function Reasoning(props: React.ComponentProps<typeof TraceCollapsible>) {
  return <TraceCollapsible data-conversation-row="true" {...props} />
}

function ReasoningTrigger(props: React.ComponentProps<typeof ReasoningLine>) {
  return (
    <TraceCollapsibleTrigger
      data-conversation-tool-collapsible-trigger="true"
      row
    >
      <ReasoningLine {...props} />
    </TraceCollapsibleTrigger>
  )
}

function ReasoningLine({
  children,
  label,
  streaming = false,
}: {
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
