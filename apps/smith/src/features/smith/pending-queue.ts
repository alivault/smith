import type { PromptImage } from "@/lib/smith"

export type QueueLane = "steer" | "followUp"

export type PendingQueueMessage = {
  pendingId: string
  text: string
  images: Array<PromptImage>
  streamingBehavior: QueueLane
}

export type PendingQueueSaveRow = {
  pendingId: string
  text: string
  images: Array<PromptImage>
  imagesChanged?: boolean
  streamingBehavior: QueueLane
}

export type QueueRow = {
  key: string
  pendingId: string
  text: string
  images: Array<PromptImage>
  lane: QueueLane
  leftAt?: number
  sent?: boolean
}

export type QueueChange =
  | { type: "remove"; key: string }
  | { type: "place"; key: string; lane: QueueLane; index: number }
  | {
      type: "edit"
      key: string
      text: string
      images: Array<PromptImage>
      imagesChanged: boolean
    }

export type SentPrompt = { itemKey: string; text: string; imageCount: number }

export const QUEUE_GAP_MS = 500

export function queueIdentity(pendingId: string) {
  return pendingId.replace(/^(pending|held):/, "")
}

export function isHeldPendingId(pendingId: string) {
  return pendingId.startsWith("held:")
}

export function isOptimisticPendingId(pendingId: string) {
  return pendingId.startsWith("optimistic:")
}

let rowCounter = 0

function newRow(message: PendingQueueMessage): QueueRow {
  rowCounter += 1
  return {
    key: `queued-${rowCounter}`,
    pendingId: message.pendingId,
    text: message.text,
    images: message.images,
    lane: message.streamingBehavior,
  }
}

export function orderQueueRows<T extends { lane: QueueLane }>(
  rows: Array<T>
): Array<T> {
  return [...laneRows(rows, "steer"), ...laneRows(rows, "followUp")]
}

export function laneRows<T extends { lane: QueueLane }>(
  rows: Array<T>,
  lane: QueueLane
) {
  return rows.filter((row) => row.lane === lane)
}

export function queueRowsFromMessages(messages: Array<PendingQueueMessage>) {
  return orderQueueRows(messages.map(newRow))
}

function sameImages(left: Array<PromptImage>, right: Array<PromptImage>) {
  return (
    left === right ||
    (left.length === right.length &&
      left.every(
        (image, index) => image.previewUrl === right[index]!.previewUrl
      ))
  )
}

function updatedRow(row: QueueRow, message: PendingQueueMessage): QueueRow {
  const images = sameImages(row.images, message.images)
    ? row.images
    : message.images
  if (
    row.leftAt === undefined &&
    row.pendingId === message.pendingId &&
    row.text === message.text &&
    row.lane === message.streamingBehavior &&
    row.images === images
  ) {
    return row
  }
  return {
    key: row.key,
    pendingId: message.pendingId,
    text: message.text,
    images,
    lane: message.streamingBehavior,
    ...(row.sent ? { sent: true } : {}),
  }
}

export function reconcileQueueRows({
  rows,
  messages,
  sent,
  removed,
  saving,
  now,
}: {
  rows: Array<QueueRow>
  messages: Array<PendingQueueMessage>
  sent: Array<SentPrompt>
  removed: ReadonlySet<string>
  saving: boolean
  now: number
}): {
  rows: Array<QueueRow>
  sent: Array<SentPrompt>
  delivered: Array<{ key: string; itemKey: string }>
} {
  const rest = [...messages]
  const matched = new Map<string, PendingQueueMessage>()
  const match = (
    row: QueueRow,
    same: (message: PendingQueueMessage) => boolean
  ) => {
    if (matched.has(row.key)) return
    const index = rest.findIndex(same)
    if (index === -1) return
    matched.set(row.key, rest[index]!)
    rest.splice(index, 1)
  }
  const sameContent = (
    row: QueueRow,
    other: { text: string; imageCount: number }
  ) => row.text === other.text && row.images.length === other.imageCount
  const contentOf = (message: PendingQueueMessage) => ({
    text: message.text,
    imageCount: message.images.length,
  })

  for (const row of rows) {
    const identity = queueIdentity(row.pendingId)
    match(row, (message) => queueIdentity(message.pendingId) === identity)
  }
  const rank = (row: QueueRow) => (removed.has(row.key) ? 1 : row.sent ? 2 : 0)
  for (const turn of [0, 1, 2]) {
    for (const anyLane of [false, true]) {
      for (const row of rows) {
        if (rank(row) !== turn) continue
        match(
          row,
          (message) =>
            sameContent(row, contentOf(message)) &&
            (anyLane || message.streamingBehavior === row.lane)
        )
      }
    }
  }

  const delivered = new Map<string, string>()
  const unknown = sent.filter((prompt) => {
    const waits = (row: QueueRow) =>
      !row.sent && !delivered.has(row.key) && sameContent(row, prompt)
    const row =
      rows.find((entry) => waits(entry) && !matched.has(entry.key)) ??
      (saving ? rows.find(waits) : undefined)
    if (!row) return true
    delivered.set(row.key, prompt.itemKey)
    return false
  })

  const byMessage = new Map<PendingQueueMessage, QueueRow>()
  for (const row of rows) {
    const message = matched.get(row.key)
    if (!message) continue
    const next = updatedRow(row, message)
    byMessage.set(
      message,
      delivered.has(row.key) ? { ...next, sent: true } : next
    )
  }
  const next = messages.map(
    (message) => byMessage.get(message) ?? newRow(message)
  )

  rows.forEach((row, index) => {
    if (matched.has(row.key) || delivered.has(row.key)) return
    if (row.sent || removed.has(row.key)) return
    const leftAt = row.leftAt ?? now
    if (now - leftAt >= QUEUE_GAP_MS) return
    const stays = row.leftAt === undefined ? { ...row, leftAt } : row
    const above = rows
      .slice(0, index)
      .findLast((entry) => next.some((other) => other.key === entry.key))
    const at = above ? next.findIndex((other) => other.key === above.key) : -1
    next.splice(at + 1, 0, stays)
  })

  return {
    rows: orderQueueRows(next),
    sent: unknown,
    delivered: [...delivered].map(([key, itemKey]) => ({ key, itemKey })),
  }
}

