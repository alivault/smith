import type * as React from "react"

import { cn } from "@/lib/utils"

/**
 * The second line of a cell of the Projects page. It shows only while the
 * rows have columns: in a narrow window, a cell is one line.
 */
export function ProjectCellDetail({
  className,
  ...props
}: React.ComponentProps<"span">) {
  return (
    <span
      className={cn(
        "hidden min-w-0 items-baseline gap-2 text-xs text-muted-foreground @4xl/projects:flex",
        className
      )}
      {...props}
    />
  )
}

/** A button in a cell, over the row, which is a button too. */
export function ProjectCellButton({
  className,
  ...props
}: React.ComponentProps<"button">) {
  return (
    <button
      type="button"
      className={cn(
        // A larger target than the text, without more space in the row.
        "relative z-1 flex shrink-0 items-center gap-1 rounded-sm tabular-nums outline-none after:absolute after:-inset-x-1 after:-inset-y-1.5 hover:underline focus-visible:ring-2 focus-visible:ring-ring [@media(hover:none)]:after:-inset-y-2.5",
        className
      )}
      {...props}
    />
  )
}
