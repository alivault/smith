import * as React from "react"
import { ImagePlusIcon } from "lucide-react"

import { ImageAttachment } from "@/components/ai-elements/image-attachment"
import { Button } from "@/components/ui/button"
import { MessageFooter } from "@/components/ui/message"
import { TitleTooltip } from "@/components/ui/tooltip"
import {
  getClipboardImageFiles,
  getDataTransferFiles,
  hasDraggedFiles,
  readFileAsPromptImage,
} from "@/features/smith/app-shell-utils"
import type { ConversationQueueState } from "@/features/smith/conversation-queue-state"
import {
  promptImageKey,
  UserMessageCard,
} from "@/features/smith/conversation-view"
import { enterAddsLine } from "@/features/smith/keyboard-shortcuts"
import type { QueueRow } from "@/features/smith/pending-queue"
import type { ConversationItem, PromptImage } from "@/lib/smith"
import { toast } from "@/lib/smith/toast"

/** The most images one prompt can have, as in the composer. */
const MAX_PROMPT_IMAGES = 8

/**
 * Keep the edit above the keyboard of a phone. The keyboard of iOS lies over
 * the page and does not make it smaller, so the conversation can be too short
 * to scroll the edit above it: then the row gets room below it.
 */
function useAboveKeyboard(rowRef: React.RefObject<HTMLElement | null>) {
  React.useEffect(() => {
    const visual = window.visualViewport
    const row = rowRef.current?.closest<HTMLElement>("[data-queue-row]")
    const scroller = row?.closest<HTMLElement>("[data-conversation-viewport]")
    const tail = row?.closest<HTMLElement>("[data-message-scroller-tail]")
    if (!visual || !row || !scroller || !tail) return
    const room = () => {
      // Without a keyboard there is nothing to do.
      if (visual.height > window.innerHeight - 100 || visual.scale > 1.01) {
        tail.style.paddingBottom = ""
        return
      }
      const over =
        row.getBoundingClientRect().bottom +
        8 -
        (visual.offsetTop + visual.height)
      if (over <= 0) return
      const left =
        scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop
      if (over > left) {
        const old = Number.parseFloat(tail.style.paddingBottom) || 0
        tail.style.paddingBottom = `${old + over - left}px`
      }
      scroller.scrollTop += over
    }
    visual.addEventListener("resize", room)
    visual.addEventListener("scroll", room)
    room()
    return () => {
      visual.removeEventListener("resize", room)
      visual.removeEventListener("scroll", room)
      tail.style.paddingBottom = ""
    }
  }, [rowRef])
}

