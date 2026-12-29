import * as React from "react"

import type { ConversationImage } from "@/lib/smith"
import { machineApiUrl } from "@/lib/smith/machine"
import { useMachineId } from "@/lib/smith/machine-context"
import { useConversationImageOpener } from "@/features/smith/conversation-image-gallery"
import {
  imageBoxStyle,
  toolImageId,
  toolImageLabel,
} from "@/features/smith/conversation-images"

/** The `src` of a conversation image on the machine of the conversation. */
export function useConversationImageSrc() {
  const machineId = useMachineId()
  return (image: ConversationImage) => machineApiUrl(machineId, image.url)
}

/**
 * Images from tool results, shown below the tool card header. A click opens
 * the conversation's image gallery at the image.
 */
export const ToolResultImages = React.memo(function ToolResultImages({
  callId,
  images,
  toolName,
}: {
  callId: string | undefined
  images: ConversationImage[]
  toolName: string | undefined
}) {
  const imageSrc = useConversationImageSrc()
  const openerProps = useConversationImageOpener()

  if (images.length === 0) return null

  return (
    <div className="flex flex-wrap gap-3 pt-2">
      {images.map((image, index) => (
        <button
          key={`${image.url}:${index}`}
          type="button"
          className="max-w-full cursor-zoom-in overflow-hidden rounded-lg border bg-background/80 p-0 transition hover:opacity-90 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
          {...openerProps({
            // Without a call ID, the gallery finds the image by its URL.
            id: callId ? toolImageId(callId, index) : `url:${image.url}`,
            url: image.url,
            alt: "Tool result",
            label: toolImageLabel(toolName),
          })}
        >
          <img
            src={imageSrc(image)}
            alt="Tool result"
            loading="lazy"
            decoding="async"
            className="block max-h-64 max-w-full object-contain"
            style={imageBoxStyle(image, 16)}
          />
          <span className="sr-only">Open image</span>
        </button>
      ))}
    </div>
  )
})
