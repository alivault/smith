import assert from "node:assert/strict"
import test from "node:test"
import { remark, snippet } from "./remark.ts"

test("a comment says where and shows the code, whatever it holds", () => {
  const text = "one\ntwo ```\nthree\n"
  assert.equal(snippet(text, 2, 3), "two ```\nthree")
  assert.equal(
    remark("a/b.md", 2, 3, snippet(text, 2, 3), " Why? "),
    "a/b.md:L2-L3: Why?\n````md\ntwo ```\nthree\n````"
  )
  assert.equal(
    remark("Makefile", 1, 1, "x", "y"),
    "Makefile:L1: y\n```\nx\n```"
  )
  assert.match(snippet("x\n".repeat(50), 1, 50), /… \(30 more lines\)$/)
})
