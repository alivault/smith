import { QueryClient, QueryObserver } from "@tanstack/react-query"
import { expect, test } from "vite-plus/test"

import {
  agentExtensionsQueryKey,
  refreshAgentExtensions,
  withSubagents,
} from "./agent-extensions"

test("components that hear of the same change read the state one time", async () => {
  const queryClient = new QueryClient()
  let reads = 0
  const observer = new QueryObserver(queryClient, {
    queryKey: agentExtensionsQueryKey("page", "s1"),
    queryFn: async () => ++reads,
  })
  const stop = observer.subscribe(() => {})
  await expect.poll(() => observer.getCurrentResult().data).toBe(1)
  for (let i = 0; i < 7; i++) refreshAgentExtensions(queryClient, "page", "s1")
  await expect.poll(() => observer.getCurrentResult().data).toBe(2)
  refreshAgentExtensions(queryClient, "page", "s1")
  await expect.poll(() => observer.getCurrentResult().data).toBe(3)
  expect(reads).toBe(3)
  stop()
})

test("a change that no component hears of is read when one shows again", async () => {
  const queryClient = new QueryClient()
  let state = "working"
  const options = {
    queryKey: agentExtensionsQueryKey("page", "s1"),
    queryFn: async () => state,
    staleTime: 30_000,
  }
  for (const [agentId, next] of [
    ["s1", "done"],
    ["*", "archived"],
  ]) {
    await queryClient.fetchQuery(options)
    state = next
    refreshAgentExtensions(queryClient, "page", agentId)
    await Promise.resolve()
    const shown = new QueryObserver(queryClient, options)
    const stop = shown.subscribe(() => {})
    await expect.poll(() => shown.getCurrentResult().data).toBe(next)
    stop()
  }
})

test("changes that keep coming do not stop the read that runs", async () => {
  const queryClient = new QueryClient()
  let changes = 0
  let aborted = 0
  const observer = new QueryObserver(queryClient, {
    queryKey: agentExtensionsQueryKey("page", "s1"),
    queryFn: async ({ signal }) => {
      const seen = changes
      await new Promise((resolve) => setTimeout(resolve, 20))
      if (signal.aborted) aborted++
      return seen
    },
  })
  const stop = observer.subscribe(() => {})
  await expect.poll(() => observer.getCurrentResult().data).toBe(0)
  for (let i = 0; i < 20; i++) {
    changes++
    refreshAgentExtensions(queryClient, "page", "s1")
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  expect(observer.getCurrentResult().data).toBeGreaterThan(0)
  await expect.poll(() => observer.getCurrentResult().data).toBe(20)
  expect(aborted).toBe(0)
  stop()
})

test("the state gets the subagents that changed", () => {
  const before = withSubagents(
    {
      state: { profile: "full" },
      lists: {
        subagents: { cursor: "a.1", agents: [{ id: "s2" }, { id: "s3" }] },
      },
    },
    undefined
  )
  const after = withSubagents(
    {
      state: { profile: "full" },
      lists: { subagents: { cursor: "a.2", changed: [], removed: ["s2"] } },
    },
    before
  )
  expect(after.subagents).toEqual([{ id: "s3" }])
})

test("an older server sends the subagents in the state", () => {
  const state = { subagents: [{ id: "s2" }] }
  expect(withSubagents({ state }, undefined)).toBe(state)
})
