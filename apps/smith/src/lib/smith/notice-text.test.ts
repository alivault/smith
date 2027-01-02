import { expect, test } from "vite-plus/test"

import {
  doneNotice,
  NOTICE_MAX_CHARS,
  questionNotice,
} from "@/lib/smith/notice-text"

test("a finished agent says its name and the start of its message", () => {
  expect(
    doneNotice({
      title: "Fix login",
      text: "**It works.** See [#2](https://a.b).",
    })
  ).toEqual({ title: "Fix login", body: "It works. See #2." })
  const { body } = doneNotice({ title: "A", text: "word ".repeat(60) })
  expect(body.length).toBeLessThanOrEqual(NOTICE_MAX_CHARS + 1)
  expect(body.endsWith("word…")).toBe(true)
})

test("a notice without a message still says what happened", () => {
  expect(doneNotice({ title: " " })).toEqual({
    title: "New agent",
    body: "Done",
  })
  expect(doneNotice({ title: "A", text: "x", outcome: "error" }).body).toBe(
    "Stopped with an error"
  )
  expect(doneNotice({ title: "A", reason: "manual_compaction" }).body).toBe(
    "Context compacted"
  )
  expect(questionNotice({ title: "A" }).body).toBe("Needs you")
})

test("a question is its own text", () => {
  expect(questionNotice({ title: "A", question: "May I `push`?" })).toEqual({
    title: "A",
    body: "May I push?",
  })
})
