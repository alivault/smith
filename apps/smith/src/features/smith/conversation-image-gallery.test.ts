import { describe, expect, test } from "vite-plus/test"

import type { ConversationItem } from "@/lib/smith"
import { createConversationImageGalleryStore } from "./conversation-image-gallery"
import { collectConversationImages } from "./conversation-images"

function user(key: string, count: number): ConversationItem {
  return {
    kind: "user",
    itemKey: key,
    text: "",
    images: Array.from({ length: count }, (_, index) => ({
      mimeType: "image/png",
      url: `/img/${key}/${index}`,
    })),
  }
}

describe("createConversationImageGalleryStore", () => {
  test("builds the list only when it opens, and keeps the image on append", () => {
    let items = [user("u1", 2), user("u2", 3)]
    let builds = 0
    const store = createConversationImageGalleryStore(() => {
      builds += 1
      return collectConversationImages(items)
    })
    let notified = 0
    store.subscribe(() => {
      notified += 1
    })

    // Closed: a change of the items builds nothing.
    items = [...items, user("u3", 1)]
    store.refresh()
    expect(builds).toBe(0)
    expect(store.getState()).toBeNull()

    store.open({ id: "user:u2:1", url: "", alt: "", label: "" })
    expect(builds).toBe(1)
    expect(store.getState()?.index).toBe(3)
    expect(store.getState()?.entries).toHaveLength(6)

    // New images stream in while open: the current image stays.
    items = [...items, user("u4", 4)]
    store.refresh()
    expect(store.getState()?.entries).toHaveLength(10)
    expect(store.getState()?.index).toBe(3)

    // Home and End, and the edges.
    store.setIndex(0)
    expect(store.getState()?.index).toBe(0)
    store.setIndex(-1)
    expect(store.getState()?.index).toBe(0)
    store.setIndex(99)
    expect(store.getState()?.index).toBe(9)

    const before = notified
    store.refresh()
    expect(notified).toBe(before)

    store.close()
    expect(store.getState()).toBeNull()
  })

  test("shows an image that is not in the items alone", () => {
    const store = createConversationImageGalleryStore(() => [])
    store.open({ id: "x", url: "/img/x", alt: "X", label: "show" })
    expect(store.getState()).toMatchObject({
      index: 0,
      entries: [{ id: "x", url: "/img/x", itemKey: "" }],
    })
  })
})
