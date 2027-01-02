import assert from "node:assert/strict"
import { test } from "node:test"

import { stallMessage } from "../src/core/bash-calls.ts"
import { reportMessage, STOPPED_ANSWER } from "../src/extensions/agents.ts"
import { timerMessage } from "../src/plugins/builtin/time/schedule.ts"
import { watchMessage } from "../src/plugins/builtin/time/watch.ts"
import { inferQueueOrigin } from "../src/core/queue.ts"
import {
  isLocalAgentId,
  NO_REPLY_NOTE,
  parseAgentNotice,
} from "../../src/lib/smith/agent-notice.ts"

void test("the client reads the reports of agents as notices", () => {
  const done = parseAgentNotice(
    reportMessage({
      name: "s5",
      title: "Fix the build",
      answer: "Changed two files.\n\n- `a.ts`\n- `b.ts`",
      needsInput: false,
      subagent: true,
    })
  )
  assert.deepEqual(done, {
    kind: "agent",
    label: "Subagent",
    agentId: "s5",
    state: "done",
    tone: "default",
    summary: "Fix the build",
    body: "Changed two files.\n\n- `a.ts`\n- `b.ts`",
    markdown: true,
  })

  const stopped = parseAgentNotice(
    reportMessage({
      name: "workbox:s12",
      title: "Remote work",
      answer: STOPPED_ANSWER,
      needsInput: false,
      subagent: false,
    })
  )
  assert.equal(stopped?.label, "Agent")
  assert.equal(stopped?.agentId, "workbox:s12")
  assert.equal(stopped?.state, "stopped")
  assert.equal(stopped?.tone, "muted")

  for (const needsInput of [false, true]) {
    const question = parseAgentNotice(
      reportMessage({
        name: "s7",
        title: "Helper",
        answer: "Question: may I push?\nOptions: yes, no.",
        needsInput,
        subagent: true,
      })
    )
    assert.equal(question?.state, "question")
    assert.equal(question?.tone, "attention")
    assert.equal(question?.body, "Question: may I push?\nOptions: yes, no.")
    assert.match(question?.hint ?? "", /agents send \(id s7\)/)
  }

  const asked = parseAgentNotice(
    reportMessage({
      name: "s7",
      title: "Helper",
      answer: "(no answer)",
      needsInput: true,
      questions: [{ id: "c1", prompt: "May I push?", kind: "confirm" }],
      subagent: true,
    })
  )
  assert.equal(asked?.state, "question")
  assert.equal(
    asked?.body.trim(),
    "It waits for the user in ask_user.\n\nOpen question (ask_user, confirm):\nMay I push?\nAnswer yes or no."
  )
  assert.match(asked?.hint ?? "", /^Answer it with agents send \(id s7\)/)
})

void test("the client reads messages and stalls of agents as notices", () => {
  const message = parseAgentNotice("[Message from agent s3] Look at a.ts.\nOK?")
  assert.equal(message?.agentId, "s3")
  assert.equal(message?.state, "message")
  assert.equal(message?.summary, "Look at a.ts.")
  assert.equal(message?.body, "Look at a.ts.\nOK?")
  assert.equal(
    parseAgentNotice("[Message from agent s3 on the hub] Hi")?.state,
    "message, on the hub"
  )
  for (const [place, state] of [
    ["", "notice"],
    [" on the hub", "notice, on the hub"],
  ]) {
    const text = `[Message from agent s3${place}${NO_REPLY_NOTE}] Hi`
    const notice = parseAgentNotice(text)
    assert.equal(notice?.agentId, "s3")
    assert.equal(notice?.state, state)
    assert.equal(notice?.body, "Hi")
    assert.equal(inferQueueOrigin(undefined, text), "s3")
  }

  const stall = parseAgentNotice(
    stallMessage({
      agentId: "s9",
      title: "Run (the) tests",
      command: "vim a.txt",
      ranMs: 11 * 60_000,
      silentMs: 10 * 60_000,
      pids: [{ pid: 42, command: "vim" }],
    })
  )
  assert.equal(stall?.agentId, "s9")
  assert.equal(stall?.state, "may hang")
  assert.match(stall?.summary ?? "", /^Run \(the\) tests · bash call ran /)
  assert.match(stall?.body ?? "", /\nCommand: vim a\.txt\nPIDs: 42 \(vim\)$/)
  assert.match(stall?.hint ?? "", /^It may wait for input/)
})

