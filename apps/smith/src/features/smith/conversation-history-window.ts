import type { ConversationItem } from "@/lib/smith"

export const HISTORY_PAGE_SIZE = 50

export const UNLOAD_KEEP_ITEMS = 150

export type HistoryLoadKind = "older" | "first" | "forward"

export type HistoryWindow = {
  headItems: Array<ConversationItem>
  historyOffset: number
}

export type HistoryPage = {
  offset: number
  items: Array<ConversationItem>
}

export function historyGapCount(headCount: number, historyOffset: number) {
  if (headCount === 0) return 0
  return Math.max(0, historyOffset - headCount)
}

export function hasFirstHistoryItem(window: HistoryWindow) {
  return window.historyOffset === 0 || window.headItems.length > 0
}

export function reconcileHistoryHead(
  headItems: Array<ConversationItem>,
  historyOffset: number,
  totalCount: number
) {
  if (headItems.length === 0) return headItems
  if (historyOffset <= 0 || totalCount < headItems.length) return []
  return headItems.length > historyOffset
    ? headItems.slice(0, historyOffset)
    : headItems
}

export function firstHeadPageRequest(
  window: HistoryWindow,
  pageSize = HISTORY_PAGE_SIZE
) {
  if (hasFirstHistoryItem(window)) return null
  return { after: 0, limit: Math.min(pageSize, window.historyOffset) }
}

export function nextHeadPageRequest(
  window: HistoryWindow,
  pageSize = HISTORY_PAGE_SIZE
) {
  const after = window.headItems.length
  const limit = Math.min(pageSize, window.historyOffset - after)
  return limit > 0 ? { after, limit } : null
}

export function olderTailPageRequest(
  window: HistoryWindow,
  pageSize = HISTORY_PAGE_SIZE
) {
  const before = window.historyOffset
  const limit = Math.min(pageSize, before - window.headItems.length)
  return limit > 0 ? { before, limit } : null
}

export function appendHeadPage(window: HistoryWindow, page: HistoryPage) {
  if (page.offset !== window.headItems.length) return undefined
  const room = Math.max(0, window.historyOffset - page.offset)
  const items = page.items.slice(0, room)
  return items.length > 0 ? [...window.headItems, ...items] : window.headItems
}

export function prependTailPage(
  window: HistoryWindow & { items: Array<ConversationItem> },
  page: HistoryPage
) {
  const skip = Math.max(0, window.headItems.length - page.offset)
  const items = page.items.slice(skip)
  return {
    items: [...items, ...window.items],
    historyOffset: page.offset + skip,
  }
}

export function hasItemsToUnload(options: {
  headCount: number
  historyOffset: number
  historyTotalCount: number
}) {
  return (
    options.headCount > 0 ||
    options.historyTotalCount - options.historyOffset >=
      UNLOAD_KEEP_ITEMS + HISTORY_PAGE_SIZE
  )
}

type IsLocalItem = (item: ConversationItem) => boolean

export function unloadStarts(
  items: Array<ConversationItem>,
  isLocal: IsLocalItem
) {
  const starts: Array<ConversationItem> = []
  let kept = 0
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index]
    if (!item || isLocal(item)) continue
    kept += 1
    if (kept >= UNLOAD_KEEP_ITEMS && item.kind === "user") starts.push(item)
  }
  return starts
}

export function unloadBefore(
  window: { items: Array<ConversationItem>; historyOffset: number },
  start: ConversationItem,
  isLocal: IsLocalItem
) {
  const index = window.items.indexOf(start)
  if (index < 0) return undefined
  const removed = window.items.slice(0, index)
  return {
    items: window.items.slice(index),
    headItems: [] as Array<ConversationItem>,
    historyOffset:
      window.historyOffset + removed.filter((item) => !isLocal(item)).length,
  }
}
