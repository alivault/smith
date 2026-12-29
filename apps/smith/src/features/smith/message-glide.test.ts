import { expect, test } from "vite-plus/test"

import {
  glideDistance,
  noteSentMessage,
  sentMessageAge,
} from "@/features/smith/message-glide"

test("a row starts where it would be without the move of the view", () => {
  const view = { bottom: 700 }
  expect(glideDistance(view, { top: 100, bottom: 160 }, 250)).toBe(250)
  // From far above: not below the edge of the view.
  expect(glideDistance(view, { top: 100, bottom: 160 }, 5000)).toBe(600)
})

test("a row rises from the foot when the view stays", () => {
  const view = { bottom: 700 }
  expect(glideDistance(view, { top: 100, bottom: 160 }, 0)).toBe(540)
  // Higher than the view.
  expect(glideDistance(view, { top: 100, bottom: 900 }, 0)).toBe(0)
})

test("only the message that was just sent has an age", () => {
  noteSentMessage("Hello", 1000)
  expect(sentMessageAge("Hello", 1100)).toBe(100)
  expect(sentMessageAge("Older", 1100)).toBeUndefined()
  expect(sentMessageAge("Hello", 2000)).toBeUndefined()
})
