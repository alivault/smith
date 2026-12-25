import { strict as assert } from "node:assert"
import { test } from "node:test"
import { historyCommand, parseDetail, parseLog } from "./git.ts"

const id = "abcde".repeat(8)

test("only full object ids can enter the fixed git show command", () => {
  for (const bad of [
    "",
    "--help",
    "HEAD",
    "deadbeef",
    `${id}~1`,
    `${id}\n`,
    `${id}:file`,
    `${id} --stat`,
    "x".repeat(40),
  ]) {
    assert.throws(() => historyCommand(bad))
  }
  for (const hash of [id, "b".repeat(64)]) {
    const argv = historyCommand(hash)
    assert.deepEqual(argv.slice(-2), [`${hash}^{commit}`, "--"])
    assert.ok(argv.includes("--no-ext-diff"))
    assert.ok(argv.includes("--no-textconv"))
    assert.ok(argv.includes("--no-show-signature"))
  }
})

test("log keeps unusual author and subject text, drops a partial record", () => {
  const row = [id, "A | B", "123", "Fix\tbug", ""].join("\0")
  assert.deepEqual(parseLog(row + row.slice(0, -1)), [
    { id, author: "A | B", at: 123000, subject: "Fix\tbug" },
  ])
})

test("detail splits on NUL, not diff markers, and bounds lines", () => {
  const body = "Text\n---\nNotes"
  const patch = "diff --git a/file b/file\n+test"
  assert.deepEqual(
    parseDetail({ text: `${body}\n\0\n---\n${patch}`, cut: false }),
    { body, patch, cut: false }
  )
  const many = parseDetail({
    text: "\0\n---\n" + "+x\n".repeat(4000),
    cut: false,
  })
  assert.ok(many.cut)
  assert.equal(many.patch.split("\n").length, 3000)
})
