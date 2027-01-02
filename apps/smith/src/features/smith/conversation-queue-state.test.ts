import { describe, expect, it } from "vite-plus/test"

import {
  createConversationQueue,
  type QueueSaveResult,
} from "@/features/smith/conversation-queue-state"
import type {
  PendingQueueMessage,
  PendingQueueSaveRow,
  SentPrompt,
} from "@/features/smith/pending-queue"

function message(pendingId: string, text: string): PendingQueueMessage {
  return { pendingId, text, images: [], streamingBehavior: "followUp" }
}

function createPage(first: Array<PendingQueueMessage>) {
  let messages = first
  const sent: Array<SentPrompt> = []
  const messageListeners = new Set<() => void>()
  const sentListeners = new Set<() => void>()
  const page = {
    saves: [] as Array<{
      rows: Array<PendingQueueSaveRow>
      removed: Array<string>
      resume: boolean
    }>,
    lost: [] as Array<string>,
    delivered: [] as Array<string>,
    log: [] as Array<string>,
    wasPaused: false,
    refuse: false,
    gate: Promise.resolve() as Promise<void>,
    setMessages(next: Array<PendingQueueMessage>) {
      messages = next
      for (const listener of messageListeners) listener()
    },
    deliver(text: string, next: Array<PendingQueueMessage>) {
      sent.push({ itemKey: `item-${sent.length}`, text, imageCount: 0 })
      messages = next
      for (const listener of [...sentListeners, ...messageListeners]) listener()
    },
  }
  const subscribeTo = (listeners: Set<() => void>) => (add: () => void) => {
    listeners.add(add)
    return () => void listeners.delete(add)
  }
  const queue = createConversationQueue<string>({
    getMessages: () => messages,
    subscribeMessages: subscribeTo(messageListeners),
    getLastSent: () => sent.at(-1)?.itemKey,
    getSentAfter: (key) =>
      sent.slice(sent.findIndex((item) => item.itemKey === key) + 1),
    subscribeSent: subscribeTo(sentListeners),
    isDraft: () => false,
    target: () => "agent",
    save: async (_target, rows, removed, resume) => {
      page.saves.push({ rows, removed, resume })
      page.log.push("save")
      await page.gate
      if (page.refuse) return null
      const result: QueueSaveResult = {
        messages: rows.map((row, index) =>
          message(`pending:${100 * page.saves.length + index}`, row.text)
        ),
        missed: 0,
      }
      page.setMessages(result.messages)
      return result
    },
    hold: async () => {
      page.log.push("hold")
      return page.wasPaused ? null : async () => void page.log.push("resume")
    },
    answer: async (_target, pendingId, questionId) => {
      page.log.push(`answer ${pendingId} ${questionId}`)
      if (page.refuse) return false
      page.setMessages(messages.filter((item) => item.pendingId !== pendingId))
      return true
    },
    start: async () => void page.log.push("start"),
    onDelivered: ({ itemKey }) => page.delivered.push(itemKey),
    onEditLost: ({ text }) => page.lost.push(text),
  })
  const texts = () => queue.getSnapshot().rows.map((row) => row.text)
  const key = (text: string) =>
    queue.getSnapshot().rows.find((row) => row.text === text)!.key
  return { page, queue, texts, key }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 5))
const two = () => [message("pending:1", "a"), message("pending:2", "b")]

