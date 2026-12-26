import assert from "node:assert/strict"
import test from "node:test"
import { isNarration, narrated } from "../lib/transcript/smith-narration.ts"

const field = (number, bytes) => [
  number * 8 + 2,
  ...(bytes.length < 128
    ? [bytes.length]
    : [(bytes.length & 127) | 128, bytes.length >> 7]),
  ...bytes,
]
// The structure of the real ones.
const signature = (kind) =>
  Buffer.from([
    0x08,
    0x04,
    ...field(2, [
      ...field(1, [
        0x08,
        0x14,
        0x18,
        0x02,
        0x38,
        0x01,
        ...field(8, [...Buffer.from(kind)]),
      ]),
      ...Array.from({ length: 700 }, (_, i) => i % 251),
    ]),
  ]).toString("base64")

test("a signature says what a thinking part is", () => {
  assert.equal(isNarration(signature("narration")), true)
  for (const other of [
    signature("thinking"),
    "reasoning_content",
    "",
    "{}",
    undefined,
    signature("narration").slice(0, 8),
  ])
    assert.equal(isNarration(other), false)
})
test("only narration becomes text", () => {
  const thought = {
    type: "thinking",
    thinking: "a",
    thinkingSignature: signature("thinking"),
  }
  const said = {
    type: "thinking",
    thinking: "b",
    thinkingSignature: signature("narration"),
  }
  const call = { type: "toolCall", id: "1" }
  const plain = [{ role: "assistant", content: [thought, call] }]
  assert.equal(narrated(plain), plain)
  assert.equal(narrated(undefined), undefined)
  assert.deepEqual(
    narrated([{ role: "assistant", content: [thought, said, call] }]),
    [
      {
        role: "assistant",
        content: [thought, { type: "text", text: "b" }, call],
      },
    ]
  )
})
