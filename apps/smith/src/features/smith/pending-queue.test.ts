import { describe, expect, it } from "vite-plus/test"

import {
  mostRecentQueueKey,
  placeQueueRow,
  QUEUE_GAP_MS,
  queueDropPlace,
  queueRowsFromMessages,
  queueSavePlan,
  queueStep,
  reconcileQueueRows,
  type PendingQueueMessage,
  type QueueLane,
  type QueueRow,
  type SentPrompt,
} from "@/features/smith/pending-queue"

function message(
  pendingId: string,
  text: string,
  streamingBehavior: QueueLane = "followUp"
): PendingQueueMessage {
  return { pendingId, text, images: [], streamingBehavior }
}

const texts = (rows: Array<QueueRow>) =>
  rows.map((row) => `${row.lane === "steer" ? "s" : "f"}:${row.text}`)

function reconcile(
  rows: Array<QueueRow>,
  messages: Array<PendingQueueMessage>,
  options: {
    sent?: Array<SentPrompt>
    removed?: Set<string>
    saving?: boolean
    now?: number
  } = {}
) {
  return reconcileQueueRows({
    rows,
    messages,
    sent: options.sent ?? [],
    removed: options.removed ?? new Set(),
    saving: options.saving ?? false,
    now: options.now ?? 0,
  })
}

const sent = (text: string, itemKey = `item-${text}`): SentPrompt => ({
  itemKey,
  text,
  imageCount: 0,
})

describe("queue rows", () => {
  it("shows the steers first and keeps the order in each lane", () => {
    const rows = queueRowsFromMessages([
      message("pending:1", "a"),
      message("pending:2", "b", "steer"),
      message("pending:3", "c"),
      message("pending:4", "d", "steer"),
    ])
    expect(texts(rows)).toEqual(["s:b", "s:d", "f:a", "f:c"])
  })

  it("keeps the row object when nothing changed", () => {
    const messages = [message("pending:1", "a"), message("pending:2", "b")]
    const rows = queueRowsFromMessages(messages)
    const next = reconcile(rows, messages).rows
    expect(next[0]).toBe(rows[0])
    expect(next[1]).toBe(rows[1])
  })

  it("keeps the key through a hold, a first ID and a new ID", () => {
    let rows = queueRowsFromMessages([message("optimistic:x", "a")])
    const { key } = rows[0]!
    for (const id of ["pending:7", "held:7", "pending:12"]) {
      rows = reconcile(rows, [message(id, "a")]).rows
      expect(rows).toHaveLength(1)
      expect(rows[0]).toMatchObject({ key, pendingId: id })
    }
  })

  it("lets a row go in the update that brings its message", () => {
    const rows = queueRowsFromMessages([
      message("pending:1", "a"),
      message("pending:2", "b"),
    ])
    const result = reconcile(rows, [message("pending:2", "b")], {
      sent: [sent("a")],
    })
    expect(texts(result.rows)).toEqual(["f:b"])
    expect(result.delivered).toEqual([{ key: rows[0]!.key, itemKey: "item-a" }])
    expect(result.sent).toEqual([])
  })

  it("sends one of two equal messages", () => {
    const rows = queueRowsFromMessages([
      message("pending:1", "go"),
      message("pending:2", "go"),
    ])
    const result = reconcile(rows, [message("pending:2", "go")], {
      sent: [sent("go")],
    })
    expect(result.rows.map((row) => row.key)).toEqual([rows[1]!.key])
  })

  it("keeps a row in its place until its message comes, but not for long", () => {
    const rows = queueRowsFromMessages([
      message("pending:1", "a"),
      message("pending:2", "b"),
      message("pending:3", "c"),
    ])
    const left = [message("pending:1", "a"), message("pending:3", "c")]
    const gap = reconcile(rows, left, { now: 1000 }).rows
    expect(texts(gap)).toEqual(["f:a", "f:b", "f:c"])
    expect(gap[1]!.leftAt).toBe(1000)
    const later = reconcile(gap, left, { now: 1000 + QUEUE_GAP_MS }).rows
    expect(texts(later)).toEqual(["f:a", "f:c"])
  })

  it("does not keep a row that the user removed", () => {
    const rows = queueRowsFromMessages([message("pending:1", "a")])
    const removed = new Set([rows[0]!.key])
    expect(reconcile(rows, [], { removed }).rows).toEqual([])
  })

  it("gives the new ID to the equal message that stays", () => {
    const rows = queueRowsFromMessages([
      message("pending:1", "go"),
      message("pending:2", "go"),
    ])
    const removed = new Set([rows[0]!.key])
    const next = reconcile(rows, [message("pending:3", "go")], { removed }).rows
    expect(next.map((row) => row.key)).toEqual([rows[1]!.key])
  })

  it("hides a sent message that the page still has while a save runs", () => {
    const messages = [message("pending:1", "a")]
    const rows = queueRowsFromMessages(messages)
    const result = reconcile(rows, messages, {
      saving: true,
      sent: [sent("a")],
    })
    expect(result.rows[0]!.sent).toBe(true)
  })

  it("leaves a message from another page alone", () => {
    const rows = queueRowsFromMessages([message("pending:1", "a")])
    const result = reconcile(rows, [message("pending:1", "a")], {
      sent: [sent("other")],
    })
    expect(result.sent).toEqual([sent("other")])
    expect(result.delivered).toEqual([])
  })
})

