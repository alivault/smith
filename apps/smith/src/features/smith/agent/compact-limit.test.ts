import { expect, test } from "vite-plus/test"

import {
  commonCompactLimits,
  formatCompactLimit,
  parseCompactLimit,
} from "@/features/smith/agent/compact-limit"

test("the common limits fit in the window of the model", () => {
  expect(commonCompactLimits(1_000_000)).toEqual([200_000, 400_000, 600_000])
  expect(commonCompactLimits(200_000)).toEqual([50_000, 100_000, 150_000])
  expect(commonCompactLimits(32_000)).toEqual([])
})

test("a typed limit is a token count of at least 10k, or empty for none", () => {
  expect(["", "350k", "1.5M", "250000", "0"].map(parseCompactLimit)).toEqual([
    0, 350_000, 1_500_000, 250_000, 0,
  ])
  expect(parseCompactLimit("5k")).toBe("Type 10k or more.")
  expect(parseCompactLimit("many")).toContain("token count")
})

test("a limit shows as the user would type it", () => {
  expect([0, 350_000, 2_000_000, 123_456].map(formatCompactLimit)).toEqual([
    "",
    "350k",
    "2M",
    "123456",
  ])
})