export function mostRecentQueueKey(rows: Array<QueueRow>) {
  let best: { key: string; id: number } | undefined
  for (const row of rows) {
    if (isOptimisticPendingId(row.pendingId)) continue
    const match = /^(?:pending|held):(\d+)$/.exec(row.pendingId)
    const id = match ? Number(match[1]) : Number.NaN
    if (Number.isFinite(id) && (!best || id > best.id)) {
      best = { key: row.key, id }
    }
  }
  const newest = rows.findLast((row) => isOptimisticPendingId(row.pendingId))
  return newest?.key ?? best?.key ?? rows.at(-1)?.key
}

export function queueStep(
  rows: Array<QueueRow>,
  key: string,
  direction: -1 | 1
): { lane: QueueLane; index: number } | null {
  const row = rows.find((entry) => entry.key === key)
  if (!row) return null
  const lane = laneRows(rows, row.lane)
  const index = lane.indexOf(row) + direction
  if (index >= 0 && index < lane.length) return { lane: row.lane, index }
  if (direction === -1 && row.lane === "followUp") {
    return { lane: "steer", index: laneRows(rows, "steer").length }
  }
  if (direction === 1 && row.lane === "steer") {
    return { lane: "followUp", index: 0 }
  }
  return null
}

export function queueDropPlace(
  slots: Array<{ lane: QueueLane } | { key: string }>,
  from: number,
  to: number
): { lane: QueueLane; index: number } | null {
  const next = [...slots]
  const [moved] = next.splice(from, 1)
  if (!moved || !("key" in moved)) return null
  let lane: QueueLane | null = null
  let index = 0
  for (const slot of next.slice(0, to)) {
    if ("lane" in slot) {
      lane = slot.lane
      index = 0
    } else index += 1
  }
  return lane ? { lane, index } : null
}

export function placeQueueRow(
  rows: Array<QueueRow>,
  key: string,
  lane: QueueLane,
  index: number
): Array<QueueRow> {
  const row = rows.find((entry) => entry.key === key)
  if (!row) return rows

  const rest = rows.filter((entry) => entry !== row)
  const target = laneRows(rest, lane)
  const position = Math.max(0, Math.min(index, target.length))
  if (row.lane === lane && laneRows(rows, lane).indexOf(row) === position) {
    return rows
  }

  target.splice(position, 0, row.lane === lane ? row : { ...row, lane })
  return lane === "steer"
    ? [...target, ...laneRows(rest, "followUp")]
    : [...laneRows(rest, "steer"), ...target]
}

export function applyQueueChange(
  rows: Array<QueueRow>,
  change: QueueChange
): Array<QueueRow> {
  if (change.type === "remove") {
    return rows.some((row) => row.key === change.key)
      ? rows.filter((row) => row.key !== change.key)
      : rows
  }
  if (change.type === "place") {
    return placeQueueRow(rows, change.key, change.lane, change.index)
  }
  return rows.map((row) =>
    row.key !== change.key ||
    (row.text === change.text && row.images === change.images)
      ? row
      : { ...row, text: change.text, images: change.images }
  )
}

export function queueSavePlan(
  rows: Array<QueueRow>,
  change: QueueChange
): {
  rows: Array<PendingQueueSaveRow>
  removedPendingIds: Array<string>
} | null {
  const waiting = rows.filter((row) => row.leftAt === undefined && !row.sent)
  const changed = waiting.find((row) => row.key === change.key)
  if (!changed) return null
  return {
    rows: applyQueueChange(waiting, change).map((row) => ({
      pendingId: row.pendingId,
      text: row.text,
      images: row.images,
      ...(change.type === "edit" &&
      change.imagesChanged &&
      row.key === change.key
        ? { imagesChanged: true }
        : {}),
      streamingBehavior: row.lane,
    })),
    removedPendingIds: change.type === "remove" ? [changed.pendingId] : [],
  }
}
