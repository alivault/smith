import assert from "node:assert/strict"
import test from "node:test"
import { inspect } from "./inspect.ts"
import { detailLink } from "./inspection.ts"
import type { Capture } from "./issues.ts"

const repo = "test-owner/example"
const remote = `git@github.com:${repo}.git\n`
const runId = 39912345678
function mock(data: unknown, before = remote, after = remote) {
  const calls: string[][] = []
  const answers = [before, JSON.stringify(data), after]
  const capture: Capture = async (argv) => {
    calls.push(argv)
    return answers.shift() ?? ""
  }
  return { capture, calls }
}

test("PR projects only bounded text and statuses, never CLI links or review metadata", async () => {
  const { capture, calls } = mock({
    number: 8,
    title: "Example",
    author: { login: "dev" },
    state: "OPEN",
    isDraft: true,
    body: "x".repeat(18000),
    headRefName: "feature",
    baseRefName: "main",
    reviewDecision: "CHANGES_REQUESTED",
    mergeStateStatus: "BLOCKED",
    url: "not forwarded",
    comments: Array.from({ length: 21 }, (_, i) => ({
      author: { login: "peer" },
      body: String(i),
      createdAt: "then",
      url: "not forwarded",
    })),
    reviews: [
      {
        state: "CHANGES_REQUESTED",
        submittedAt: "later",
        author: { login: "reviewer" },
        body: "r".repeat(3000),
        commit: "not forwarded",
      },
    ],
    statusCheckRollup: [
      { context: "external", state: "PENDING", targetUrl: "not forwarded" },
      {
        name: "build",
        conclusion: "FAILURE",
        status: "COMPLETED",
        detailsUrl: "not forwarded",
      },
    ],
  })
  const value = await inspect(capture, repo, "prs", 8)
  assert.equal(value?.kind, "prs")
  assert.equal(value.title, "Example")
  assert.equal(value.status, "DRAFT")
  assert.equal(value.decision, "CHANGES_REQUESTED")
  assert.equal(value.description.length, 16000)
  assert.equal(value.reviews[0]?.body.length, 2048)
  assert.equal(value.comments.length, 20)
  assert.equal(value.comments[0]?.body, "1")
  assert.equal(value.truncated, true)
  assert.deepEqual(value.checks, [
    { name: "external", status: "PENDING" },
    { name: "build", status: "FAILURE" },
  ])
  assert.ok(!JSON.stringify(value).includes("not forwarded"))
  assert.deepEqual(calls[1]?.slice(0, 7), [
    "gh",
    "pr",
    "view",
    "8",
    "--repo",
    `github.com/${repo}`,
    "--json",
  ])
  assert.equal(calls.length, 3)
})
test("run ID is not run number; read-only view returns bounded jobs and steps, never logs", async () => {
  const job = {
    name: "Tests",
    status: "completed",
    conclusion: "failure",
    url: "not forwarded",
    steps: Array.from({ length: 31 }, () => ({
      name: "Unit",
      status: "completed",
      conclusion: "failure",
      log: "not forwarded",
    })),
  }
  const { capture, calls } = mock({
    databaseId: runId,
    number: 4,
    workflowName: "Check",
    displayTitle: "CI",
    event: "push",
    headSha: "a".repeat(40),
    jobs: Array.from({ length: 60 }, (_, i) => ({
      ...job,
      databaseId: 100 + i,
    })),
  })
  const value = await inspect(capture, repo, "actions", runId)
  assert.equal(value?.kind, "actions")
  assert.equal(value.number, 4)
  assert.equal(value.commit, "aaaaaaaa")
  assert.equal(value.jobs.length, 50)
  assert.equal(value.jobs[0]?.id, 100)
  assert.equal(value.jobs[0]?.steps.length, 30)
  assert.equal(value.jobs.flatMap((job) => job.steps).length, 200)
  assert.deepEqual(value.jobs[0]?.steps[0], { name: "Unit", status: "failure" })
  assert.equal(value.truncated, true)
  assert.ok(!JSON.stringify(value).includes("not forwarded"))
  assert.deepEqual(calls[1]?.slice(0, 7), [
    "gh",
    "run",
    "view",
    String(runId),
    "--repo",
    `github.com/${repo}`,
    "--json",
  ])
  assert.equal(calls.length, 3)
  assert.ok(!calls.flat().some((arg) => arg.includes("--log")))
})
test("mismatched IDs and changed or unsafe origins never return details", async () => {
  const unsafe = mock({}, "https://user:pass@github.com/test-owner/example")
  assert.equal(await inspect(unsafe.capture, repo, "prs", 1), undefined)
  assert.equal(unsafe.calls.length, 1)
  const changed = mock(
    { number: 1 },
    remote,
    "https://github.com/test-owner/other"
  )
  assert.equal(await inspect(changed.capture, repo, "prs", 1), undefined)
  assert.equal(
    await inspect(mock({ number: 2 }).capture, repo, "prs", 1),
    undefined
  )
  assert.equal(
    await inspect(
      mock({ number: 1, databaseId: 2 }).capture,
      repo,
      "actions",
      1
    ),
    undefined
  )
  const invalid = mock({})
  assert.equal(await inspect(invalid.capture, repo, "prs", -1), undefined)
  assert.equal(await inspect(invalid.capture, repo, "prs", runId), undefined)
  assert.equal(invalid.calls.length, 0)
})
test("links only address a known resource on HTTPS github.com", () => {
  assert.equal(detailLink(repo, "prs", 8), `https://github.com/${repo}/pull/8`)
  assert.equal(
    detailLink(repo, "actions", runId, 22),
    `https://github.com/${repo}/actions/runs/${runId}/job/22`
  )
  for (const name of [
    "example/..",
    "example/.",
    "https://other.test/x",
    "x/y?redirect=z",
    "x/y#z",
    "x/y/1",
    "x/%2f",
    "user@evil/repo",
  ])
    assert.equal(detailLink(name, "actions", runId), undefined)
  for (const n of [0, -1, Infinity, 0.5, Number.MAX_SAFE_INTEGER + 1])
    assert.equal(detailLink(repo, "actions", runId, n), undefined)
})
