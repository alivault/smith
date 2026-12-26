import assert from "node:assert/strict"
import test from "node:test"
import {
  isPicture,
  joined,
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