describe("conversation queue", () => {
  it("shows a change at once and brings the row back when it is refused", async () => {
    const { page, queue, texts, key } = createPage(two())
    queue.attach()
    page.refuse = true
    const done = queue.remove(key("a"))
    expect(texts()).toEqual(["b"])
    await done
    expect(texts()).toEqual(["a", "b"])
  })

  it("sends a message as the answer to a question and keeps the rest", async () => {
    const { page, queue, texts, key } = createPage(two())
    queue.attach()
    const done = queue.answer(key("a"), "q1")
    expect(texts()).toEqual(["b"])
    expect(await done).toBe(true)
    expect(texts()).toEqual(["b"])
    expect(page.log).toEqual(["answer pending:1 q1"])
    expect(page.saves).toHaveLength(0)
  })

  it("keeps a message in the queue when the question is closed", async () => {
    const { page, queue, texts, key } = createPage(two())
    queue.attach()
    page.refuse = true
    expect(await queue.answer(key("a"), "q1")).toBe(false)
    expect(texts()).toEqual(["a", "b"])
  })

  it("sends changes one after the other, with the new IDs", async () => {
    const { page, queue, texts, key } = createPage(two())
    queue.attach()
    let open = () => {}
    page.gate = new Promise((resolve) => (open = resolve))
    const first = queue.place(key("b"), "followUp", 0)
    const second = queue.remove(key("a"))
    expect(texts()).toEqual(["b"])
    await settle()
    expect(page.saves).toHaveLength(1)
    open()
    await Promise.all([first, second])
    expect(page.saves[1]).toMatchObject({ removed: ["pending:101"] })
    expect(texts()).toEqual(["b"])
  })

  it("swaps a waiting row for its message in one update", () => {
    const { page, queue, texts } = createPage(two())
    queue.attach()
    page.deliver("a", [message("pending:2", "b")])
    expect(texts()).toEqual(["b"])
    expect(page.delivered).toEqual(["item-0"])
  })

  it("holds the queue for an edit and saves with a resume", async () => {
    const { page, queue, texts, key } = createPage(two())
    queue.attach()
    const edited = key("a")
    expect(queue.beginEdit(edited)).toBe(true)
    expect(queue.beginEdit(key("b"))).toBe(false)
    expect(queue.getSnapshot()).toMatchObject({
      editKey: edited,
      holding: true,
    })
    await settle()
    page.setMessages([message("held:1", "a"), message("held:2", "b")])
    queue.setDraft({ text: "a2", images: [] })
    queue.saveEdit()
    expect(texts()).toEqual(["a2", "b"])
    await settle()
    expect(page.log).toEqual(["hold", "save"])
    expect(page.saves[0]).toMatchObject({ resume: true })
    expect(queue.getSnapshot().holding).toBe(false)
  })

  it("resumes after a cancel, but not a queue that was paused before", async () => {
    for (const wasPaused of [false, true]) {
      const { page, queue, key } = createPage(two())
      page.wasPaused = wasPaused
      queue.attach()
      queue.beginEdit(key("a"))
      queue.cancelEdit()
      await settle()
      expect(page.log).toEqual(wasPaused ? ["hold"] : ["hold", "resume"])
    }
  })

  it("resumes when the page leaves the agent during an edit", async () => {
    const { page, queue, key } = createPage(two())
    const detach = queue.attach()
    queue.beginEdit(key("a"))
    queue.setDraft({ text: "a2", images: [] })
    detach()
    await settle()
    expect(page.log).toEqual(["hold", "resume"])
    expect(queue.getSnapshot().editKey).toBeUndefined()
  })

  it("gives the text back when the edited message leaves", async () => {
    const { page, queue, key } = createPage(two())
    queue.attach()
    queue.beginEdit(key("a"))
    queue.setDraft({ text: "a2", images: [] })
    page.deliver("a", [message("pending:2", "b")])
    await settle()
    expect(page.lost).toEqual(["a2"])
    expect(page.log).toEqual(["hold", "resume"])
  })

  it("gives the text back when the save is refused", async () => {
    const { page, queue, texts, key } = createPage(two())
    queue.attach()
    page.refuse = true
    queue.beginEdit(key("a"))
    queue.setDraft({ text: "a2", images: [] })
    queue.saveEdit()
    await settle()
    expect(page.lost).toEqual(["a2"])
    expect(page.log).toEqual(["hold", "save", "resume"])
    expect(texts()).toEqual(["a", "b"])
  })

  it("removes a message that the edit made empty", async () => {
    const { page, queue, texts, key } = createPage(two())
    queue.attach()
    queue.beginEdit(key("a"))
    queue.setDraft({ text: " ", images: [] })
    queue.saveEdit()
    expect(texts()).toEqual(["b"])
    await settle()
    expect(page.saves[0]).toMatchObject({
      removed: ["pending:1"],
      resume: true,
    })
  })
})
