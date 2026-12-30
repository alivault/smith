import * as React from "react"
import { MessageSquareIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  ImageLightbox,
  type LightboxImage,
} from "@/features/smith/image-lightbox"
import {
  findConversationImageIndex,
  fullImageUrl,
  reconcileConversationImageGallery,
  type ConversationImageEntry,
  type ConversationImageGalleryState,
  type ConversationImageTarget,
} from "@/features/smith/conversation-images"
import type { SmithStore } from "@/features/smith/tanstack-store-utils"
import type { AgentState } from "@/lib/smith"
import { machineApiUrl } from "@/lib/smith/machine"
import { useMachineId } from "@/lib/smith/machine-context"

/**
 * One image gallery for each conversation view. Every image in the chat
 * opens it at itself; the arrows then go through all the images of the
 * loaded conversation. The list of images is built when the gallery
 * opens, from the items the client already has, so a closed gallery costs
 * nothing while the chat streams.
 */
export type ConversationImageGalleryStore = {
  getState: () => ConversationImageGalleryState | null
  subscribe: (listener: () => void) => () => void
  open: (target: ConversationImageTarget, element?: Element | null) => void
  close: () => void
  setIndex: (index: number) => void
  /** Build the list again after the items changed. */
  refresh: () => void
  /** The conversation viewport of the image that opened the gallery. */
  root: () => ParentNode | null
}

export function createConversationImageGalleryStore(
  getEntries: () => ConversationImageEntry[]
): ConversationImageGalleryStore {
  let state: ConversationImageGalleryState | null = null
  let root: ParentNode | null = null
  const listeners = new Set<() => void>()
  const set = (next: ConversationImageGalleryState | null) => {
    if (next === state) return
    state = next
    for (const listener of listeners) listener()
  }

  return {
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    open: (target, element) => {
      root = element?.closest("[data-conversation-viewport]") ?? null
      const entries = getEntries()
      const index = findConversationImageIndex(entries, target)
      if (index >= 0) {
        set({ entries, index })
        return
      }
      // The image is not in the items (for example a hidden tool): show it
      // alone.
      set({
        entries: [{ ...target, kind: "tool", itemKey: "" }],
        index: 0,
      })
    },
    close: () => set(null),
    setIndex: (index) => {
      if (!state) return
      const next = Math.min(Math.max(index, 0), state.entries.length - 1)
      if (next !== state.index) set({ ...state, index: next })
    },
    refresh: () => {
      if (state) set(reconcileConversationImageGallery(state, getEntries()))
    },
    root: () => root,
  }
}

const ConversationImageGalleryContext =
  React.createContext<ConversationImageGalleryStore | null>(null)

export const ConversationImageGalleryProvider =
  ConversationImageGalleryContext.Provider

/** The gallery of the conversation, or null outside a conversation view. */
export function useConversationImageGallery() {
  return React.useContext(ConversationImageGalleryContext)
}

/** Props for a chat image button that opens the gallery at its image. */
export function useConversationImageOpener() {
  const gallery = useConversationImageGallery()
  return (target: ConversationImageTarget) => ({
    "data-conversation-image-id": target.id,
    onClick: (event: React.MouseEvent<HTMLElement>) => {
      gallery?.open(target, event.currentTarget)
    },
  })
}

function nextFrame() {
  return new Promise<void>((resolve) =>
    window.requestAnimationFrame(() => resolve())
  )
}

function findImageElement(root: ParentNode, id: string) {
  return root.querySelector<HTMLElement>(
    `[data-conversation-image-id="${CSS.escape(id)}"]`
  )
}

/**
 * Scroll the chat to an image and flash it. An image in a closed "Worked
 * for …" group, a closed group of steps in it, or a closed tool card is not
 * in the document: open them first.
 */
