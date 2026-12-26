import assert from "node:assert/strict"
import test from "node:test"
import {
  isPicture,
  joined,
  saidWithPictures,
  split,
} from "../lib/transcript/smith-picture-parts.ts"

const upload = (label) => ({ kind: "upload", id: label, label })
const file = (label, path) => ({
  kind: "mention",
  id: path,
  label,
  type: "pi.files.file",
  subject: { machine: "m", path },
})
const landed = file("a.png", "/home/me/.local/share/pi/uploads/s1/1f-a.png")

test("only attached pictures", () => {
  for (const chip of [
    upload("a.png"),
    upload("IMG 1.JPEG"),
    landed,
    file("a.png", "C:\\Users\\me\\AppData\\Pi\\uploads\\s1\\1f-a.png"),
  ])
    assert.equal(isPicture(chip), true, chip.id)
  for (const chip of [
    upload("notes.txt"),
    upload("png"),
    // Mentioned with @.
    file("public/logo.png", "/work/public/logo.png"),
    file("a.txt", "/x/Pi/uploads/s1/1f-a.txt"),
    { ...landed, type: "other" },
    { ...landed, subject: null },
    { kind: "paste", id: "1", label: "a.png" },
  ])
    assert.equal(isPicture(chip), false, chip.id)
})
test("a draft is taken apart and put together", () => {
  const notes = upload("notes.txt")
  const text = ["Look at ", notes, " "]
  // A space that is being written stays.
  assert.deepEqual(split(joined([landed], text)), { pictures: [landed], text })
  assert.deepEqual(split([landed, "hi "]), {
    pictures: [landed],
    text: ["hi "],
  })
  assert.equal(joined([], text), text)
  assert.equal(split(text).text, text)
  // A message that comes back has them at its end.
  const b = upload("b.png")
  assert.deepEqual(split(["Hello", " ", landed, " ", b]), {
    pictures: [landed, b],
    text: ["Hello"],
  })
  assert.deepEqual(split(["Hello ", landed, " ", b, "\n", "more"]), {
    pictures: [landed, b],
    text: ["Hello\nmore"],
  })
})

test("a sent message's words without its pictures", () => {
  const { type, subject } = landed
  const mention = (text, label, more = {}) => {
    const at = text.indexOf(`@${label}`)
    return { type, subject, label, at, end: at + label.length + 1, ...more }
  }
  let text = "Match @lib/a.ts and this @a.png @b.png"
  const other = mention(text, "lib/a.ts", { subject: { path: "/w/lib/a.ts" } })
  let said = saidWithPictures(text, [
    other,
    mention(text, "a.png"),
    mention(text, "b.png", { outcome: "expanded" }),
  ])
  assert.equal(said.text, "Match @lib/a.ts and this")
  assert.deepEqual(said.mentions, [other])
  assert.equal(said.pictures.length, 2)
  // Before the words, and a mention after it moves along.
  text = "@a.png What is @lib/a.ts"
  said = saidWithPictures(text, [
    mention(text, "a.png"),
    mention(text, "lib/a.ts", { subject: { path: "/w/lib/a.ts" } }),
  ])
  assert.equal(said.text, "What is @lib/a.ts")
  const [{ at, end }] = said.mentions
  assert.equal(said.text.slice(at, end), "@lib/a.ts")
  // One the agent did not get says so in the text.
  text = "See @a.png"
  const failed = [mention(text, "a.png", { outcome: "failed" })]
  assert.equal(saidWithPictures(text, failed).text, text)
  assert.equal(saidWithPictures(text, failed).mentions, failed)
})
