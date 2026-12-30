import * as React from "react"
import { XIcon } from "lucide-react"

import {
  Attachment,
  AttachmentAction,
  AttachmentActions,
  AttachmentMedia,
} from "@/components/ui/attachment"
import { TitleTooltip } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"

/**
 * An image attached to a prompt, from the Attachment part of Prompt Input
 * (https://ui.shadcn.com/docs/ai-elements/base/prompt-input): the image at
 * its own aspect ratio, with a round remove button in its corner. Sizes:
 * `lg` in the composer, `xl` in the edit of a queued message (as in the
 * message itself), `sm` in answers.
 */
function ImageAttachment({
  alt = "Attachment preview",
  disabled = false,
  onRemove,
  onRemoveMouseDown,
  size = "sm",
  src,
}: {
  alt?: string
  disabled?: boolean
  onRemove?: () => void
  /** For a remove button that must not take the focus. */
  onRemoveMouseDown?: React.MouseEventHandler<HTMLButtonElement>
  size?: "sm" | "md" | "lg" | "xl"
  src: string
}) {
  const large = size === "lg" || size === "xl"
  return (
    <Attachment className="min-w-0 shrink-0 border-0 bg-transparent p-0! focus-within:ring-0">
      <AttachmentMedia
        variant="image"
        className={cn(
          "aspect-auto w-auto bg-transparent opacity-100 *:[img]:aspect-auto *:[img]:w-auto *:[img]:rounded-[inherit] *:[img]:border",
          large ? "rounded-lg" : "rounded-md"
        )}
      >
        <img
          src={src}
          alt={alt}
          className={
            size === "xl"
              ? "h-28 max-w-full"
              : size === "lg"
                ? "h-20 max-w-60"
                : size === "md"
                  ? "h-16"
                  : "h-12"
          }
        />
      </AttachmentMedia>
      {onRemove ? (
        <AttachmentActions
          className={cn(
            "absolute",
            large ? "top-1 right-1" : "top-0.5 right-0.5"
          )}
        >
          <TitleTooltip title="Remove image" side="top">
            <AttachmentAction
              aria-label="Remove image"
              disabled={disabled}
              className={cn(
                // Solid, because it is on the image. Under the pointer it gets
                // stronger, not more transparent as other ghost buttons.
                "rounded-full border border-border bg-background shadow-sm disabled:cursor-not-allowed disabled:opacity-60",
                "hover:bg-[color-mix(in_oklab,var(--background),var(--foreground)_18%)] dark:hover:bg-[color-mix(in_oklab,var(--background),var(--foreground)_18%)]",
                large ? "size-7" : "size-5"
              )}
              onMouseDown={onRemoveMouseDown}
              onClick={onRemove}
            >
              <XIcon className="size-3" />
            </AttachmentAction>
          </TitleTooltip>
        </AttachmentActions>
      ) : null}
    </Attachment>
  )
}

export { ImageAttachment }