/** A waiting message with its text in a field, in the same bubble. */
export function QueuedMessageEdit({
  item,
  onEnd,
  onGrow,
  queue,
  row,
}: {
  item: Extract<ConversationItem, { kind: "user" }>
  onEnd: (save: boolean) => void
  /** The field got a line or an image: the buttons below it moved. */
  onGrow: () => void
  queue: ConversationQueueState
  row: QueueRow
}) {
  // The text and images from the start of the edit: the row can change
  // below it, when the queue gets its hold.
  const [original] = React.useState(row.images)
  const [text, setText] = React.useState(row.text)
  const [images, setImages] = React.useState(row.images)
  const fieldRef = React.useRef<HTMLTextAreaElement | null>(null)
  const pickerRef = React.useRef<HTMLInputElement | null>(null)
  useAboveKeyboard(fieldRef)

  React.useLayoutEffect(() => {
    const field = fieldRef.current
    if (!field) return
    field.focus({ preventScroll: true })
    field.setSelectionRange(field.value.length, field.value.length)
    field.scrollTop = field.scrollHeight
  }, [])
  React.useLayoutEffect(() => {
    queue.setDraft({ text, images })
  }, [images, queue, text])
  // A browser without `field-sizing` gets the height from here.
  React.useLayoutEffect(() => {
    const field = fieldRef.current
    if (!field || CSS.supports("field-sizing", "content")) return
    field.style.height = "auto"
    field.style.height = `${field.scrollHeight}px`
  }, [text])

  const heightRef = React.useRef<number | null>(null)
  const grow = React.useEffectEvent(onGrow)
  React.useLayoutEffect(() => {
    const height = fieldRef.current?.parentElement?.offsetHeight ?? 0
    if (heightRef.current !== null && height > heightRef.current) grow()
    heightRef.current = height
  }, [images, text])

  const changeImages = (
    update: (current: Array<PromptImage>) => Array<PromptImage>
  ) =>
    setImages((current) => {
      const next = update(current).slice(0, MAX_PROMPT_IMAGES)
      // The first images again: the message did not change.
      return next.length === original.length &&
        next.every((image, index) => image === original[index])
        ? original
        : next
    })
  const addFiles = (files: Array<File>) => {
    const added = files.filter((file) => file.type.startsWith("image/"))
    if (added.length < files.length) {
      toast.error("Only images can be added to a queued message")
    }
    if (added.length === 0) return
    void Promise.all(
      added.slice(0, MAX_PROMPT_IMAGES).map(readFileAsPromptImage)
    ).then((next) => changeImages((current) => [...current, ...next]))
    fieldRef.current?.focus({ preventScroll: true })
  }
  const keepFocus = (event: React.MouseEvent) => event.preventDefault()

  const field = (
    <div
      onDragOver={(event) => {
        if (hasDraggedFiles(event.dataTransfer)) event.preventDefault()
      }}
      onDrop={(event) => {
        const files = getDataTransferFiles(event.dataTransfer)
        if (files.length === 0) return
        event.preventDefault()
        addFiles(files)
      }}
    >
      <textarea
        ref={fieldRef}
        aria-label="Edit queued message"
        rows={1}
        value={text}
        placeholder={images.length > 0 ? "Add text" : "Empty: Save removes it"}
        className="block field-sizing-content max-h-[min(20rem,45dvh)] min-h-[1lh] w-full max-w-full min-w-[min(20rem,58vw)] resize-none bg-transparent p-0 text-sm leading-6 text-inherit caret-current outline-none placeholder:text-primary-foreground/60 pointer-coarse:text-base"
        onChange={(event) => setText(event.target.value)}
        onPaste={(event) => {
          const files = getClipboardImageFiles(event.clipboardData)
          if (files.length === 0) return
          event.preventDefault()
          addFiles(files)
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return
          const save = event.key === "Enter" && !enterAddsLine(event)
          if (!save && event.key !== "Escape") return
          event.preventDefault()
          event.stopPropagation()
          onEnd(save)
        }}
      />
      {images.length > 0 ? (
        <div className="mt-3 flex flex-wrap gap-3">
          {images.map((image, index) => (
            <ImageAttachment
              key={`${promptImageKey(image)}:${index}`}
              size="xl"
              src={image.previewUrl}
              onRemoveMouseDown={keepFocus}
              onRemove={() =>
                changeImages((current) =>
                  current.filter((_, other) => other !== index)
                )
              }
            />
          ))}
        </div>
      ) : null}
    </div>
  )

  return (
    <UserMessageCard
      waiting
      item={item}
      edit={field}
      actions={
        <MessageFooter className="mt-1.5 mr-7 h-6 gap-1 px-0 pointer-coarse:h-9">
          <input
            ref={pickerRef}
            hidden
            type="file"
            accept="image/*"
            multiple
            onChange={(event) => {
              addFiles([...(event.target.files ?? [])])
              event.target.value = ""
            }}
          />
          <TitleTooltip title="Add images">
            <Button
              variant="ghost"
              size="icon-xs"
              className="pointer-coarse:size-9 pointer-coarse:[&_svg]:size-4"
              aria-label="Add images"
              disabled={images.length >= MAX_PROMPT_IMAGES}
              onMouseDown={keepFocus}
              onClick={() => pickerRef.current?.click()}
            >
              <ImagePlusIcon />
            </Button>
          </TitleTooltip>
          <Button
            variant="ghost"
            size="xs"
            className="pointer-coarse:h-9 pointer-coarse:px-3"
            onMouseDown={keepFocus}
            onClick={() => onEnd(false)}
          >
            Cancel
          </Button>
          <Button
            size="xs"
            className="pointer-coarse:h-9 pointer-coarse:px-3"
            onMouseDown={keepFocus}
            onClick={() => onEnd(true)}
          >
            Save
          </Button>
        </MessageFooter>
      }
    />
  )
}
