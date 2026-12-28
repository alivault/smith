import type { PromptImage } from "@/lib/smith"
import {
  applyQueueChange,
  isOptimisticPendingId,
  QUEUE_GAP_MS,
  queueRowsFromMessages,
  queueSavePlan,
  reconcileQueueRows,
  type PendingQueueMessage,
  type PendingQueueSaveRow,
  type QueueChange,
  type QueueRow,
  type SentPrompt,
} from "@/features/smith/pending-queue"

/**
 * The waiting messages of one agent, for the end of its conversation. The
 * owner of the queue is the page's store, which follows the server. This
 * object only gives each message a key that stays the same, lays the changes
 * that the server does not have yet over it, and sends them one after the
 * other: each save gives the prompts new IDs, so two saves at the same time
 * would lose one of them.
 *
 * It has no React in it: `conversation-queue.tsx` draws it.
 */
export type QueueSource<Target> = {
  /** The queue of the page, or null while the page shows another agent. */
  getMessages: () => Array<PendingQueueMessage> | null
  subscribeMessages: (listener: () => void) => () => void
  /** The key of the last user message of the conversation. */
  getLastSent: () => string | undefined
  /** The user messages after the one with this key. */
  getSentAfter: (itemKey: string | undefined) => Array<SentPrompt>
  subscribeSent: (listener: () => void) => () => void
  /** The agent does not exist yet: the queue is only on this page. */
  isDraft: () => boolean
  target: () => Target
  save: (
    target: Target,
    rows: Array<PendingQueueSaveRow>,
    removedPendingIds: Array<string>,
    resume: boolean
  ) => Promise<QueueSaveResult | null>
  hold: (target: Target) => Promise<(() => Promise<void>) | null>
  start: () => Promise<unknown>
  /** A waiting message became a message of the conversation. */
  onDelivered: (row: { key: string; itemKey: string }) => void
  /** The edited message left the queue before the save. */
  onEditLost: (draft: { text: string; images: Array<PromptImage> }) => void
}

/** `missed`: how many of the prompts were sent before the save. */
export type QueueSaveResult = {
  messages: Array<PendingQueueMessage>
  missed: number
}

export type QueueSnapshot = {
  rows: Array<QueueRow>
  /** The row that is edited. */
  editKey?: string
  /**
   * An edit holds the queue, or its save or resume still runs. The queue
   * then looks paused, but it is not.
   */
  holding: boolean
}

type EditDraft = { text: string; images: Array<PromptImage> }

/** The longest wait for the server ID of a prompt that is on its way. */
const SERVER_ID_WAIT_MS = 15_000

