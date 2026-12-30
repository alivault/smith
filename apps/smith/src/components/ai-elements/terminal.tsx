import * as React from "react"

import { CodeBlock, CodeBlockContent } from "@/components/ui/code-block"
import { ansiSegmentStyle, parseAnsiText } from "@/lib/ansi"
import { cn } from "@/lib/utils"

function Terminal({
  children,
  className,
  contentRef,
  isError = false,
  onScroll,
}: {
  children: React.ReactNode
  className?: string
  contentRef?: React.Ref<HTMLPreElement>
  isError?: boolean
  onScroll?: React.UIEventHandler<HTMLPreElement>
}) {
  return (
    <CodeBlock
      size="sm"
      variant={isError ? "destructive" : "default"}
      className={className}
    >
      <CodeBlockContent
        wrap
        ref={contentRef}
        onScroll={onScroll}
        className="max-h-96"
      >
        {children}
      </CodeBlockContent>
    </CodeBlock>
  )
}

function AnsiText({ text, className }: { text: string; className?: string }) {
  const segments = parseAnsiText(text)

  return (
    <code className={cn(className)}>
      {segments.map((segment, index) => (
        <span key={index} style={ansiSegmentStyle(segment.style)}>
          {segment.text}
        </span>
      ))}
    </code>
  )
}

export { Terminal, AnsiText }
