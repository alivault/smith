import { expect, test } from "vite-plus/test"

import {
  noteSentMessage,
  sentMessageAge,
  sentMessageDuration,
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
  expect(sentMessageDuration(0)).toBe(300)
  expect(sentMessageDuration(200)).toBe(360)
  expect(sentMessageDuration(2000)).toBe(500)
})
