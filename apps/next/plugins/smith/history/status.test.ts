import assert from "node:assert/strict"
import test from "node:test"
import { branchName, explain, parseStatus } from "./status.ts"

const h = "0".repeat(40)
test("a status with every kind of change, and spaces in names", () => {
  const status = parseStatus(
    [
      `# branch.oid ${h}`,
      "# branch.head topic/one",
      "# branch.upstream origin/topic/one",
      "# branch.ab +2 -11",
      `1 .M N... 100644 100644 100644 ${h} ${h} a file.txt`,
      `1 A. N... 000000 100644 100644 ${h} ${h} added`,
      `1 .D N... 100644 100644 000000 ${h} ${h} gone`,
      `2 R. N... 100644 100644 100644 ${h} ${h} R100 new name`,
      "old name",
      `u UU N... 100644 100644 100644 100644 ${h} ${h} ${h} both`,
      "? not yet known",
      "",
    ].join("\0")
  )
  assert.deepEqual(status, {
    branch: "topic/one",
    upstream: "origin/topic/one",
    ahead: 2,
    behind: 11,
    more: false,
    files: [
      { path: "a file.txt", kind: "changed", staged: false },
      { path: "added", kind: "new", staged: true },
      { path: "gone", kind: "deleted", staged: false },
      { path: "new name", from: "old name", kind: "renamed", staged: true },
      { path: "both", kind: "conflict", staged: false },
      { path: "not yet known", kind: "new", staged: false },
    ],
  })
  assert.equal(parseStatus("# branch.head (detached)\0").branch, "")
  const many = parseStatus(
    Array.from({ length: 1002 }, (_, i) => `? ${i}`).join("\0")
  )
  assert.equal(many.files.length, 1000)
  assert.ok(many.more)
})
test("refusals say what to do, and never show a sign-in", () => {
  for (const [output, words] of [
    ["! [rejected] main -> main (fetch first)", /Pull first/],
    ["fatal: Not possible to fast-forward, aborting.", /Both sides/],
    ["git@github.com: Permission denied (publickey).", /could not sign in/],
    ["fatal: could not read Username for 'https://x'", /could not sign in/],
    ["*** Please tell me who you are.", /user\.name/],
    ["fatal: 'main' is already used by worktree at '/x'", /another worktree/],
  ] as const)
    assert.match(explain(output), words)
  const secret = explain(
    "fatal: repository 'https://me:token@example.org/x.git/' not found\nhint: x\n"
  )
  assert.equal(
    secret,
    "Git: fatal: repository 'https://example.org/x.git/' not found"
  )
  assert.equal(explain(""), "Git could not do that.")
  assert.ok(explain("x".repeat(5000)).length < 420)
})
test("branch names Git would refuse, or read as an option", () => {
  for (const name of ["main", "topic/new-thing", "fix_1.2", "é"])
    assert.ok(branchName(name), name)
  for (const name of ["", "-d", "a b", "a..b", "a/", "x.lock", "a:b", "a\nb"])
    assert.ok(!branchName(name), name)
})
