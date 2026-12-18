import { describe, expect, test } from "vite-plus/test"

import {
  conversationView,
  cutAtUserMessage,
  PendingUserMessageEdits,
  type ConversationView,
} from "@/features/smith/user-message-edit"
import type { ConversationItem } from "@/lib/smith"

function user(entryId: string, images = 0): ConversationItem {
  return {
    kind: "user",
    itemKey: `entry:${entryId}`,
    forkEntryId: entryId,
    text: `Message ${entryId}`,
    images: Array.from({ length: images }, (_, index) => ({
      mimeType: "image/png",
      url: `/image/${entryId}/${index}`,
    })),
  }
}

function assistant(entryId: string): ConversationItem {
  return {
    kind: "assistant",
    itemKey: `entry:${entryId}`,
    blocks: [{ type: "text", text: `Answer ${entryId}` }],
  } as ConversationItem
}

function view(
  items: Array<ConversationItem>,
  historyOffset = 0,
  headItems: Array<ConversationItem> = []
): ConversationView {
  return {
    items,
    headItems,
    historyOffset,
    historyTotalCount: historyOffset + items.length,
  }
}

describe("cut at a user message", () => {
  test("ends the tail before the message and gives its text", () => {
    const items = [user("1"), assistant("2"), user("3", 1), assistant("4")]
    const cut = cutAtUserMessage(view(items, 40), "3")
    expect(cut?.items).toEqual(items.slice(0, 2))
    expect(cut?.historyOffset).toBe(40)
    expect(cut?.historyTotalCount).toBe(42)
    expect(cut?.text).toBe("Message 3")
    expect(cut?.hasImages).toBe(true)
  })

  test("the first message leaves an empty conversation", () => {
    const items = [user("1"), assistant("2")]
    const cut = cutAtUserMessage(view(items), "1")
    expect(cut?.items).toEqual([])
    expect(cut?.historyTotalCount).toBe(0)
    expect(cut?.hasImages).toBe(false)
  })

  test("the last message after an abort (no answer)", () => {
    const items = [user("1"), assistant("2"), user("3")]
    const cut = cutAtUserMessage(view(items, 10), "3")
    expect(cut?.items).toEqual(items.slice(0, 2))
    expect(cut?.historyTotalCount).toBe(12)
  })

  test("keeps the head that the reader loaded", () => {
    const head = [user("1"), assistant("2")]
    const items = [user("50"), assistant("51")]
    const cut = cutAtUserMessage(view(items, 50, head), "50")
    expect(cut?.headItems).toBe(head)
    expect(cut?.items).toEqual([])
    expect(cut?.historyTotalCount).toBe(50)
  })

  test("a message in the head ends the conversation in the head", () => {
    const head = [user("1"), assistant("2"), user("3"), assistant("4")]
    const items = [user("50"), assistant("51")]
    const cut = cutAtUserMessage(view(items, 50, head), "3")
    expect(cut?.headItems).toEqual([])
    expect(cut?.items).toEqual(head.slice(0, 2))
    expect(cut?.historyOffset).toBe(0)
    expect(cut?.historyTotalCount).toBe(2)
  })

  test("undefined when the page does not have the message", () => {
    expect(cutAtUserMessage(view([user("1")]), "9")).toBeUndefined()
    // An assistant item is not a user message.
    expect(cutAtUserMessage(view([assistant("2")]), "2")).toBeUndefined()
  })
})

describe("pending user message edits", () => {
  const cutView = (total: number) =>
    conversationView({
      items: [],
      headItems: [],
      historyOffset: total,
      historyTotalCount: total,
    })

  test("the replacement keeps the page's view and composer", () => {
    const edits = new PendingUserMessageEdits()
    edits.start("s1", cutView(10), false)
    const decision = edits.onStateSync(
      { agentId: "s2", replaces: "s1", historyTotalCount: 10 },
      "s1"
    )
    expect(decision).toEqual({
      continues: true,
      keepView: true,
      fillImages: false,
    })
    // The answer ends the edit.
    edits.settle("s2")
    expect(edits.active).toBe(false)
  })

  test("the answer can come before the replacement's state", () => {
    const edits = new PendingUserMessageEdits()
    edits.start("s1", cutView(10), false)
    edits.settle("s2")
    expect(edits.active).toBe(true)
    expect(
      edits.onStateSync(
        { agentId: "s2", replaces: "s1", historyTotalCount: 10 },
        "s1"
      ).continues
    ).toBe(true)
    expect(edits.active).toBe(false)
    // A later state of another agent is not part of the edit.
    expect(
      edits.onStateSync({ agentId: "s3", replaces: "s2" }, "s2").continues
    ).toBe(false)
  })

  test("a state with other items takes the server's view", () => {
    const edits = new PendingUserMessageEdits()
    edits.start("s1", cutView(10), false)
    const decision = edits.onStateSync(
      { agentId: "s2", replaces: "s1", historyTotalCount: 11 },
      "s1"
    )
    expect(decision).toMatchObject({ continues: true, keepView: false })
  })

  test("two quick edits keep the second cut", () => {
    const edits = new PendingUserMessageEdits()
    edits.start("s1", cutView(20), false)
    edits.start("s1", cutView(10), false)
    // The first replacement has more items than the page shows now.
    expect(
      edits.onStateSync(
        { agentId: "s2", replaces: "s1", historyTotalCount: 20 },
        "s1"
      )
    ).toMatchObject({ continues: true, keepView: true })
    edits.settle("s2")
    expect(edits.active).toBe(true)
    expect(
      edits.onStateSync(
        { agentId: "s3", replaces: "s2", historyTotalCount: 10 },
        "s2"
      )
    ).toMatchObject({ continues: true, keepView: true })
    edits.settle("s3")
    expect(edits.active).toBe(false)
  })

  test("a state of another agent ends the edit", () => {
    const edits = new PendingUserMessageEdits()
    edits.start("s1", cutView(10), false)
    expect(edits.onStateSync({ agentId: "s9" }, "s1", "s9").continues).toBe(
      false
    )
    expect(edits.active).toBe(false)
  })

  test("a state of the edited agent itself does not continue it", () => {
    const edits = new PendingUserMessageEdits()
    edits.start("s1", cutView(10), false)
    expect(edits.onStateSync({ agentId: "s1" }, "s1").continues).toBe(false)
    expect(edits.active).toBe(true)
  })

  test("images come from the answer, or from an older server's state", () => {
    const withAnswer = new PendingUserMessageEdits()
    const first = withAnswer.start("s1", cutView(10), true)
    expect(withAnswer.isLatest(first)).toBe(true)
    expect(withAnswer.settle("s2", true)).toBe(true)

    // An older server: no `replaces`, no images in the answer.
    const older = new PendingUserMessageEdits()
    older.start("s1", cutView(10), true)
    expect(older.settle(undefined, false)).toBe(false)
    const image = { mimeType: "image/png", data: "AAAA" }
    expect(
      older.onStateSync(
        {
          agentId: "s2",
          historyTotalCount: 10,
          uiState: { statuses: {}, editorImages: [image] },
        },
        "s1"
      )
    ).toEqual({ continues: true, keepView: true, fillImages: true })
    expect(older.active).toBe(false)
  })

  test("a failure forgets the edits", () => {
    const edits = new PendingUserMessageEdits()
    const generation = edits.start("s1", cutView(10), false)
    edits.clear()
    expect(edits.active).toBe(false)
    expect(edits.isLatest(generation)).toBe(false)
  })
})
