import { describe, expect, test } from "vite-plus/test"

import type { ConversationItem, ToolBlock } from "@/lib/smith"
import {
  collectConversationImages,
  findConversationImageIndex,
  fullImageUrl,
  imageBoxStyle,
  reconcileConversationImageGallery,
  type ConversationImageGalleryState,
} from "./conversation-images"

const png = (name: string) => ({ mimeType: "image/png", url: `/img/${name}` })

function user(key: string, images: string[]): ConversationItem {
  return {
    kind: "user",
    itemKey: key,
    text: "look",
    images: images.map(png),
  }
}

function tool(callId: string, name: string, extra: Partial<ToolBlock> = {}) {
  return {
    type: "tool",
    callId,
    name,
    output: "",
    isError: false,
    running: false,
    ...extra,
  } satisfies ToolBlock
}

function assistant(key: string, blocks: ToolBlock[]): ConversationItem {
  return {
    kind: "assistant",
    itemKey: key,
    blocks: [{ type: "text", text: "hi" }, ...blocks],
  }
}

// `show` draws its own card and the screenshot tools show header images;
// the other tools have no renderer here.
const showsHeaderImages = (name: string | undefined) => name !== "show"

const items: ConversationItem[] = [
  user("u1", ["a", "b"]),
  assistant("a1", [
    tool("c1", "read", { images: [png("c")] }),
    tool("c2", "show", {
      details: { kind: "image", data: "/img/d", title: "Chart" },
      // The image for the model: the card does not show it.
      images: [png("d-model")],
    }),
    tool("c3", "bash", { running: true, images: [png("running")] }),
    tool("c4", "browser_screenshot", {
      details: { kind: "image", data: "/img/e-details" },
      images: [png("e")],
    }),
    tool("c5", "preview_screenshot", {
      details: { kind: "image", data: "/img/f" },
    }),
  ]),
  user("u2", []),
  user("u3", ["g"]),
]

describe("collectConversationImages", () => {
  test("lists the images in conversation order with stable ids", () => {
    const entries = collectConversationImages(items, { showsHeaderImages })
    expect(
      entries.map(({ id, kind, url, label }) => [id, kind, url, label])
    ).toEqual([
      ["user:u1:0", "user", "/img/a", "Your message"],
      ["user:u1:1", "user", "/img/b", "Your message"],
      ["tool:c1:0", "tool", "/img/c", "Tool result · read"],
      ["details:c2", "details", "/img/d", "show · Chart"],
      ["tool:c4:0", "tool", "/img/e", "Screenshot · browser_screenshot"],
      ["details:c5", "details", "/img/f", "Screenshot · preview_screenshot"],
      ["user:u3:0", "user", "/img/g", "Your message"],
    ])
    expect(entries[2]).toMatchObject({ itemKey: "a1", callId: "c1" })
    // The same items give the same ids.
    expect(
      collectConversationImages(items, { showsHeaderImages }).map((e) => e.id)
    ).toEqual(entries.map((e) => e.id))
  })

  test("leaves out tool images when tool blocks are hidden", () => {
    const entries = collectConversationImages(items, {
      showsHeaderImages,
      hideToolBlocks: true,
    })
    expect(entries.map((entry) => entry.id)).toEqual([
      "user:u1:0",
      "user:u1:1",
      "user:u3:0",
    ])
  })

  test("keeps the images of an answer when tool blocks are hidden", () => {
    const answer = assistant("a9", [
      tool("q1", "ask_user", {
        images: [{ url: "data:image/png;base64,QQ==", mimeType: "image/png" }],
      }),
    ])
    const ids = (hideToolBlocks: boolean) =>
      collectConversationImages([answer], {
        showsHeaderImages,
        hideToolBlocks,
      }).map((entry) => entry.id)
    expect(ids(false)).toHaveLength(1)
    expect(ids(true)).toEqual(ids(false))
  })

  test("keeps an image whose data is not loaded, with an empty URL", () => {
    const entries = collectConversationImages(
      [
        assistant("a1", [
          tool("c1", "show", { details: { kind: "image", data: undefined } }),
        ]),
      ],
      { showsHeaderImages }
    )
    expect(entries).toMatchObject([{ id: "details:c1", url: "" }])
  })

  test("finds the clicked image by id, else by URL", () => {
    const entries = collectConversationImages(items, { showsHeaderImages })
    expect(
      findConversationImageIndex(entries, { id: "user:u3:0", url: "" })
    ).toBe(6)
    expect(
      findConversationImageIndex(entries, { id: "url:/img/c", url: "/img/c" })
    ).toBe(2)
    expect(
      findConversationImageIndex(entries, { id: "nope", url: "/img/zz" })
    ).toBe(-1)
  })
})

describe("reconcileConversationImageGallery", () => {
  const entries = collectConversationImages(items, { showsHeaderImages })
  const open: ConversationImageGalleryState = { entries, index: 2 }

  test("returns the same state when nothing changed", () => {
    const again = collectConversationImages(items, { showsHeaderImages })
    expect(reconcileConversationImageGallery(open, again)).toBe(open)
  })

  test("keeps the current image when images are appended", () => {
    const next = collectConversationImages([...items, user("u4", ["h", "i"])], {
      showsHeaderImages,
    })
    const state = reconcileConversationImageGallery(open, next)
    expect(state.entries).toHaveLength(entries.length + 2)
    expect(state.entries[state.index]?.id).toBe("tool:c1:0")
  })

  test("keeps the current image when older images load before it", () => {
    const next = collectConversationImages(
      [user("u0", ["x", "y", "z"]), ...items],
      { showsHeaderImages }
    )
    const state = reconcileConversationImageGallery(open, next)
    expect(state.index).toBe(5)
    expect(state.entries[state.index]?.id).toBe("tool:c1:0")
  })

  test("stays in range when the current image is gone", () => {
    const state = reconcileConversationImageGallery(
      { entries, index: 6 },
      entries.slice(0, 3)
    )
    expect(state.index).toBe(2)
  })

  test("keeps the current image alone when the items are empty", () => {
    const state = reconcileConversationImageGallery(open, [])
    expect(state.entries.map((entry) => entry.id)).toEqual(["tool:c1:0"])
    expect(state.index).toBe(0)
  })
})

describe("fullImageUrl", () => {
  test("asks the server for the original of a saved image", () => {
    expect(fullImageUrl("/api/agent-image/a1/12/0")).toBe(
      "/api/agent-image/a1/12/0?size=full"
    )
    expect(fullImageUrl("/api/agent-image/a1/12/details")).toBe(
      "/api/agent-image/a1/12/details?size=full"
    )
  })

  test("has none for other images", () => {
    expect(fullImageUrl("data:image/png;base64,AAAA")).toBeUndefined()
    expect(fullImageUrl("/api/files/raw?path=a.png")).toBeUndefined()
  })
})

describe("imageBoxStyle", () => {
  test("keeps the space of an image, at most as high as the limit", () => {
    expect(imageBoxStyle({ width: 1600, height: 800 }, 16)).toEqual({
      aspectRatio: "auto 1600 / 800",
      width: "min(1600px, 32rem)",
    })
  })

  test("leaves an image without a size alone", () => {
    expect(imageBoxStyle({}, 16)).toBeUndefined()
  })
})
