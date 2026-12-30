import { expect, test } from "vite-plus/test"

import {
  axisSteps,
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
    // Two before the chart starts, two in one gap, and one at the end.
    compactions: [1, 2, 6, 7, 11].map(compaction),
  })
  expect(climbs.map(({ start, points }) => [start, points.length])).toEqual([
    [0, 2],
    [2, 2],
  ])
  expect(contextClimbs({ points: [], compactions: [] })).toEqual([])
})

test("the lines of the chart have round values that hold the highest one", () => {
  expect(axisSteps(400_000)).toEqual([0, 200_000, 400_000])
  expect(axisSteps(410_000)).toEqual([0, 250_000, 500_000])
  expect(axisSteps(37_000)).toEqual([0, 20_000, 40_000])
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
