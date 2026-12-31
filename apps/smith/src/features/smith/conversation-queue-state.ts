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

export type QueueSource<Target> = {
  getMessages: () => Array<PendingQueueMessage> | null
  subscribeMessages: (listener: () => void) => () => void
  getLastSent: () => string | undefined
  getSentAfter: (itemKey: string | undefined) => Array<SentPrompt>
  subscribeSent: (listener: () => void) => () => void
  isDraft: () => boolean
  target: () => Target
  save: (
    target: Target,
    rows: Array<PendingQueueSaveRow>,
    removedPendingIds: Array<string>,
    resume: boolean
  ) => Promise<QueueSaveResult | null>
  hold: (target: Target) => Promise<(() => Promise<void>) | null>
  answer: (
    target: Target,
    pendingId: string,
    questionId: string
  ) => Promise<boolean>
  start: () => Promise<unknown>
  onDelivered: (row: { key: string; itemKey: string }) => void
  onEditLost: (draft: { text: string; images: Array<PromptImage> }) => void
}

export type QueueSaveResult = {
  messages: Array<PendingQueueMessage>
  missed: number
}

export type QueueSnapshot = {
  rows: Array<QueueRow>
  editKey?: string
  holding: boolean
}

type EditDraft = { text: string; images: Array<PromptImage> }

const SERVER_ID_WAIT_MS = 15_000

export function createConversationQueue<Target>(source: QueueSource<Target>) {
  const listeners = new Set<() => void>()
  const now = () => Date.now()

  let messages = source.getMessages() ?? []
  let rows = queueRowsFromMessages(messages)
  let lastSent = source.getLastSent()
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

  let work: Promise<unknown> = Promise.resolve()
  function enqueue<T>(task: () => Promise<T>) {
    const result = work.then(task)
    work = result.catch(() => undefined)
    return result
  }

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

  function answer(key: string, questionId: string) {
    const next: QueueChange = { type: "remove", key }
    changes = [...changes, next]
    removed.add(key)
    const target = source.target()
    publish()
    return enqueue(async () => {
      let answered = false
      try {
        await serverIds()
        const row = rows.find((entry) => entry.key === key)
        if (row && !row.sent && !isOptimisticPendingId(row.pendingId)) {
          answered = await source.answer(target, row.pendingId, questionId)
          if (answered && !attached)
            messages = messages.filter(
              (message) => message.pendingId !== row.pendingId
            )
        }
      } finally {
        changes = changes.filter((entry) => entry !== next)
        if (!answered) removed.delete(key)
        update()
      }
      return answered
    })
  }

  function resumeWith(resume: unknown) {
    return typeof resume === "function"
      ? (resume as () => Promise<void>)()
      : undefined
  }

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
        const ended = endEdit()
        if (ended) release(ended.hold)
        publish()
      }
    },
    remove: (key: string) => change({ type: "remove", key }),
    place: (key: string, lane: QueueRow["lane"], index: number) =>
      change({ type: "place", key, lane, index }),
    answer,
    start: () =>
      enqueue(async () => {
        await source.start()
      }),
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
    setDraft: (draft: EditDraft) => {
      if (edit) edit.draft = draft
    },
    cancelEdit: () => {
      const ended = endEdit()
      if (!ended) return
      release(ended.hold)
      publish()
    },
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
