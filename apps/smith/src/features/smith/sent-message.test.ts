import { expect, test } from "vite-plus/test"

import { noteSentMessage, sentMessageAge } from "@/features/smith/sent-message"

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
