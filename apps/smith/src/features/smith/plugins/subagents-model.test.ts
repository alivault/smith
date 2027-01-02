import { expect, test } from "vite-plus/test"

import { chunksOf, FINISHED_AT_FIRST, shownSubagents } from "./subagents-model"

const subagents = Array.from({ length: 60 }, (_, index) => ({
  id: index,
  busy: index % 2 === 0,
  lastMessageAt: index,
}))
const finished = ({ busy }: { busy: boolean }) => !busy

test("all active subagents show first, then the newest finished ones", () => {
  const { shown, olderCount } = shownSubagents(subagents, finished, false)
  expect(shown.slice(0, 30).every(({ busy }) => busy)).toBe(true)
  expect(shown[30].id).toBe(59)
  expect(shown).toHaveLength(30 + FINISHED_AT_FIRST)
  expect(olderCount).toBe(30 - FINISHED_AT_FIRST)
})

test("the older ones show when the user asks for them", () => {
  const { shown, olderCount } = shownSubagents(subagents, finished, true)
  expect(shown).toHaveLength(60)
  expect(olderCount).toBe(0)
})

test("chunks keep each row and its order", () => {
  expect(chunksOf([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]])
  expect(chunksOf([], 2)).toEqual([])
})
