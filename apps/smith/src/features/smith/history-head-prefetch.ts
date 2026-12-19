import {
  HISTORY_PAGE_SIZE,
  firstHeadPageRequest,
  type HistoryPage,
  type HistoryWindow,
} from "@/features/smith/conversation-history-window"

// "Jump to first message" in a long conversation needs the first page of
// the history (the head). The page loads in the background before the
// click: when the conversation is idle, and when the pointer comes to the
// button. The click then shows the head and scrolls in the same frame.

/**
 * The head items that render in one task. The rows of a whole page take
 * 100 ms on a slow phone, and only the first rows are in view after a jump
 * to the first message.
 */
export const HEAD_RENDER_CHUNK = 10

/** Load the head when idle only for conversations of at least this many items. */
export const HEAD_PREFETCH_MIN_ITEMS = 500

export type HeadPrefetchState = HistoryWindow & {
  agentId?: string
  agentKey?: string
  draft?: boolean
  historyTotalCount?: number
}

export type HeadPage = HistoryPage & { totalCount: number }

type Entry = {
  agentId: string
  agentKey: string
  promise: Promise<HeadPage | null>
  page?: HeadPage
  failed?: boolean
}

function agentOf(state: HeadPrefetchState) {
  const agentId = state.agentId?.trim()
  if (state.draft || !agentId || !state.agentKey) return null
  return { agentId, agentKey: state.agentKey }
}

/** Whether the head of this conversation should load when the page is idle. */
export function shouldPrefetchHeadWhenIdle(
  state: HeadPrefetchState,
  minItems = HEAD_PREFETCH_MIN_ITEMS
) {
  return (
    agentOf(state) !== null &&
    firstHeadPageRequest(state) !== null &&
    (state.historyTotalCount ?? 0) >= minItems
  )
}

/**
 * Keeps the first page of one agent (the one that the view shows). The page
 * does not change: entries only add to the end of a history, and an edit
 * makes a new agent.
 */
export function createHeadPrefetcher(
  fetchPage: (agentId: string, limit: number) => Promise<HeadPage>
) {
  let entry: Entry | null = null

  const matches = (state: HeadPrefetchState) => {
    const agent = agentOf(state)
    return agent &&
      entry?.agentId === agent.agentId &&
      entry.agentKey === agent.agentKey
      ? entry
      : null
  }

  return {
    /** Start the load of the head of `state`'s agent, if it needs one. */
    prefetch(state: HeadPrefetchState) {
      const agent = agentOf(state)
      if (!agent || firstHeadPageRequest(state) === null) return
      const current = matches(state)
      if (current && !current.failed) return
      const next: Entry = {
        ...agent,
        promise: fetchPage(agent.agentId, HISTORY_PAGE_SIZE).then(
          (page) => {
            next.page = page
            return page
          },
          () => {
            next.failed = true
            return null
          }
        ),
      }
      entry = next
    },
    /** The loaded head of `state`'s agent, or undefined. */
    ready(state: HeadPrefetchState): HeadPage | undefined {
      const page = matches(state)?.page
      return page && page.offset === 0 ? page : undefined
    },
    /** The running load of the head of `state`'s agent, or undefined. */
    pending(state: HeadPrefetchState): Promise<HeadPage | null> | undefined {
      const current = matches(state)
      return current && !current.page && !current.failed
        ? current.promise
        : undefined
    },
  }
}

export type HeadPrefetcher = ReturnType<typeof createHeadPrefetcher>

/**
 * The next part of the head from the loaded first page: the items from
 * `after` on, at most `chunk`. `more` tells whether the page has items after
 * them. Undefined when the page does not have the item at `after`.
 */
export function headChunk(
  page: HeadPage | undefined,
  after: number,
  chunk = HEAD_RENDER_CHUNK
) {
  if (!page || page.offset !== 0 || after >= page.items.length) return undefined
  const items = page.items.slice(after, after + chunk)
  return {
    offset: after,
    items,
    more: after + items.length < page.items.length,
  }
}
