import assert from "node:assert/strict"
import test from "node:test"
import type { PersonId } from "@earendil-works/pi-roam/v1"
import {
  type InputAuthor,
  inputAuthor,
  saidParts,
} from "@earendil-works/pi-roam/v1/harness"
import { entryOf, linesOf } from "./server.ts"

test("a line ends at a newline only, wherever the file was cut", async () => {
  const text = `{"a":"one\u2028two"}\n{"b":2}\n{"c":"é"}`
  for (const size of [1, 3, 1000]) {
    async function* chunks() {
      for (let i = 0; i < text.length; i += size) yield text.slice(i, i + size)
    }
    const lines: string[] = []
    for await (const line of linesOf(chunks())) lines.push(line)
    assert.deepEqual(lines, text.split("\n"))
  }
})

test("a message has its author, words and pictures", () => {
  const owner: InputAuthor = {
    kind: "person",
    person: "p" as PersonId,
    name: "Ali",
  }
  const image = { type: "image" as const, mimeType: "image/png", data: "AA==" }
  const line = {
    id: 1,
    kind: "said" as const,
    said: "Look",
    images: [image],
    at: 7,
  }
  const mine = entryOf({ ...line, own: true }, owner)
  assert.deepEqual(inputAuthor(mine), owner)
  const [message] = mine.model as { content: unknown[]; timestamp: number }[]
  assert.equal(message!.timestamp, 7)
  assert.deepEqual(saidParts(message!.content, mine), [
    { type: "text", text: "Look" },
    image,
  ])
  assert.equal(
    inputAuthor(entryOf({ ...line, own: false }, owner))?.kind,
    "plugin"
  )
})