export function createConversationQueue<Target>(source: QueueSource<Target>) {
  const listeners = new Set<() => void>()
  const now = () => Date.now()

  let messages = source.getMessages() ?? []
  let rows = queueRowsFromMessages(messages)
  let lastSent = source.getLastSent()
  /** Messages of the conversation that no waiting row was for, so far. */
  let unknownSent: Array<SentPrompt & { at: number }> = []
  let changes: Array<QueueChange> = []
  const removed = new Set<string>()
  let saving = false
  let attached = false
  let gapTimer: ReturnType<typeof setTimeout> | undefined
  let edit: {
    key: string
    original: EditDraft
    draft: EditDraft
    hold: Promise<(() => Promise<void>) | null>
  } | null = null
  /** Holds whose save or resume still runs. */
  let ending = 0
  let snapshot: QueueSnapshot = { rows, holding: false }

  function publish() {
    let shown = rows.filter((row) => !row.sent)
    for (const change of changes) shown = applyQueueChange(shown, change)
    const holding = edit !== null || ending > 0
    const same =
      shown.length === snapshot.rows.length &&
      shown.every((row, index) => row === snapshot.rows[index])
    if (
      same &&
      snapshot.editKey === edit?.key &&
      snapshot.holding === holding
    ) {
      return
    }
    snapshot = {
      rows: same ? snapshot.rows : shown,
      ...(edit ? { editKey: edit.key } : {}),
      holding,
    }
    for (const listener of listeners) listener()
  }

  function update() {
    const next = attached ? source.getMessages() : messages
    // The page shows another agent: this queue is about to go.
    if (!next) return
    messages = next
    const sentKey = attached ? source.getLastSent() : lastSent
    if (sentKey !== lastSent) {
      const at = now()
      unknownSent.push(
        ...source.getSentAfter(lastSent).map((prompt) => ({ ...prompt, at }))
      )
      lastSent = sentKey
    }
    const result = reconcileQueueRows({
      rows,
      messages,
      sent: unknownSent,
      removed,
      saving,
      now: now(),
    })
    rows = result.rows
    // A message that left the queue comes with its row at most this late.
    unknownSent = unknownSent.filter(
      (prompt) =>
        now() - prompt.at < QUEUE_GAP_MS &&
        result.sent.some((other) => other.itemKey === prompt.itemKey)
    )
    for (const row of result.delivered) source.onDelivered(row)

    clearTimeout(gapTimer)
    const gaps = rows.flatMap((row) => row.leftAt ?? [])
    if (gaps.length > 0) {
      gapTimer = setTimeout(
        update,
        Math.max(0, Math.min(...gaps) + QUEUE_GAP_MS - now())
      )
    }

    if (edit) {
      const key = edit.key
      const row = rows.find((entry) => entry.key === key)
      if (!row || row.sent) loseEdit()
    }
    publish()
  }

  /** Work goes to the server one at a time, in the order of the user. */
  let work: Promise<unknown> = Promise.resolve()
  function enqueue<T>(task: () => Promise<T>) {
    const result = work.then(task)
    work = result.catch(() => undefined)
    return result
  }

  /** A prompt queued just now has no server ID yet, and cannot be changed. */
  async function serverIds() {
    if (source.isDraft()) return
    const waits = () =>
      attached &&
      (source.getMessages() ?? []).some((message) =>
        isOptimisticPendingId(message.pendingId)
      )
    if (!waits()) return
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer)
        unsubscribe()
        resolve()
      }
      const timer = setTimeout(done, SERVER_ID_WAIT_MS)
      const unsubscribe = source.subscribeMessages(() => {
        if (!waits()) done()
      })
    })
  }

  function change(next: QueueChange, hold?: Promise<unknown>) {
    changes = [...changes, next]
    if (next.type === "remove") removed.add(next.key)
    const target = source.target()
    publish()
    return enqueue(async () => {
      // Whether the server took the change; an edit is lost otherwise.
      let taken = false
      let failed = false
      try {
        await serverIds()
        const resume = hold ? (await hold) !== null : false
        const plan = queueSavePlan(
          rows.filter(
            (row) => source.isDraft() || !isOptimisticPendingId(row.pendingId)
          ),
          next
        )
        if (plan) {
          saving = true
          const saved = await source.save(
            target,
            plan.rows,
            plan.removedPendingIds,
            resume
          )
          failed = saved === null
          taken =
            saved !== null &&
            (saved.missed === 0 ||
              next.type !== "edit" ||
              saved.messages.some((message) => message.text === next.text))
          if (saved && !attached) messages = saved.messages
        }
        // Without a save, the queue is still held.
        if (hold && (!plan || failed)) await hold.then(resumeWith)
      } finally {
        saving = false
        changes = changes.filter((entry) => entry !== next)
        if (failed) removed.delete(next.key)
        update()
      }
      return taken
    })
  }

  function resumeWith(resume: unknown) {
    return typeof resume === "function"
      ? (resume as () => Promise<void>)()
      : undefined
  }

  /** End the hold of an edit without a save. */
  function release(hold: Promise<unknown>) {
    ending += 1
    void enqueue(() => hold.then(resumeWith)).finally(() => {
      ending -= 1
      publish()
    })
  }

  function endEdit() {
    const ended = edit
    edit = null
    return ended
  }

  function loseEdit() {
    const ended = endEdit()
    if (!ended) return
    release(ended.hold)
    if (attached && draftChanged(ended)) source.onEditLost(ended.draft)
  }

  function draftChanged({ draft, original }: NonNullable<typeof edit>) {
    return draft.text !== original.text || draft.images !== original.images
  }

  return {
    getSnapshot: () => snapshot,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    /** Follow the page while it shows this agent. */
    attach: () => {
      attached = true
      const stops = [
        source.subscribeMessages(update),
        source.subscribeSent(() => {
          if (source.getLastSent() !== lastSent) update()
        }),
      ]
      update()
      return () => {
        for (const stop of stops) stop()
        clearTimeout(gapTimer)
        attached = false
        // The agent can continue: nobody edits its queue now.
        const ended = endEdit()
        if (ended) release(ended.hold)
        publish()
      }
    },
    remove: (key: string) => change({ type: "remove", key }),
    place: (key: string, lane: QueueRow["lane"], index: number) =>
      change({ type: "place", key, lane, index }),
    /** Start a paused queue. */
    start: () =>
      enqueue(async () => {
        await source.start()
      }),
    /** Open the edit of a row, and hold the queue meanwhile. */
    beginEdit: (key: string) => {
      const row = snapshot.rows.find((entry) => entry.key === key)
      if (!row || edit) return false
      const original = { text: row.text, images: row.images }
      const target = source.target()
      edit = {
        key,
        original,
        draft: original,
        hold: enqueue(async () => {
          await serverIds()
          return source.isDraft() ? null : source.hold(target)
        }).catch(() => null),
      }
      publish()
      return true
    },
    /** What the user wrote so far. */
    setDraft: (draft: EditDraft) => {
      if (edit) edit.draft = draft
    },
    cancelEdit: () => {
      const ended = endEdit()
      if (!ended) return
      release(ended.hold)
      publish()
    },
    /** Save the draft. An empty message leaves the queue. */
    saveEdit: () => {
      const ended = endEdit()
      if (!ended) return
      if (!draftChanged(ended)) {
        release(ended.hold)
        publish()
        return
      }
      const { text, images } = ended.draft
      ending += 1
      void change(
        !text.trim() && images.length === 0
          ? { type: "remove", key: ended.key }
          : {
              type: "edit",
              key: ended.key,
              text,
              images,
              imagesChanged: images !== ended.original.images,
            },
        ended.hold
      )
        .then((taken) => {
          if (!taken && attached) source.onEditLost(ended.draft)
        })
        .finally(() => {
          ending -= 1
          publish()
        })
    },
  }
}

export type ConversationQueueState = ReturnType<typeof createConversationQueue>
