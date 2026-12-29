import { expect, test } from "vite-plus/test"

import {
  noteSentMessage,
  sentMessageAge,
  sentMessageDuration,
  springProgress,
} from "@/features/smith/sent-message"

test("only the message that was just sent has an age", () => {
  noteSentMessage("Hello", 1000)
  expect(sentMessageAge("Hello", 1000)).toBe(0)
  expect(sentMessageAge("Hello", 1100)).toBe(100)
  expect(sentMessageAge("Older", 1100)).toBeUndefined()
  expect(sentMessageAge("Hello", 2000)).toBeUndefined()
  noteSentMessage("Next", 2000)
  expect(sentMessageAge("Hello", 2001)).toBeUndefined()
  expect(sentMessageAge("Next", 2001)).toBe(1)
})

test("a longer way takes more time, but not too much", () => {
  expect(sentMessageDuration(0)).toBe(400)
  expect(sentMessageDuration(200)).toBe(460)
  expect(sentMessageDuration(2000)).toBe(600)
})

test("the spring goes a little too far and settles", () => {
  const way = Array.from({ length: 101 }, (_, i) => springProgress(i / 100))
  expect(way[0]).toBe(0)
  expect(way[100]).toBe(1)
  expect(Math.max(...way)).toBeGreaterThan(1.005)
  expect(Math.max(...way)).toBeLessThan(1.02)
  expect(Math.abs(way[99] - 1)).toBeLessThan(0.005)
})
