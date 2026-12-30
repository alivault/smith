import { MessageSquareIcon, XIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { TitleTooltip } from "@/components/ui/tooltip"
import type { ComposerLineComment } from "@/features/smith/app-shell-composer-state"
import {
  composerLineCommentPlace,
  formatComposerLineCommentReference,
} from "@/features/smith/composer-utils"

/**
 * The comments that the next message sends, one row each: what the user
 * wrote, then the file and the lines. A click shows the lines again.
 */
export function ComposerLineComments({
  comments,
  disabled,
  onRemove,
  onShow,
}: {
  comments: Array<ComposerLineComment>
  disabled?: boolean
  onRemove: (id: string) => void
  onShow: (comment: ComposerLineComment) => void
}) {
  return (
    <div
      data-composer-comments
      className="max-h-40 divide-y divide-warning/20 overflow-y-auto rounded-[calc(10px*var(--corner-scale,1))] bg-warning/10 text-sm"
    >
      {comments.map((comment) => {
        const reference = formatComposerLineCommentReference(comment)
        const place = composerLineCommentPlace(comment)
        return (
          <div key={comment.id} className="flex items-center pr-1">
            <TitleTooltip title={reference}>
              <button
                type="button"
                className="flex h-8 min-w-0 flex-1 cursor-pointer items-center gap-2 pl-2.5 text-left outline-none focus-visible:underline"
                aria-label={`Show the comment “${comment.text}” on ${reference}`}
                onClick={() => onShow(comment)}
              >
                <MessageSquareIcon className="size-3.5 shrink-0 text-warning" />
                <span className="min-w-0 flex-1 truncate">{comment.text}</span>
                <span className="flex max-w-[55%] shrink-0 gap-1 text-muted-foreground">
                  <span className="truncate">{place.file}</span>
                  <span className="shrink-0 tabular-nums">{place.lines}</span>
                </span>
              </button>
            </TitleTooltip>
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              className="ml-1 shrink-0 max-md:size-8"
              aria-label={`Remove the comment on ${reference}`}
              disabled={disabled}
              onClick={() => onRemove(comment.id)}
            >
              <XIcon />
            </Button>
          </div>
        )
      })}
    </div>
  )
}
