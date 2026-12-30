import { expect, test } from "vite-plus/test"

import { dayTime } from "@/features/smith/agent/day-time"

test("the time has its day", () => {
  const at = new Date(2026, 2, 1, 14, 5).getTime()
  const on = (year: number, month: number, day: number) =>
    dayTime(at, new Date(year, month, day, 1).getTime())
  expect(on(2026, 2, 1)).toMatch(/^Today, .*05/)
  expect(on(2026, 2, 2)).toMatch(/^Yesterday, .*05/)
  expect(on(2026, 2, 3)).toMatch(/Mar.*05/)
  expect(on(2026, 2, 3)).not.toContain("2026")
  expect(on(2027, 0, 1)).toContain("2026")
})
