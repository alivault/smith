import {
  HISTORY_PAGE_SIZE,
  firstHeadPageRequest,
  type HistoryPage,
  type HistoryWindow,
} from "@/features/smith/conversation-history-window"

export const HEAD_RENDER_CHUNK = 10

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
    ready(state: HeadPrefetchState): HeadPage | undefined {
      const page = matches(state)?.page
      return page && page.offset === 0 ? page : undefined
    },
    pending(state: HeadPrefetchState): Promise<HeadPage | null> | undefined {
      const current = matches(state)
      return current && !current.page && !current.failed
        ? current.promise
        : undefined
    },
  }
}

export type HeadPrefetcher = ReturnType<typeof createHeadPrefetcher>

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
