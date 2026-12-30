import * as React from "react"
import { MessageSquareIcon, XIcon } from "lucide-react"

import { Button } from "@/components/ui/button"

/**
 * A saved comment below its lines, in a file and in a diff. The bar at its
 * left continues the bar of the commented lines.
 */
export function LineCommentNote({
  ref,
  text,
  onRemove,
}: {
  ref?: React.Ref<HTMLDivElement>
  text: string
  onRemove?: () => void
}) {
  return (
    <div
      ref={ref}
      data-line-comment
      className="flex items-start gap-2 bg-warning/20 py-1.5 pr-1.5 pl-3 font-sans text-sm leading-5 text-foreground shadow-[inset_3px_0_var(--warning)]"
    >
      <MessageSquareIcon className="mt-[3px] size-3.5 shrink-0 text-warning" />
      <span className="min-w-0 flex-1 break-words whitespace-pre-wrap select-text">
        {text}
      </span>
      {onRemove ? (
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          aria-label="Remove comment"
          className="-my-0.5 shrink-0"
          onClick={onRemove}
        >
          <XIcon />
        </Button>
      ) : null}
    </div>
  )
}
