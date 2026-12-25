import assert from "node:assert/strict"
import test from "node:test"
import { apply, view, type Capture } from "./issues.ts"
import type { Change } from "./contract.ts"

const repo = "test-owner/example"
const remote = `git@github.com:${repo}.git\n`
const metadata = JSON.stringify({
  full_name: repo,
  has_issues: true,
  archived: false,
})
const issue = {
  number: 7,
  repository_url: `https://api.github.com/repos/${repo}`,
  state: "open",
  pull_request: null,
}
const actor = "example-user"
const valid = async () => {}
const comment: Change = {
  kind: "comment",
  number: 7,
  body: "@/file\n--help $(anything) ' {owner} ;",
}
function mock(...answers: (string | Error)[]) {
  const calls: string[][] = []
  const capture: Capture = async (argv) => {
    calls.push(argv)
    const answer = answers.shift()
    if (answer instanceof Error) throw answer
    if (answer === undefined) throw new Error("Unexpected request")
    return answer
  }
  return { calls, capture }
}
test("issue detail checks origin, pins repository and projects text, users and comments", async () => {
  const { calls, capture } = mock(
    remote,
    JSON.stringify({
      number: 7,
      title: "Example",
      body: "x".repeat(7000),
      author: { login: "person" },
      state: "OPEN",
      comments: [
        {
          author: { login: "user" },
          body: "<script>",
          createdAt: "then",
          url: "discard",
        },
      ],
      labels: [{ name: "bug" }],
      assignees: [{ login: "dev" }],
    })
  )
  const detail = await view(capture, repo, 7)
  assert.equal(detail?.body.length, 7000)
  assert.deepEqual(detail?.comments, [
    { author: "user", body: "<script>", created: "then" },
  ])
  assert.deepEqual(detail?.assignees, ["dev"])
  assert.deepEqual(calls[1]?.slice(0, 6), [
    "gh",
    "issue",
    "view",
    "7",
    "--repo",
    `github.com/${repo}`,
  ])
  const wrong = mock("https://github.com/test-owner/other")
  assert.equal(await view(wrong.capture, repo, 7), undefined)
  assert.equal(wrong.calls.length, 1)
})
test("fresh CLI identity, repository, non-PR and machine access are required before a single literal POST", async () => {
  const { calls, capture } = mock(
    remote,
    actor,
    metadata,
    JSON.stringify(issue),
    remote,
    '{"id":8}'
  )
  const result = await apply(capture, repo, actor, comment, async () => {
    assert.equal(calls.length, 5)
  })
  assert.deepEqual(result, { outcome: "done", number: 7 })
  assert.deepEqual(calls[5], [
    "gh",
    "api",
    "--hostname",
    "github.com",
    "--method",
    "POST",
    `repos/${repo}/issues/7/comments`,
    "--raw-field",
    `body=${comment.body}`,
  ])
})
test("create and close reasons use explicit repo paths and literal fields", async () => {
  const make = mock(remote, actor, metadata, remote, '{"number":9}')
  const result = await apply(
    make.capture,
    repo,
    actor,
    { kind: "create", body: "@file", title: " New ", labels: "bug, docs" },
    valid
  )
  assert.equal(result.number, 9)
  assert.deepEqual(make.calls.at(-1)?.slice(5), [
    "POST",
    `repos/${repo}/issues`,
    "--raw-field",
    "title=New",
    "--raw-field",
    "body=@file",
    "--raw-field",
    "labels[]=bug",
    "--raw-field",
    "labels[]=docs",
  ])
  for (const kind of ["close", "not_planned", "reopen"] as const) {
    const state = kind === "reopen" ? "open" : "closed"
    const check = mock(
      remote,
      actor,
      metadata,
      JSON.stringify({ ...issue, state: state === "open" ? "closed" : "open" }),
      remote,
      JSON.stringify({ number: 7, state })
    )
    assert.equal(
      (await apply(check.capture, repo, actor, { kind, number: 7 }, valid))
        .outcome,
      "done"
    )
    assert.deepEqual(check.calls.at(-1)?.slice(5), [
      "PATCH",
      `repos/${repo}/issues/7`,
      "--raw-field",
      `state=${state}`,
      "--raw-field",
      `state_reason=${kind === "reopen" ? "reopened" : kind === "close" ? "completed" : "not_planned"}`,
    ])
  }
})
test("reject changed origin, unauthenticated or changed CLI account, moved repo, PR and lost Use", async () => {
  for (const answers of [
    ["other"],
    [remote, ""],
    [remote, "someone-else"],
    [remote, actor, metadata.replace(repo, "owner/moved")],
    [remote, actor, metadata, JSON.stringify({ ...issue, pull_request: {} })],
    [remote, actor, metadata, JSON.stringify(issue), "other"],
  ]) {
    const { capture, calls } = mock(...answers)
    assert.equal(
      (await apply(capture, repo, actor, comment, valid)).outcome,
      "blocked"
    )
    assert.ok(!calls.some((args) => args.includes("--method")))
  }
  const lost = mock(remote, actor, metadata, JSON.stringify(issue), remote)
  await assert.rejects(
    apply(lost.capture, repo, actor, comment, async () => {
      throw new Error("denied")
    })
  )
  assert.equal(lost.calls.length, 5)
})
test("invalid input never dispatches a command", async () => {
  const { capture, calls } = mock()
  for (const change of [
    { ...comment, number: 0 },
    { ...comment, body: " " },
    { ...comment, body: "x".repeat(8193) },
    { ...comment, body: "bad\0" },
    { kind: "create", title: " ", body: "", labels: "" },
  ] as const)
    assert.equal(
      (await apply(capture, repo, actor, change, valid)).outcome,
      "blocked"
    )
  assert.equal(calls.length, 0)
})
test("an interrupted, failed or malformed write is uncertain and never retried", async () => {
  for (const answer of [new Error("lost"), "", "not JSON", "{}"]) {
    const { calls, capture } = mock(
      remote,
      actor,
      metadata,
      JSON.stringify(issue),
      remote,
      answer
    )
    assert.deepEqual(await apply(capture, repo, actor, comment, valid), {
      outcome: "uncertain",
    })
    assert.equal(calls.length, 6)
  }
})
