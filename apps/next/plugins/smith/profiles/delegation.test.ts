import assert from "node:assert/strict"
import test from "node:test"
import { guardedShell, mismatchedTask } from "./delegation.ts"

test("delegated shell: block privileged and protected or ambiguous pushes, not ordinary work", () => {
  for (const command of [
    "sudo sh",
    "env FOO=1 /usr/bin/sudo -n ls",
    "doas ls",
    "git push",
    "git push --mirror",
    "git push --all origin",
    "git push origin HEAD",
    "git push origin HEAD:refs/heads/main",
    "git -C dir push origin +feature:master",
    "echo ok && git push origin main",
    `bash -c 'git push origin main'`,
  ])
    assert.ok(guardedShell(command), command)
  for (const command of [
    "echo sudo",
    "git status",
    "git push origin HEAD:refs/heads/feature",
    "git push -u origin feature",
    'echo "git push"',
    "npm run test",
  ])
    assert.ok(!guardedShell(command), command)
})
test("refuse explicit write tasks for read-only native subagents", () => {
  for (const task of ["Edit README.md", "Commit the patch", "Open a PR"])
    assert.ok(mismatchedTask({ task, tools: ["read"] }), task)
  for (const task of ["Review README.md", "Do not commit", "Read the git log"])
    assert.ok(!mismatchedTask({ task, tools: ["read"] }), task)
  assert.ok(!mismatchedTask({ task: "Edit README.md", tools: ["edit"] }))
})