async function revealConversationImage(
  root: ParentNode,
  entry: ConversationImageEntry
) {
  let element = findImageElement(root, entry.id)
  if (!element && entry.callId) {
    const callId = CSS.escape(entry.callId)
    for (const selector of [
      `[data-work-call-ids~="${callId}"]`,
      `[data-work-call-ids~="${callId}"] [data-work-call-ids~="${callId}"]`,
      `[data-tool-call-id="${callId}"]`,
    ]) {
      const container = root.querySelector<HTMLElement>(selector)
      const trigger = container?.querySelector<HTMLElement>(
        "[data-conversation-tool-collapsible-trigger]"
      )
      if (trigger && trigger.getAttribute("aria-expanded") !== "true") {
        trigger.click()
        await nextFrame()
        await nextFrame()
      }
      element = findImageElement(root, entry.id)
      if (element) break
      if (container) element = container
    }
  }
  if (!element) return
  element.scrollIntoView({ block: "center", behavior: "smooth" })
  element.animate?.(
    [
      { boxShadow: "0 0 0 3px var(--ring)" },
      { boxShadow: "0 0 0 3px transparent" },
    ],
    { duration: 1600, easing: "ease-out" }
  )
}

/** The lightbox of the gallery. It renders nothing while closed. */
export function ConversationImageGalleryView({
  agentStore,
  store,
}: {
  agentStore: SmithStore<AgentState>
  store: ConversationImageGalleryStore
}) {
  const machineId = useMachineId()
  const state = React.useSyncExternalStore(
    store.subscribe,
    store.getState,
    store.getState
  )
  const isOpen = state !== null

  // While open, new items can bring new images. Build the list again at
  // most once a frame; the current image stays. Another agent closes it.
  React.useEffect(() => {
    if (!isOpen) return
    let { agentId, headItems, items } = agentStore.state
    let frame = 0
    const subscription = agentStore.subscribe(() => {
      const next = agentStore.state
      if (next.agentId !== agentId) {
        store.close()
        return
      }
      if (next.items === items && next.headItems === headItems) return
      ;({ agentId, headItems, items } = next)
      if (frame) return
      frame = window.requestAnimationFrame(() => {
        frame = 0
        store.refresh()
      })
    })
    return () => {
      subscription.unsubscribe()
      window.cancelAnimationFrame(frame)
    }
  }, [agentStore, isOpen, store])

  // The lightbox loads the images beside the one that shows. Fetch one more
  // on each side, so a second quick swipe finds its image in the cache.
  React.useEffect(() => {
    if (!state) return
    for (const offset of [2, -2]) {
      const url = state.entries[state.index + offset]?.url
      if (url) new Image().src = machineApiUrl(machineId, url)
    }
  }, [machineId, state])

  if (!state) return null
  const entry = state.entries[state.index]
  if (!entry) return null
  const imageAt = (index: number): LightboxImage | null => {
    const image = state.entries[index]
    if (!image) return null
    const fullUrl = image.url ? fullImageUrl(image.url) : undefined
    return {
      key: image.id,
      src: image.url ? machineApiUrl(machineId, image.url) : null,
      fullSrc: fullUrl ? machineApiUrl(machineId, fullUrl) : null,
      alt: image.alt,
    }
  }
  const shown = imageAt(state.index)

  const showInChat = () => {
    const root = store.root() ?? document
    store.close()
    // After the dialog unmounts and gives the page its scroll back.
    window.requestAnimationFrame(() => {
      void revealConversationImage(root, entry)
    })
  }

  return (
    <ImageLightbox
      open
      onOpenChange={(open) => {
        if (!open) store.close()
      }}
      imageSrc={shown?.src ?? null}
      fullImageSrc={shown?.fullSrc}
      imageAlt={entry.alt}
      title="Conversation images"
      description="The images of this conversation. Use the arrow keys to go to the previous or next image."
      emptyState="This image is not loaded."
      caption={entry.label}
      index={state.index}
      count={state.entries.length}
      onIndexChange={store.setIndex}
      imageAt={imageAt}
      actions={
        entry.itemKey ? (
          <Button
            variant="ghost"
            size="sm"
            className="border border-white/15 bg-black/55 text-white hover:bg-black/80 hover:text-white dark:hover:bg-black/80"
            onClick={showInChat}
          >
            <MessageSquareIcon />
            <span className="max-sm:sr-only">Show in chat</span>
          </Button>
        ) : null
      }
    />
  )
}
