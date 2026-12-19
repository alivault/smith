import { describe, expect, test } from "vite-plus/test"

import {
  createHeadPrefetcher,
  headChunk,
  HEAD_PREFETCH_MIN_ITEMS,
  shouldPrefetchHeadWhenIdle,
  type HeadPage,
  type HeadPrefetchState,
} from "@/features/smith/history-head-prefetch"
import type { ConversationItem } from "@/lib/smith"

function item(index: number): ConversationItem {
  return {
    kind: "user",
    itemKey: `item-${index}`,
    text: `message ${index}`,
    images: [],
  } as ConversationItem
}

function page(count: number): HeadPage {
  return {
    offset: 0,
    items: Array.from({ length: count }, (_, index) => item(index)),
    totalCount: 30_000,
  }
}

const longAgent: HeadPrefetchState = {
  agentId: "s1",
  agentKey: "smith:s1",
  historyOffset: 29_900,
  historyTotalCount: 30_000,
  headItems: [],
}

/** A fetch whose answers the test gives. */
function controlledFetch() {
  const calls: Array<{
    agentId: string
    limit: number
    resolve: (page: HeadPage) => void
    reject: (error: Error) => void
  }> = []
  const fetchPage = (agentId: string, limit: number) =>
    new Promise<HeadPage>((resolve, reject) => {
      calls.push({ agentId, limit, resolve, reject })
    })
  return { calls, fetchPage }
}

describe("shouldPrefetchHeadWhenIdle", () => {
  test("only for a long conversation whose first page is not shown", () => {
    expect(shouldPrefetchHeadWhenIdle(longAgent)).toBe(true)
    expect(
      shouldPrefetchHeadWhenIdle({
        ...longAgent,
        historyOffset: 50,
        historyTotalCount: HEAD_PREFETCH_MIN_ITEMS - 1,
      })
    ).toBe(false)
    // The head shows already, or all items are in the tail.
    expect(
      shouldPrefetchHeadWhenIdle({ ...longAgent, headItems: [item(0)] })
    ).toBe(false)
    expect(shouldPrefetchHeadWhenIdle({ ...longAgent, historyOffset: 0 })).toBe(
      false
    )
    // A draft or a view without an agent.
    expect(shouldPrefetchHeadWhenIdle({ ...longAgent, draft: true })).toBe(
      false
    )
    expect(shouldPrefetchHeadWhenIdle({ ...longAgent, agentId: " " })).toBe(
      false
    )
  })
})

describe("createHeadPrefetcher", () => {
  test("loads the first page one time and gives it when it is ready", async () => {
    const { calls, fetchPage } = controlledFetch()
    const prefetcher = createHeadPrefetcher(fetchPage)
    prefetcher.prefetch(longAgent)
    prefetcher.prefetch(longAgent)
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({ agentId: "s1", limit: 50 })
    expect(prefetcher.ready(longAgent)).toBeUndefined()
    const pending = prefetcher.pending(longAgent)
    expect(pending).toBeDefined()

    calls[0]!.resolve(page(50))
    expect(await pending).toEqual(page(50))
    expect(prefetcher.ready(longAgent)?.items).toHaveLength(50)
    expect(prefetcher.pending(longAgent)).toBeUndefined()
    // New items at the end do not make the head stale.
    expect(
      prefetcher.ready({ ...longAgent, historyOffset: 29_950 })?.items
    ).toHaveLength(50)
  })

  test("keeps the page of the shown agent only", async () => {
    const { calls, fetchPage } = controlledFetch()
    const prefetcher = createHeadPrefetcher(fetchPage)
    prefetcher.prefetch(longAgent)
    calls[0]!.resolve(page(50))
    await prefetcher.pending(longAgent)
    const other = { ...longAgent, agentId: "s2", agentKey: "smith:s2" }
    expect(prefetcher.ready(other)).toBeUndefined()
    prefetcher.prefetch(other)
    expect(calls).toHaveLength(2)
    expect(prefetcher.ready(longAgent)).toBeUndefined()
    // An edit makes a new agent key for the same view.
    expect(prefetcher.ready({ ...other, agentKey: "smith:s3" })).toBeUndefined()
  })

  test("does nothing when the first item shows", () => {
    const { calls, fetchPage } = controlledFetch()
    const prefetcher = createHeadPrefetcher(fetchPage)
    prefetcher.prefetch({ ...longAgent, historyOffset: 0 })
    prefetcher.prefetch({ ...longAgent, headItems: [item(0)] })
    prefetcher.prefetch({ ...longAgent, draft: true })
    expect(calls).toHaveLength(0)
  })

  test("tries again after a failed load", async () => {
    const { calls, fetchPage } = controlledFetch()
    const prefetcher = createHeadPrefetcher(fetchPage)
    prefetcher.prefetch(longAgent)
    const pending = prefetcher.pending(longAgent)
    calls[0]!.reject(new Error("offline"))
    expect(await pending).toBeNull()
    expect(prefetcher.ready(longAgent)).toBeUndefined()
    expect(prefetcher.pending(longAgent)).toBeUndefined()
    prefetcher.prefetch(longAgent)
    expect(calls).toHaveLength(2)
  })
})

describe("headChunk", () => {
  test("gives the head in chunks from the loaded page", () => {
    const loaded = page(25)
    expect(headChunk(loaded, 0, 10)).toMatchObject({ offset: 0, more: true })
    expect(headChunk(loaded, 0, 10)?.items[0]).toEqual(item(0))
    const last = headChunk(loaded, 20, 10)
    expect(last?.items.map((entry) => entry.itemKey)).toEqual(
      [20, 21, 22, 23, 24].map((index) => `item-${index}`)
    )
    expect(last?.more).toBe(false)
    // Past the page, or no page: load from the server.
    expect(headChunk(loaded, 25, 10)).toBeUndefined()
    expect(headChunk(undefined, 0, 10)).toBeUndefined()
    expect(headChunk({ ...loaded, offset: 5 }, 0, 10)).toBeUndefined()
  })
})
