/** The state of the repositories for the Projects page (the Git plugin). */
import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import { chmod, mkdir, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { test } from "node:test"
import { promisify } from "node:util"

import {
  GitOverviews,
  parseStatus,
  type GitOverviewAnswer,
} from "../src/plugins/builtin/git/overview.ts"
import { tempDir } from "./support.ts"

const run = promisify(execFile)

async function git(cwd: string, ...args: string[]) {
  await run("git", ["-c", "user.name=T", "-c", "user.email=t@t", ...args], {
    cwd,
  })
}

async function commit(cwd: string, file: string, subject: string) {
  await writeFile(join(cwd, file), `${subject}\n`)
  await git(cwd, "add", ".")
  await git(cwd, "commit", "-qm", subject)
}

async function repository(root: string, name: string) {
  const path = join(root, name)
  await mkdir(path)
  await git(path, "init", "-q", "-b", "main")
  await commit(path, "a.txt", `First of ${name}`)
  return path
}

function repositoryOf(answer: GitOverviewAnswer | undefined) {
  assert.equal(answer?.state, "repository")
  return (answer as Extract<GitOverviewAnswer, { state: "repository" }>)
    .repository
}

test("git overview: clean, changed, detached, and no repository", async () => {
  const root = await tempDir("smith-git-overview-")
  const clean = await repository(root, "clean")
  const changed = await repository(root, "changed")
  await writeFile(join(changed, "a.txt"), "two\n")
  await writeFile(join(changed, "new file.txt"), "new\n")

  const detached = await repository(root, "detached")
  await git(detached, "checkout", "-q", "--detach")
  const empty = join(root, "empty")
  await mkdir(empty)
  await git(empty, "init", "-q", "-b", "main")
  const plain = join(root, "plain")
  await mkdir(plain)
  const missing = join(root, "missing")

  const folders = [clean, changed, detached, empty, plain, missing]
  const answers = await new GitOverviews({ waitMs: 20_000 }).read(folders)
  assert.deepEqual(Object.keys(answers).sort(), [...folders].sort())

  const first = repositoryOf(answers[clean])
  assert.equal(first.branch, "main")
  assert.equal(first.changedFiles, 0)

  assert.equal(repositoryOf(answers[changed]).changedFiles, 2)

  const loose = repositoryOf(answers[detached])
  assert.equal(loose.branch, undefined)
  assert.match(loose.revision ?? "", /^[0-9a-f]{7}$/)

  const unborn = repositoryOf(answers[empty])
  assert.deepEqual(unborn, { branch: "main", changedFiles: 0 })
  assert.deepEqual(answers[plain], { state: "none" })
  assert.deepEqual(answers[missing], { state: "none" })
})

test("git overview: the status text of a merge and of a rename", () => {
  assert.deepEqual(
    parseStatus(
      [
        "# branch.oid 1234567890abcdef",
        "# branch.head feature/one",
        "# branch.upstream origin/feature/one",
        "# branch.ab +3 -0",
        "2 R. N... 100644 100644 100644 a a R100 new\told",
        "u UU N... 100644 100644 100644 100644 a a a both",
        "? folder/",
        "",
      ].join("\n")
    ),
    {
      branch: "feature/one",
      revision: "1234567",
      changedFiles: 3,
    }
  )
})

test("git overview: a git that hangs does not hold the other folders", async () => {
  const root = await tempDir("smith-git-overview-slow-")
  const fast = await repository(root, "fast")
  const slow = await repository(root, "slow")
  // A git that hangs in one folder, with a child that keeps its output open.
  const bin = join(root, "bin")
  await mkdir(bin)
  const { stdout } = await run("which", ["git"])
  await writeFile(
    join(bin, "git"),
    `#!/bin/sh\necho "$*" >> ${root}/calls\ncase "$2" in\n  */slow) sleep 4; exit 0 ;;\nesac\nexec ${stdout.trim()} "$@"\n`
  )
  await chmod(join(bin, "git"), 0o755)
  const path = process.env.PATH
  process.env.PATH = `${bin}:${path}`
  try {
    // One place, so the slow folder must give it back.
    const overviews = new GitOverviews({
      concurrency: 1,
      timeoutMs: 1000,
      waitMs: 300,
    })
    const started = Date.now()
    const first = await overviews.read([slow, fast])
    assert.ok(Date.now() - started < 900, "the answer does not wait")
    assert.deepEqual(first[slow], { state: "pending" })

    const later = new GitOverviews({ timeoutMs: 500, waitMs: 10_000 })
    const both = await later.read([slow, fast])
    assert.deepEqual(both[slow], {
      state: "failed",
      message: "git command timed out",
    })
    assert.equal(repositoryOf(both[fast]).branch, "main")

    // The place is free again, and the failed folder is not tried again.
    const after = await overviews.read([fast], 0)
    if (after[fast]?.state === "pending")
      await new Promise((done) => setTimeout(done, 1500))
    const { readFile } = await import("node:fs/promises")
    const calls = await readFile(join(root, "calls"), "utf8")
    const last = await overviews.read([slow, fast])
    assert.equal(last[slow]?.state, "failed")
    assert.equal(repositoryOf(last[fast]).branch, "main")
    assert.equal(await readFile(join(root, "calls"), "utf8"), calls)
    assert.ok(calls.includes("--no-optional-locks"))
  } finally {
    process.env.PATH = path
  }
})

test("git overview: clients share an answer until it is old", async () => {
  const root = await tempDir("smith-git-overview-cache-")
  const repo = await repository(root, "repo")
  let now = 1_000_000
  const overviews = new GitOverviews({ waitMs: 10_000, now: () => now })
  const files = async (maxAgeMs?: number) =>
    repositoryOf((await overviews.read([repo], maxAgeMs))[repo]).changedFiles
  assert.equal(await files(), 0)
  await writeFile(join(repo, "a.txt"), "two\n")
  now += 5000
  assert.equal(await files(), 0)
  assert.equal(await files(750), 1)
  await writeFile(join(repo, "b.txt"), "new\n")
  now += 11_000
  assert.equal(await files(), 2)
})
