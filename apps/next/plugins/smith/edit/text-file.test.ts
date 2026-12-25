import assert from "node:assert/strict"
import {
  chmodSync,
  lstatSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1"
import { NodeExecutionEnv } from "@earendil-works/pi-roam/v1/server"
import { decode, textFile } from "./text-file.ts"

const bytes = (text: string) => new TextEncoder().encode(text)
const same = (text: string) => {
  const file = decode(bytes(text))
  return [
    file.text,
    new TextDecoder("utf-8", { ignoreBOM: true }).decode(
      file.encode(file.text)
    ),
  ]
}
test("line endings and a byte order mark come back as they were", () => {
  assert.deepEqual(same("a\nb\n"), ["a\nb\n", "a\nb\n"])
  assert.deepEqual(same("a\r\nb\r\n"), ["a\nb\n", "a\r\nb\r\n"])
  assert.deepEqual(same("\ufeffa\r\n"), ["a\n", "\ufeffa\r\n"])
  assert.deepEqual(same(""), ["", ""])
})
test("files a text field would change are refused", () => {
  for (const each of [
    bytes("a\r\nb\n"),
    bytes("\na\r\n"),
    bytes("a\rb"),
    bytes("a\0b"),
    new Uint8Array([0xff, 0xfe, 0x41]),
    new Uint8Array(1024 * 1024 + 1).fill(97),
  ])
    assert.throws(() => decode(each))
})
test("saves whole, keeps permissions and links, and never over a change", async (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "smith-edit-")))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const path = join(root, "run me.sh")
  writeFileSync(path, "one\r\n")
  chmodSync(path, 0o750)
  const link = join(root, "link")
  symlinkSync(path, link)
  const file = textFile(new NodeExecutionEnv({ cwd: root }), link, ctx)
  const opened = await file.open()
  assert.equal(opened.text, "one\n")
  const before = await file.stamp()
  const saved = await file.save("one\ntwo\n", opened.version)
  assert.equal(saved.kind, "saved")
  assert.equal(readFileSync(path, "utf8"), "one\r\ntwo\r\n")
  assert.equal(statSync(path).mode & 0o777, 0o750)
  assert.ok(lstatSync(link).isSymbolicLink())
  assert.notEqual(await file.stamp(), before)
  // Written by someone else since: kept, until the person says otherwise.
  writeFileSync(path, "theirs\n")
  const version = saved.kind === "saved" ? saved.version : ""
  assert.deepEqual(await file.save("mine\n", version), { kind: "changed" })
  assert.equal(readFileSync(path, "utf8"), "theirs\n")
  assert.equal((await file.save("mine\n", version, true)).kind, "saved")
  assert.equal(readFileSync(path, "utf8"), "mine\n")
  assert.deepEqual(readdirSync(root).sort(), ["link", "run me.sh"])
  // A folder that takes no new files.
  chmodSync(root, 0o550)
  try {
    const now = await file.open()
    assert.equal((await file.save("direct\n", now.version)).kind, "saved")
    assert.equal(readFileSync(path, "utf8"), "direct\n")
  } finally {
    chmodSync(root, 0o750)
  }
  for (const wrong of [root, join(root, "gone")])
    await assert.rejects(
      textFile(new NodeExecutionEnv({ cwd: root }), wrong, ctx).open()
    )
})
