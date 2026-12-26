import assert from "node:assert/strict"
import test from "node:test"
import {
  cleanupCandidate,
  heuristicAgentName,
  namePrompt,
  roamName,
} from "./name.ts"

test("a name from the words of a message", () => {
  assert.equal(
    heuristicAgentName("Can you please fix the login page? It breaks.", 0),
    "fix the login page"
  )
  assert.equal(heuristicAgentName("  ", 2), "Image task")
  assert.equal(heuristicAgentName("", 0), undefined)
})
test("a model's answer without its wrapping", () => {
  assert.equal(cleanupCandidate('**Title: "Fix login."**\nMore'), "Fix login")
  assert.equal(
    cleanupCandidate("one two three four five six seven eight"),
    "one two three four five six"
  )
  assert.equal(cleanupCandidate(" \n"), undefined)
})
test("the name that Roam gives first", () => {
  assert.equal(roamName(" Fix\n\tthis  now "), "Fix this now")
  assert.equal(roamName("a".repeat(200)).length, 100)
  assert.equal(roamName(`${"a".repeat(99)}😀 more`), "a".repeat(99))
})
test("the prompt has the folder's name, not its path", () => {
  const prompt = namePrompt("Fix it", "/home/example/gallery/", 0)
  assert.ok(prompt.includes("Current folder: gallery\n"))
  assert.ok(!prompt.includes("/home"))
  assert.ok(prompt.endsWith("Fix it"))
})
