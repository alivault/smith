import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test"

import { createBatch } from "./batch"

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

test("the first item applies at once, and those that follow go together", () => {
  const applied: Array<Array<number>> = []
  const batch = createBatch<number>((items) => applied.push(items), 100)
  batch.add(1)
  batch.add(2)
  batch.add(3)
  expect(applied).toEqual([[1]])
  vi.advanceTimersByTime(100)
  expect(applied).toEqual([[1], [2, 3]])
  vi.advanceTimersByTime(500)
  batch.add(4)
  expect(applied).toEqual([[1], [2, 3], [4]])
})

test("a flush applies what waits, one time", () => {
  const applied: Array<Array<number>> = []
  const batch = createBatch<number>((items) => applied.push(items), 100)
  batch.add(1)
  batch.add(2)
  batch.flush()
  vi.advanceTimersByTime(500)
  expect(applied).toEqual([[1], [2]])
})
