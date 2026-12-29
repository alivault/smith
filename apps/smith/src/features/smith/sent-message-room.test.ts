import { expect, test } from "vite-plus/test"

import { hasRoomForAnswer } from "@/features/smith/sent-message-room"

test("a message stays while half of the view is free below it", () => {
  const view = { top: 100, bottom: 700 }
  expect(hasRoomForAnswer(view, 200)).toBe(true)
  expect(hasRoomForAnswer(view, 400)).toBe(true)
  expect(hasRoomForAnswer(view, 401)).toBe(false)
  // Below the view, for a reader who scrolled up.
  expect(hasRoomForAnswer(view, 2000)).toBe(false)
})
