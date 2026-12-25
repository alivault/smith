import { strict as assert } from "node:assert"
import { test } from "node:test"
import { project, repository } from "./server.ts"

test("only owner/name leaves the machine for a GitHub origin", () => {
  for (const remote of [
    "git@github.com:owner/project.git",
    "ssh://git@github.com/owner/project.git",
    "https://github.com/owner/project/\n",
  ]) {
    assert.equal(repository(remote), "owner/project")
  }
  for (const remote of [
    "https://user:token@github.com/owner/project",
    "https://github.com/owner/project?token=test",
    "git@github.com.other:owner/project",
    "git@github.com:owner/..",
    "file:///owner/project",
  ]) {
    assert.equal(repository(remote), "")
  }
})

test("only projected fields are returned, with bounded body and distinct run id and number", () => {
  const [run, pr] = project(
    JSON.stringify([
      {
        number: 3,
        databaseId: 39000000000,
        displayTitle: "Build",
        workflowName: "CI",
        conclusion: "success",
        url: "not forwarded",
      },
      {
        number: 8,
        title: "Draft",
        state: "OPEN",
        isDraft: true,
        author: { login: "dev" },
        labels: [{ name: "fix" }],
        body: "a".repeat(8000),
      },
    ])
  )
  assert.equal(run?.id, 39000000000)
  assert.equal(run.number, 3)
  assert.equal(run.author, "CI")
  assert.equal("url" in run, false)
  assert.equal(pr?.status, "draft")
  assert.equal(pr.author, "dev")
  assert.deepEqual(pr.labels, ["fix"])
  assert.equal(pr.body.length, 6001)
})
