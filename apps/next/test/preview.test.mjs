import assert from "node:assert/strict"
import test from "node:test"
import {
  previewUrl,
  visit,
  empty,
} from "../plugins/smith/preview/navigation.ts"

const address = (value) => previewUrl(value, "http://localhost:3143")
test("preview normalizes dev ports and accepts only targets supported by the frame policy", () => {
  assert.equal(address(":5173/test"), "http://localhost:5173/test")
  assert.equal(address("3000"), "http://localhost:3000/")
  assert.equal(address("example.org"), "https://example.org/")
  assert.equal(address("127.0.0.1:3001"), "http://127.0.0.1:3001/")
  for (const bad of [
    "",
    "http://localhost:3143/path",
    "https://username:password@example.org",
    "javascript:alert(1)",
    "file:///test",
    "0",
    "66000",
    "http://example.org",
    "https://example.org\nnext",
  ])
    assert.equal(address(bad), undefined, bad)
})

test("preview history drops forward entries after branching and bounds the list", () => {
  let history = visit(visit(empty, "one"), "two")
  history = visit({ ...history, index: 0 }, "three")
  assert.deepEqual(history.urls, ["one", "three"])
  assert.equal(visit(history, "three"), history)
  for (let index = 0; index < 55; index++)
    history = visit(history, String(index))
  assert.equal(history.urls.length, 50)
  assert.equal(history.urls[history.index], "54")
})
