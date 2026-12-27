import assert from "node:assert/strict"
import { mkdtemp, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"

import { downloadNotes } from "../src/plugins/builtin/browser.ts"
import { downloadsDir, freeDownloadPath } from "../src/services/browser.ts"

void test("downloads go to ~/Downloads unless SMITH_DOWNLOADS_DIR is set", () => {
  const saved = process.env.SMITH_DOWNLOADS_DIR
  try {
    delete process.env.SMITH_DOWNLOADS_DIR
    assert.match(downloadsDir(), /\/Downloads$/)
    process.env.SMITH_DOWNLOADS_DIR = "/tmp/elsewhere"
    assert.equal(downloadsDir(), "/tmp/elsewhere")
  } finally {
    if (saved === undefined) delete process.env.SMITH_DOWNLOADS_DIR
    else process.env.SMITH_DOWNLOADS_DIR = saved
  }
})

void test("a download never replaces a file, and keeps its name in the folder", async () => {
  const dir = await mkdtemp(join(tmpdir(), "smith-downloads-"))
  assert.equal(freeDownloadPath(dir, "AuthKey_X.p8"), join(dir, "AuthKey_X.p8"))
  await writeFile(join(dir, "AuthKey_X.p8"), "a")
  assert.equal(
    freeDownloadPath(dir, "AuthKey_X.p8"),
    join(dir, "AuthKey_X (2).p8")
  )
  await writeFile(join(dir, "AuthKey_X (2).p8"), "b")
  assert.equal(
    freeDownloadPath(dir, "AuthKey_X.p8"),
    join(dir, "AuthKey_X (3).p8")
  )
  // A name with a path or a leading dot stays in the folder and visible.
  assert.equal(freeDownloadPath(dir, "../../etc/passwd"), join(dir, "passwd"))
  assert.equal(freeDownloadPath(dir, ".env"), join(dir, "env"))
  assert.equal(freeDownloadPath(dir, ""), join(dir, "download"))
})

void test("the agent reads where each download went", () => {
  assert.equal(downloadNotes([]), "")
  assert.equal(
    downloadNotes([
      { path: "/Users/a/Downloads/k.p8" },
      { name: "big.zip", error: "canceled" },
    ]),
    "Downloaded: /Users/a/Downloads/k.p8\nDownload of big.zip failed: canceled\n"
  )
})
