import { describe, expect, it } from "vite-plus/test"

import {
  noticeShowsQuestion,
  openQuestionOf,
  waitingQuestionBlock,
} from "@/features/smith/agent/subagent-question"

const question = {
  id: "call-1",
  prompt: "Which database?",
  kind: "choice",
  options: [{ label: "SQLite", description: "One file" }],
  allowOther: true,
  createdAt: 1,
}

describe("openQuestionOf", () => {
  it("gives the oldest open question of the state", () => {
    expect(
      openQuestionOf({ questions: [question, { ...question, id: "call-2" }] })
    ).toEqual(question)
  })

  it("gives nothing without questions", () => {
    expect(openQuestionOf(undefined)).toBeUndefined()
    expect(openQuestionOf({})).toBeUndefined()
    expect(openQuestionOf({ questions: [] })).toBeUndefined()
  })

  it("skips items that are not questions", () => {
    expect(
      openQuestionOf({
        questions: [null, { id: "x" }, { ...question, kind: "other" }],
      })
    ).toBeUndefined()
  })
})

describe("waitingQuestionBlock", () => {
  it("is a running ask_user call that waits for the question", () => {
    const block = waitingQuestionBlock({ ...question, kind: "choice" })
    expect(block).toMatchObject({
      name: "ask_user",
      callId: "call-1",
      running: true,
      isError: false,
      details: { questionId: "call-1", status: "waiting" },
    })
  })
})

describe("noticeShowsQuestion", () => {
  const open = { ...question, kind: "choice" as const }
  it("matches the report of the same question", () => {
    expect(
      noticeShowsQuestion(
        "It waits for the user in ask_user.\n\nOpen question (ask_user, choice):\nWhich database?\nOptions:",
        open
      )
    ).toBe(true)
  })

  it("does not match the report of an older question", () => {
    expect(noticeShowsQuestion("Which branch?", open)).toBe(false)
    expect(noticeShowsQuestion("anything", { ...open, prompt: " " })).toBe(
      false
    )
  })
})
