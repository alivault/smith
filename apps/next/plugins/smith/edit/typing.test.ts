import assert from "node:assert/strict"
import test from "node:test"
import { type Change, enter, indentOf, tab } from "./typing.ts"

/** `|` marks the selection's ends. */
function run(
  marked: string,
  act: (...at: [string, number, number]) => Change | undefined
) {
  const from = marked.indexOf("|")
  const rest = marked.slice(0, from) + marked.slice(from + 1)
  const second = rest.indexOf("|")
  const to = second < 0 ? from : second
  const text =
    second < 0 ? rest : rest.slice(0, second) + rest.slice(second + 1)
  const change = act(text, from, to)
  if (!change) return marked
  const next = text.slice(0, change.from) + change.text + text.slice(change.to)
  const [a, b] = change.select
  return a === b
    ? `${next.slice(0, a)}|${next.slice(a)}`
    : `${next.slice(0, a)}|${next.slice(a, b)}|${next.slice(b)}`
}
test("the file's own indentation is used", () => {
  assert.equal(indentOf("a\n    b\n        c"), "    ")
  assert.equal(indentOf("a\n\tb"), "\t")
  assert.equal(indentOf("/*\n * a comment\n */\nif\n  x"), "  ")
  assert.equal(indentOf(""), "  ")
})
test("Enter keeps the indentation of its line", () => {
  assert.equal(run("  one|", enter), "  one\n  |")
  assert.equal(run("\tone|two|", enter), "\tone\n\t|")
  assert.equal(run(" | one", enter), " \n | one")
  assert.equal(run("|", enter), "\n|")
})
test("Tab types an indent, or moves the chosen lines", () => {
  const forward = (...at: [string, number, number]) => tab(...at, false, "  ")
  const back = (...at: [string, number, number]) => tab(...at, true, "  ")
  assert.equal(run("a|b", forward), "a  |b")
  assert.equal(run("|one\n\ntwo|\nx", forward), "  |one\n\n  two|\nx")
  // A line the selection only ends before stays.
  assert.equal(run("|one\n|two", forward), "  |one\n|two")
  assert.equal(run("    a|", back), "  a|")
  assert.equal(run("|  one\n two|", back), "|one\ntwo|")
  assert.equal(run("\ta|", back), "a|")
  assert.equal(run("a|", back), "a|")
  assert.equal(run("  |a", back), "|a")
})
