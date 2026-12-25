import test from "node:test"
import assert from "node:assert/strict"
import { options } from "../lib/launcher.mjs"
import { controlArgs } from "../lib/control.mjs"

test("agent commands use fixed local transport, not arbitrary server commands", () => {
  const send = options(["agent", "send", "session-id", "my message", "--json"])
  assert.equal(send.action, "smith-control")
  assert.deepEqual(
    options(["agent", "send", "session-id", "my message", "--steer"]).payload,
    { ...send.payload, steer: true }
  )
  assert.throws(() => options(["agent", "start", "message", "--steer"]))
  assert.equal(send.json, true)
  assert.deepEqual(send.payload, {
    action: "send",
    session: "session-id",
    message: "my message",
  })
  assert.ok(!send.argv.includes("my message"))
  assert.deepEqual(
    controlArgs(["agent", "start", "-"], {}, () => "multiline\nmessage"),
    {
      action: "new",
      folder: process.cwd(),
      workspace: undefined,
      message: "multiline\nmessage",
    }
  )
  assert.equal(
    options(["agent", "start", "--workspace", "ws", "a goal"]).payload.folder,
    undefined
  )
  for (const args of [
    ["owner-link"],
    ["agent", "owner-link"],
    ["project", "send", "id", "message"],
    ["agent", "send", "id"],
    ["agent", "start", " "],
    ["agent", "list", "--port", "0"],
    ["agent", "send", "id", "text", "--workspace", "ws"],
  ])
    assert.throws(() => options(args))
})

import { executeControl, settled } from "../lib/control.mjs"
test("wait distinguishes an old reply, input, failure, timeout and completion", () => {
  assert.equal(options(["agent", "wait", "id", "--timeout", "3"]).timeout, 3)
  assert.equal(options(["agent", "send", "id", "hi", "--wait"]).wait, true)
  assert.throws(() => options(["agent", "send", "id", "hi", "--timeout", "5"]))
  assert.throws(() => options(["agent", "show", "id", "--wait"]))
  assert.equal(settled({ run: "idle", answeredAt: 1 }, 1), undefined)
  assert.equal(settled({ run: "busy" }), undefined)
  assert.equal(settled({ run: "idle", answeredAt: 2 }, 1), 0)
  assert.equal(settled({ run: "stopped" }), 1)
  assert.equal(settled({ run: "busy", needsInput: true }), 2)
  assert.equal(settled({ run: "timeout" }), 3)
})

test("profiles are only selected before the first turn", () => {
  assert.equal(
    options(["agent", "start", ".", "Review this", "--profile", "read-only"])
      .payload.profile,
    "read-only"
  )
  assert.throws(() => options(["agent", "start", "x", "--profile", "unknown"]))
  assert.throws(() =>
    options(["agent", "send", "id", "update", "--profile", "full"])
  )
})

test("machine targeting and transcript options fail closed", () => {
  assert.equal(
    options(["agent", "start", "/project", "goal", "--machine", "id"]).payload
      .machine,
    "id"
  )
  for (const args of [
    ["start", "goal", "--machine", "id"],
    ["start", "../folder", "goal", "--machine", "id"],
    ["start", "/folder", "goal", "--machine", "id", "--worktree"],
    ["read", "s", "--last", "51"],
    ["read", "s", "--entry", "0"],
    ["read", "s", "--conversation", "1.5"],
    ["send", "s", "Hi", "--include-tools"],
  ])
    assert.throws(() => options(["agent", ...args]))
  assert.deepEqual(
    options([
      "agent",
      "read",
      "s",
      "--conversation",
      "7",
      "--last",
      "50",
      "--entry",
      "42",
      "--include-tools",
    ]).payload,
    {
      action: "read",
      session: "s",
      conversation: "7",
      last: 50,
      entry: 42,
      includeTools: true,
    }
  )
  assert.equal(
    options(["--dir", "/tmp/test", "mcp", "--allow-control"]).allowControl,
    true
  )
})

test("answer carries the explicit question ID via stdin transport and supports wait", () => {
  const req = options([
    "agent",
    "answer",
    "session-id",
    "q-1",
    "Grid",
    "--wait",
    "--timeout",
    "8",
    "--json",
  ])
  assert.deepEqual(req.payload, {
    action: "answer",
    session: "session-id",
    questionId: "q-1",
    text: "Grid",
  })
  assert.ok(!req.argv.includes("Grid"))
  assert.equal(req.wait, true)
  assert.equal(req.timeout, 8)
  assert.deepEqual(
    controlArgs(
      ["agent", "answer", "session-id", "q-1", "-"],
      {},
      () => "Grid\r\n"
    ),
    req.payload
  )
  assert.equal(
    settled(
      { run: "busy", needsInput: true, question: { id: "q-1" } },
      1,
      "q-1"
    ),
    undefined
  )
  assert.equal(
    settled(
      { run: "busy", needsInput: true, question: { id: "q-2" } },
      1,
      "q-1"
    ),
    2
  )
  for (const args of [
    ["s", "q"],
    ["s", "q", " "],
    ["s", "q", "x".repeat(4001)],
    ["s", "q", "answer", "--workspace", "w"],
    ["s", "q", "answer", "--conversation", "1"],
    ["s", "q", "--private-answer"],
    ["s", "q", "text", "extra"],
  ])
    assert.throws(
      () => options(["agent", "answer", ...args]),
      (error) => !error.message.includes("private-answer")
    )
})

test("answer --wait and resumed waits skip the previous question and reply, accept completion", async () => {
  // Use a local Node stdin stub instead of a server or installation.
  const poll = (payload, view, request = {}) =>
    executeControl("-e", {
      argv: [
        `const p=JSON.parse(require('node:fs').readFileSync(0,'utf8'));if(p.action==='answer')console.log(JSON.stringify({session:p.session,questionId:p.questionId,before:5,answered:true}));else if(p.action==='show')console.log(JSON.stringify(${JSON.stringify(view)}));else process.exit(1);`,
      ],
      payload,
      wait: true,
      timeout: 1,
      ...request,
    })
  const answer = {
    action: "answer",
    session: "s",
    questionId: "q",
    text: "Grid",
  }
  const previous = { run: "busy", needsInput: true, question: { id: "q" } }
  assert.equal((await poll(answer, previous)).code, 3)
  assert.equal((await poll(answer, { run: "idle", answeredAt: 6 })).code, 0)
  assert.equal(
    (
      await poll({ action: "show", session: "s" }, previous, {
        questionId: "q",
      })
    ).code,
    3
  )
  assert.equal(
    (
      await poll(
        { action: "show", session: "s" },
        { run: "idle", answeredAt: 5 },
        { before: 5 }
      )
    ).code,
    3
  )
})
