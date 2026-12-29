import { isToolForUser } from "@/features/smith/assistant-blocks"
import type {
  ConversationImage,
  ConversationItem,
  ToolBlock,
} from "@/lib/smith"
import { toolRenderer } from "@/features/smith/tool-renderers/registry"

/**
 * One image of a conversation, as a light reference: no image data, only
 * the server path. The gallery builds the list when it opens (see
 * `conversation-image-gallery.tsx`), not while the chat renders.
 */
export type ConversationImageEntry = {
  /** Stable for the same image across updates of the items. */
  id: string
  kind: "user" | "tool" | "details"
  /** The item (message) of the image. */
  itemKey: string
  /** A server path on the machine of the agent, or a `data:` URL. Empty when
   * the image is not loaded. */
  url: string
  alt: string
  /** A short source label, for example "Your message" or "show". */
  label: string
  /** The tool call of a tool or show image. */
  callId?: string
}

/** What a click on an image in the chat gives the gallery. */
export type ConversationImageTarget = {
  id: string
  url: string
  alt: string
  label: string
}

/**
 * The URL of the full-size version of a chat image: the server keeps the
 * original when it gave the model a smaller image (2x browser screenshots,
 * large pasted images), and answers with the image itself otherwise.
 * Undefined for a URL that is not an image of a saved message.
 */
export function fullImageUrl(url: string) {
  return url.startsWith("/api/agent-image/") && !url.includes("?")
    ? `${url}?size=full`
    : undefined
}

export function userImageId(itemKey: string, index: number) {
  return `user:${itemKey}:${index}`
}

export function toolImageId(callId: string, index: number) {
  return `tool:${callId}:${index}`
}

/** The image in the details of a tool result (`show`, screenshots). */
export function detailsImageId(callId: string) {
  return `details:${callId}`
}

/** The key of a user item, also before the server gave it one. */
export function userItemImageKey(
  item: Extract<ConversationItem, { kind: "user" }>
) {
  return item.itemKey || item.renderKey || item.pendingId || ""
}

/** Tool names that make screenshots, for the source label. */
const SCREENSHOT_TOOL = /screenshot|browser|preview/i

export function toolImageLabel(name: string | undefined) {
  if (name === "ask_user") return "Your answer"
  const tool = name || "tool"
  return SCREENSHOT_TOOL.test(tool)
    ? `Screenshot · ${tool}`
    : `Tool result · ${tool}`
}

function detailsImage(block: ToolBlock) {
  const details = block.details as
    | { kind?: unknown; data?: unknown; title?: unknown }
    | null
    | undefined
  if (details?.kind !== "image") return undefined
  return {
    url: typeof details.data === "string" ? details.data : "",
    title: typeof details.title === "string" ? details.title : undefined,
  }
}

/** True when the chat shows the images of the result below the tool header:
 * the tools without a renderer of their own, and the ones that ask for it. */
export function toolShowsHeaderImages(name: string | undefined) {
  const renderer = toolRenderer(name)
  // The question card shows the images of the answer itself.
  return !renderer || Boolean(renderer.showImages) || name === "ask_user"
}

/**
 * The tools whose card shows the details image (`ShowContent`): `show`
 * always, the screenshot tools only when the result has no images (see
 * `ImageResult` in `agent/browser.tsx`).
 */
const DETAILS_IMAGE_TOOLS = new Set([
  "show",
  "preview",
  "preview_screenshot",
  "browser_screenshot",
])

export type CollectConversationImagesOptions = {
  /** Leave out the images of the tool blocks that this hides in the chat. */
  hideToolBlocks?: boolean
  /** Defaults to the tool renderer registry. */
  showsHeaderImages?: (name: string | undefined) => boolean
}

/**
 * The images of the items in conversation order: the images of user
 * messages, the images of tool results that show below the tool header,
 * and the images of the `show` tool. Only the data the items already
 * have: no requests.
 */
