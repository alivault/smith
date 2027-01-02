import { isToolForUser } from "@/features/smith/assistant-blocks"
import type {
  ConversationImage,
  ConversationItem,
  ToolBlock,
} from "@/lib/smith"
import { toolRenderer } from "@/features/smith/tool-renderers/registry"

export type ConversationImageEntry = {
  id: string
  kind: "user" | "tool" | "details"
  itemKey: string
  url: string
  alt: string
  label: string
  callId?: string
}

export type ConversationImageTarget = {
  id: string
  url: string
  alt: string
  label: string
}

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

export function detailsImageId(callId: string) {
  return `details:${callId}`
}

export function userItemImageKey(
  item: Extract<ConversationItem, { kind: "user" }>
) {
  return item.itemKey || item.renderKey || item.pendingId || ""
}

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

export function toolShowsHeaderImages(name: string | undefined) {
  const renderer = toolRenderer(name)
  return !renderer || Boolean(renderer.showImages) || name === "ask_user"
}

const DETAILS_IMAGE_TOOLS = new Set([
  "show",
  "preview",
  "preview_screenshot",
  "browser_screenshot",
])

export type CollectConversationImagesOptions = {
  hideToolBlocks?: boolean
  showsHeaderImages?: (name: string | undefined) => boolean
}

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

export function reconcileConversationImageGallery(
  previous: ConversationImageGalleryState,
  nextEntries: ReadonlyArray<ConversationImageEntry>
): ConversationImageGalleryState {
  if (sameEntries(previous.entries, nextEntries)) return previous
  const current = previous.entries[previous.index]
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