describe("queue places", () => {
  const rows = queueRowsFromMessages([
    message("pending:1", "a", "steer"),
    message("pending:2", "b", "steer"),
    message("pending:3", "c"),
    message("pending:4", "d"),
  ])
  const key = (text: string) => rows.find((row) => row.text === text)!.key

  it("steps in a lane and over its edge", () => {
    expect(queueStep(rows, key("b"), -1)).toEqual({ lane: "steer", index: 0 })
    expect(queueStep(rows, key("b"), 1)).toEqual({ lane: "followUp", index: 0 })
    expect(queueStep(rows, key("c"), -1)).toEqual({ lane: "steer", index: 2 })
    expect(queueStep(rows, key("a"), -1)).toBeNull()
    expect(queueStep(rows, key("d"), 1)).toBeNull()
  })

  it("finds the place of a drop from the lines and rows", () => {
    const slots = [
      { lane: "steer" as const },
      { lane: "followUp" as const },
      { key: "c" },
      { key: "d" },
    ]
    expect(queueDropPlace(slots, 3, 1)).toEqual({ lane: "steer", index: 0 })
    expect(queueDropPlace(slots, 3, 2)).toEqual({ lane: "followUp", index: 0 })
    expect(queueDropPlace(slots, 2, 3)).toEqual({ lane: "followUp", index: 1 })
    expect(queueDropPlace(slots, 0, 2)).toBeNull()
  })

  it("moves a row, and keeps the array when it stays", () => {
    expect(texts(placeQueueRow(rows, key("d"), "steer", 1))).toEqual([
      "s:a",
      "s:d",
      "s:b",
      "f:c",
    ])
    expect(placeQueueRow(rows, key("a"), "steer", 0)).toBe(rows)
  })
})

describe("queue changes", () => {
  it("finds the message queued last", () => {
    const rows = queueRowsFromMessages([
      message("pending:9", "new"),
      message("held:10", "newest", "steer"),
      message("pending:3", "old"),
    ])
    expect(mostRecentQueueKey(rows)).toBe(
      rows.find((row) => row.text === "newest")!.key
    )
    const optimistic = queueRowsFromMessages([
      message("optimistic:a", "now", "steer"),
      message("pending:9", "new"),
    ])
    expect(mostRecentQueueKey(optimistic)).toBe(optimistic[0]!.key)
    expect(mostRecentQueueKey([])).toBeUndefined()
  })

  it("saves only what still waits", () => {
    const rows = queueRowsFromMessages([
      message("pending:1", "a"),
      message("pending:2", "b"),
    ])
    const plan = queueSavePlan(rows, { type: "remove", key: rows[0]!.key })
    expect(plan).toMatchObject({
      rows: [{ pendingId: "pending:2" }],
      removedPendingIds: ["pending:1"],
    })
    const left = [{ ...rows[0]!, leftAt: 1 }, rows[1]!]
    expect(
      queueSavePlan(left, { type: "remove", key: left[0]!.key })
    ).toBeNull()
  })
})
