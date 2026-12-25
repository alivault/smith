import assert from "node:assert/strict"
import test from "node:test"
import { checkValue } from "@earendil-works/pi-roam/v1"
import { files, inspect } from "./inspect.ts"
import { diffRows } from "./diff.ts"
import { changedFiles, patchLimit } from "./inspection.ts"
import { origin, type Capture } from "./issues.ts"

const repo = "owner/project",
  remote = `https://github.com/${repo}.git`
const snapshot = {
  head: "a".repeat(40),
  base: "b".repeat(40),
  files: 21,
  added: 1,
  removed: 1,
}
const pr = {
  number: 7,
  base: { repo: { full_name: repo }, sha: snapshot.base },
  head: { sha: snapshot.head },
  changed_files: 21,
  additions: 1,
  deletions: 1,
}
const patch = "@@ -8,2 +9,2 @@\n same\n-old\n+<script>example</script>"
const file = {
  filename: "--help $(ignored)\u202e.html",
  previous_filename: "old.html",
  status: "renamed",
  additions: 1,
  deletions: 1,
  patch,
  raw_url: "not forwarded",
}
function fixture(values: unknown[]) {
  const calls: string[][] = []
  const capture: Capture = async (argv) => {
    calls.push(argv)
    const next = values.shift()
    return typeof next === "string" ? next : (JSON.stringify(next) ?? "")
  }
  return { calls, capture }
}
test("inspect supplies a verified, bounded PR snapshot, not arbitrary git refs", async () => {
  for (const headRefOid of [snapshot.head, "--help"]) {
    const { capture } = fixture([
      remote,
      {
        number: 7,
        headRefOid,
        baseRefOid: snapshot.base,
        changedFiles: 21,
        additions: 1,
        deletions: 1,
      },
      remote,
    ])
    const detail = await inspect(capture, repo, "prs", 7)
    assert.equal(detail?.kind, "prs")
    assert.deepEqual(
      detail.revision,
      headRefOid === snapshot.head ? snapshot : undefined
    )
  }
})
test("read-only GETs bracket files with verified PR revisions; no path or arbitrary URL in argv", async () => {
  const { capture, calls } = fixture([remote, pr, [file], pr, remote])
  const rows = await files(capture, repo, 7, snapshot, 2)
  const get = ["gh", "api", "--hostname", "github.com", "--method", "GET"]
  const endpoint = `repos/${repo}/pulls/7`
  assert.deepEqual(calls, [
    origin,
    [...get, endpoint],
    [...get, `${endpoint}/files?per_page=20&page=2`],
    [...get, endpoint],
    origin,
  ])
  assert.deepEqual(rows, [
    {
      path: "--help $(ignored)�.html",
      previous: "old.html",
      status: "renamed",
      added: 1,
      removed: 1,
      patch,
      truncated: false,
    },
  ])
  assert.equal(checkValue(changedFiles, rows), undefined)
})
test("reject changed refs, mismatched base repository, origin, ID, totals or page size", async () => {
  for (const stale of [
    { ...pr, number: 8 },
    { ...pr, head: { sha: snapshot.base } },
    { ...pr, base: { ...pr.base, sha: snapshot.head } },
    { ...pr, base: { ...pr.base, repo: { full_name: "elsewhere/repo" } } },
    { ...pr, changed_files: 22 },
  ]) {
    const early = fixture([remote, stale])
    assert.equal(await files(early.capture, repo, 7, snapshot, 2), undefined)
    assert.equal(early.calls.length, 2)
    assert.equal(
      await files(
        fixture([remote, pr, [file], stale, remote]).capture,
        repo,
        7,
        snapshot,
        2
      ),
      undefined
    )
  }
  for (const answers of [
    [remote, pr, [file], pr, remote + "x"],
    [remote, pr, [file, file]],
    ["not a remote"],
  ])
    assert.equal(
      await files(fixture(answers).capture, repo, 7, snapshot, 2),
      undefined
    )
  const { capture, calls } = fixture([])
  for (const page of [0, 1.1, 3, NaN])
    assert.equal(await files(capture, repo, 7, snapshot, page), undefined)
  assert.equal(
    await files(capture, repo, 7, { ...snapshot, files: 8000 }, 151),
    undefined
  )
  assert.equal(await files(capture, "owner/..", 7, snapshot, 2), undefined)
  assert.equal(await files(capture, repo, -1, snapshot, 2), undefined)
  assert.equal(calls.length, 0)
})
test("bound large patches, lines and filenames; preserve missing binary patches without diagnostics", async () => {
  const list = Array.from({ length: 20 }, (_, i) => ({
    ...file,
    filename: "x".repeat(5000),
    patch:
      i === 0
        ? undefined
        : i === 1
          ? "+x\n".repeat(10000)
          : "\u0000" + "x".repeat(40000),
  }))
  const rows = await files(
    fixture([remote, pr, list, pr, remote]).capture,
    repo,
    7,
    snapshot,
    1
  )
  assert.equal(checkValue(changedFiles, rows), undefined)
  assert.equal(rows?.[0]?.patch, "")
  assert.equal(rows?.[1]?.patch.split("\n").length, 240)
  assert.equal(rows?.[2]?.path.length, 1024)
  assert.equal(rows?.[2]?.patch.length, patchLimit)
  assert.equal(rows?.[2]?.patch[0], "�")
  assert.ok(rows?.slice(1).every((row) => row.truncated))
  await assert.rejects(
    files(
      fixture([remote, pr, [{ ...file, deletions: -1 }], pr, remote]).capture,
      repo,
      7,
      snapshot,
      2
    )
  )
})
test("unified hunks reset line numbers and preserve markup as literal text", () => {
  const rows = diffRows(
    patch + "\n\\ No newline at end of file\n@@ -0,0 +1 @@\n+new"
  )
  assert.deepEqual(rows[1], {
    kind: "context",
    text: " same",
    before: 8,
    after: 9,
  })
  assert.deepEqual(rows[2], { kind: "remove", text: "-old", before: 9 })
  assert.deepEqual(rows[3], {
    kind: "add",
    text: "+<script>example</script>",
    after: 10,
  })
  assert.equal(rows[4]?.kind, "meta")
  assert.deepEqual(rows.at(-1), { kind: "add", text: "+new", after: 1 })
})
