import { expect, test } from "vite-plus/test"

import {
  contextAxis,
  contextClimbs,
  shortTokens,
  type ContextCompaction,
  type ContextPoint,
} from "@/features/smith/agent/context-report"

const point = (id: number): ContextPoint => [String(id), id, id * 10]
const compaction = (id: number): ContextCompaction => ({
  entryId: String(id),
  at: id,
  before: null,
  after: null,
})

test("the chart breaks at each compaction between two replies", () => {
  const climbs = contextClimbs({
    points: [4, 5, 9, 10].map(point),
    compactions: [1, 2, 6, 7, 11].map(compaction),
  })
  expect(climbs.map(({ start, points }) => [start, points.length])).toEqual([
    [0, 2],
    [2, 2],
  ])
  expect(contextClimbs({ points: [], compactions: [] })).toEqual([])
})

test("the lines of the chart have round values that hold the highest one", () => {
  const lines = (highest: number) => contextAxis({ highest }).lines
  expect(lines(400_000)).toEqual([0, 200_000, 400_000])
  expect(lines(410_000)).toEqual([0, 250_000, 500_000])
  expect(lines(37_000)).toEqual([0, 20_000, 40_000])
})

test("the chart shows the full window with the level where it compacts", () => {
  const contextWindow = 1_000_000
  expect(
    contextAxis({ highest: 399_000, compactAt: 400_000, contextWindow })
  ).toEqual({ lines: [0, 400_000, 1_000_000], top: 1_000_000 })
  expect(contextAxis({ highest: 399_000, contextWindow }).lines).toEqual([
    0, 500_000, 1_000_000,
  ])
  expect(contextAxis({ highest: 900_000, contextWindow: 200_000 }).top).toBe(
    900_000
  )
})

test("token counts are short", () => {
  expect([0, 840, 1200, 9960, 119_007, 999_900].map(shortTokens)).toEqual([
    "0",
    "840",
    "1.2k",
    "10k",
    "119k",
    "1M",
  ])
})
