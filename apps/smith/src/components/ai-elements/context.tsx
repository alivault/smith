import * as React from "react"
import { Progress as ProgressPrimitive } from "@base-ui/react/progress"

import { ProgressIndicator, ProgressTrack } from "@/components/ui/progress"
import { cn } from "@/lib/utils"

function ContextBar({
  className,
  color,
  marks = [],
  value,
  ...props
}: Omit<React.ComponentProps<typeof ProgressPrimitive.Root>, "value"> & {
  color?: string
  marks?: Array<number | null | undefined>
  value: number | null
}) {
  const clamped = value == null ? null : Math.max(0, Math.min(100, value))
  return (
    <ProgressPrimitive.Root
      data-slot="context-bar"
      value={clamped}
      className={cn("block", className)}
      {...props}
    >
      <ProgressTrack className="h-1 bg-foreground/15">
        {clamped == null ? null : (
          <ProgressIndicator
            className="transition-none"
            style={{ backgroundColor: color }}
          />
        )}
        {marks.map((mark, index) =>
          mark == null ? null : (
            <span
              key={index}
              aria-hidden="true"
              className="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-foreground/60"
              style={{ left: `${Math.max(0, Math.min(100, mark))}%` }}
            />
          )
        )}
      </ProgressTrack>
    </ProgressPrimitive.Root>
  )
}

export { ContextBar }