void test("the client reads job notices", () => {
  const failed = parseAgentNotice(
    "[Job failed] build exited with code 2 after 1 h 3 min, while the Smith server restarted.\n(job j1: pnpm build\n--watch)\nLast output:\nerror: x"
  )
  assert.equal(failed?.kind, "job")
  assert.equal(failed?.state, "failed")
  assert.equal(failed?.tone, "error")
  assert.equal(failed?.jobId, "j1")
  assert.equal(failed?.command, "pnpm build\n--watch")
  assert.equal(failed?.summary, "build · exit 2 · during a server restart")
  assert.equal(failed?.duration, "1 h 3 min")
  assert.equal(failed?.output, "error: x")

  const waits = parseAgentNotice(
    "[Job waits for input] login (job j2) waits for input with echo off: a password or secret, so only the user can type it.\nLast line: Password:\nUse the terminal tool: focus to bring the user to it, then wait for the result. Or stop it with the stop action."
  )
  assert.equal(waits?.state, "waits for input")
  assert.equal(waits?.summary, "login")
  assert.equal(waits?.jobId, "j2")
  assert.match(waits?.hint ?? "", /^Use the terminal tool/)

  const ignored = parseAgentNotice(
    "[Job input not taken] The user pressed Enter in login (job j2), but the job shows no new output after a few seconds and still waits for input.\nLast line: Password:"
  )
  assert.equal(ignored?.state, "input not taken")
  assert.equal(ignored?.summary, "login")

  const changed = parseAgentNotice(
    "[Job changed] Agent s4 (Helper) stopped dev (job j3)."
  )
  assert.equal(changed?.state, "changed")
  assert.equal(changed?.jobId, "j3")
  assert.equal(changed?.summary, "Agent s4 (Helper) stopped dev")
})

void test("a normal prompt is not a notice", () => {
  for (const text of [
    "[WIP] fix the build",
    "[Subagent s5: done]Title",
    "[Subagent s5: finished] Title",
    " [Subagent s5: done] Title",
    "[Job finished] build exited with code 0 after 2s.",
    "[Job finished] build exited with code 0 after 2s.\nsome text",
    "[Job changed] something\nmore",
    "[Message from agent s3]",
    "Agent s9 may hang: please look",
    "Plain text",
  ])
    assert.equal(parseAgentNotice(text), null, text)
  assert.equal(isLocalAgentId("s12"), true)
  assert.equal(isLocalAgentId("workbox:s12"), false)
})

void test("the client reads watches, timers, and the ask_user reminder as notices", () => {
  const check = { kind: "url", url: "https://example.com/v", until: "status" }
  const fired = parseAgentNotice(
    watchMessage(
      "w1",
      { message: "It is on npm.\nRestart.", label: "npm", check } as never,
      "met",
      3,
      "HTTP 200\n{}"
    )
  )
  assert.equal(fired?.kind, "watch")
  assert.equal(fired?.state, "fired")
  assert.equal(fired?.summary, "It is on npm.")
  assert.equal(fired?.body, "It is on npm.\nRestart.")
  assert.equal(fired?.output, "HTTP 200\n{}")
  assert.match(
    fired?.command ?? "",
    /^https:\/\/example\.com\/v until .*\(3 checks\)$/
  )

  const late = parseAgentNotice(
    watchMessage(
      "w2",
      { message: "m", label: "CI", check } as never,
      "timeout",
      9,
      ""
    )
  )
  assert.equal(late?.state, "timed out")
  assert.equal(late?.summary, "CI")

  const timer = parseAgentNotice(
    timerMessage(
      "t1",
      { message: "Check the deploy", label: "deploy", everyMs: 60_000 },
      2
    )
  )
  assert.equal(timer?.kind, "timer")
  assert.equal(timer?.state, "run 2")
  assert.equal(timer?.summary, "Check the deploy")
  const once = parseAgentNotice(
    timerMessage("t2", { message: "Look again", label: "Look again" }, 1)
  )
  assert.equal(once?.state, "fired")
  assert.equal(once?.body, "Look again")

  const reminder = parseAgentNotice(
    "[Plain-text question] Your last message ends with a question to the user in plain text. The user cannot answer it with a click.\nAsk it again with ask_user."
  )
  assert.equal(reminder?.kind, "reminder")
  assert.equal(reminder?.label, "Smith")

  assert.equal(parseAgentNotice("[Watch] me do this"), null)
  assert.equal(parseAgentNotice("[Timer] no id line"), null)
})