export function collectConversationImages(
  items: ReadonlyArray<ConversationItem>,
  options: CollectConversationImagesOptions = {}
): ConversationImageEntry[] {
  const showsHeaderImages = options.showsHeaderImages ?? toolShowsHeaderImages
  const entries: ConversationImageEntry[] = []
  const seen = new Set<string>()
  const push = (entry: ConversationImageEntry) => {
    if (seen.has(entry.id)) return
    seen.add(entry.id)
    entries.push(entry)
  }

  items.forEach((item, itemIndex) => {
    if (item.kind === "user") {
      if (item.images.length === 0) return
      const itemKey = userItemImageKey(item) || `index:${itemIndex}`
      item.images.forEach((image: ConversationImage, index) => {
        push({
          id: userImageId(itemKey, index),
          kind: "user",
          itemKey,
          url: image.url,
          alt: "Prompt upload",
          label: "Your message",
        })
      })
      return
    }

    const itemKey = item.itemKey || item.renderKey || `index:${itemIndex}`
    item.blocks.forEach((block, blockIndex) => {
      if (block.type !== "tool" || block.running) return
      if (options.hideToolBlocks && !isToolForUser(block)) return
      const callId = block.callId || `${itemKey}:${blockIndex}`
      const label = toolImageLabel(block.name)
      const headerImages =
        block.name !== "show" && showsHeaderImages(block.name)
          ? (block.images ?? [])
          : []
      if (
        headerImages.length === 0 &&
        !block.isError &&
        DETAILS_IMAGE_TOOLS.has(block.name ?? "")
      ) {
        const image = detailsImage(block)
        if (image) {
          const show = block.name === "show"
          push({
            id: detailsImageId(callId),
            kind: "details",
            itemKey,
            url: image.url,
            alt: image.title ?? "Image",
            label: show
              ? image.title
                ? `show · ${image.title}`
                : "show"
              : label,
            callId,
          })
        }
      }
      headerImages.forEach((image, index) => {
        push({
          id: toolImageId(callId, index),
          kind: "tool",
          itemKey,
          url: image.url,
          alt: "Tool result",
          label,
          callId,
        })
      })
    })
  })

  return entries
}

/** The place of the clicked image in the list: by id, else by URL. */
export function findConversationImageIndex(
  entries: ReadonlyArray<ConversationImageEntry>,
  target: Pick<ConversationImageTarget, "id" | "url">
) {
  const byId = entries.findIndex((entry) => entry.id === target.id)
  if (byId >= 0) return byId
  if (!target.url) return -1
  return entries.findIndex((entry) => entry.url === target.url)
}

function sameEntries(
  left: ReadonlyArray<ConversationImageEntry>,
  right: ReadonlyArray<ConversationImageEntry>
) {
  if (left.length !== right.length) return false
  for (let index = 0; index < left.length; index += 1) {
    const a = left[index]!
    const b = right[index]!
    if (a.id !== b.id || a.url !== b.url || a.label !== b.label) return false
  }
  return true
}

export type ConversationImageGalleryState = {
  entries: ReadonlyArray<ConversationImageEntry>
  index: number
}

/**
 * The gallery after the items changed while it is open. The current image
 * stays the current image: new images before or after it do not move the
 * view. When the current image is gone, the index stays in range. The
 * previous state comes back when nothing changed, so React does not render.
 */
export function reconcileConversationImageGallery(
  previous: ConversationImageGalleryState,
  nextEntries: ReadonlyArray<ConversationImageEntry>
): ConversationImageGalleryState {
  if (sameEntries(previous.entries, nextEntries)) return previous
  const current = previous.entries[previous.index]
  // Keep a list with only the current image when the items lose it, for
  // example while the history reloads.
  if (nextEntries.length === 0) {
    return current ? { entries: [current], index: 0 } : previous
  }
  const found = current
    ? nextEntries.findIndex((entry) => entry.id === current.id)
    : -1
  if (found >= 0) return { entries: nextEntries, index: found }
  return {
    entries: nextEntries,
    index: Math.min(previous.index, nextEntries.length - 1),
  }
}

/**
 * The box of an image before it loads, so nothing below it moves when it
 * does: its own size, but at most `maxHeightRem` high and as wide as its
 * parent. Undefined when an older server does not send the size.
 */
export function imageBoxStyle(
  { width, height }: { width?: number; height?: number },
  maxHeightRem: number
) {
  if (!width || !height) return undefined
  return {
    aspectRatio: `auto ${width} / ${height}`,
    width: `min(${width}px, ${(maxHeightRem * width) / height}rem)`,
  }
}
