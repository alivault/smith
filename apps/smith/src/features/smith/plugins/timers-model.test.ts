import { expect, test } from "vite-plus/test"

import {
  timerFacts,
  timerRowTime,
  watchOutput,
  withCancelled,
  type TimerItem,
} from "./timers-model"

const NOW = 1_800_000_000_000
const MINUTE = 60_000
const watch: TimerItem = {
  id: "1",
  kind: "watch",
  label: "checks",
  message: "Read them",
  status: "pending",
  createdAt: NOW - 4 * MINUTE,
  nextAt: NOW + 10_000,
  every: "30s",
  timeoutAt: NOW + 58 * MINUTE,
}
const timer: TimerItem = {
  id: "2",
  kind: "timer",
  label: "stand-up",
  message: "Go",
  status: "pending",
  createdAt: NOW - MINUTE,
  nextAt: NOW + 120 * MINUTE,
}

test("a watch shows how long it waits, a timer when it goes off", () => {
  expect(timerRowTime(watch, NOW)).toBe("4m")
  expect(timerRowTime(timer, NOW)).toBe("in 2h")
  expect(timerRowTime({ ...timer, nextAt: NOW - 1 }, NOW)).toBe("now")
})

test("a finished row shows when it ended, and that it did not work", () => {
  const ended = { ...watch, endedAt: NOW - 120 * MINUTE }
  expect(timerRowTime({ ...ended, status: "done" }, NOW)).toBe("2h ago")
  expect(timerRowTime({ ...ended, status: "failed" }, NOW)).toBe(
    "Timed out 2h ago"
  )
  expect(timerRowTime({ ...watch, status: "cancelled" }, NOW)).toBe("Cancelled")
})

test("a stopped item shows at once as cancelled, a finished one stays", () => {
  const done: TimerItem = { ...timer, status: "done", endedAt: NOW - MINUTE }
  expect(withCancelled([watch, done], "1", NOW)).toEqual([
    { ...watch, status: "cancelled", endedAt: NOW },
    done,
  ])
  expect(withCancelled([watch, done], "2", NOW)).toEqual([watch, done])
})

test("an open row has the schedule", () => {
  expect(timerFacts(watch, NOW)).toEqual([
    ["Next check", "in 10s, then every 30s"],
    ["Gives up", "in 58m"],
  ])
  expect(timerFacts({ ...timer, cron: "0 9 * * *" }, NOW)).toEqual([
    ["Goes off", "in 2h, then by cron 0 9 * * *"],
  ])
  expect(
    timerFacts({ ...watch, status: "done", endedAt: NOW + MINUTE }, NOW)
  ).toEqual([["Waited", "5m"]])
})

test("the output leaves out the exit code, but not another first line", () => {
  const output = (lastOutput: string) => watchOutput({ ...watch, lastOutput })
  expect(output("exit 1\nlint\tpass")).toBe("lint\tpass")
  expect(output("exit 0")).toBe("")
  expect(output("exit (timed out)\n")).toBe("exit (timed out)")
  expect(output("HTTP 404\nno")).toBe("HTTP 404\nno")
  expect(watchOutput(watch)).toBe("")
})
