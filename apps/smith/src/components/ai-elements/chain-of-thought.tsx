import * as React from "react"

import {
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceHeader,
  TraceLine,
  TraceTitle,
} from "@/components/ui/trace"

function ChainOfThought(props: React.ComponentProps<typeof TraceCollapsible>) {
  return <TraceCollapsible data-conversation-row="true" {...props} />
}

function ChainOfThoughtHeader({ label }: { label: React.ReactNode }) {
  return (
    <TraceHeader className="before:-inset-x-2 before:-inset-y-1">
      <TraceCollapsibleTrigger data-conversation-tool-collapsible-trigger="true">
        <TraceLine>
          <TraceTitle>{label}</TraceTitle>
        </TraceLine>
      </TraceCollapsibleTrigger>
    </TraceHeader>
  )
}

function ChainOfThoughtContent(
  props: React.ComponentProps<typeof TraceCollapsibleContent>
) {
  return <TraceCollapsibleContent {...props} />
}

export { ChainOfThought, ChainOfThoughtHeader, ChainOfThoughtContent }
