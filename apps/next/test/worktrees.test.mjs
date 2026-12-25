import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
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
import { copyFiles, createWorktree } from "../plugins/smith/start/worktrees.mjs"

function fixture(t) {
  const temp = realpathSync(mkdtempSync(join(tmpdir(), "smith worktrees-")))
  t.after(() => rmSync(temp, { recursive: true, force: true }))
  const repo = join(temp, "Example Repo"),
    data = join(temp, "data")
  mkdirSync(repo)
  mkdirSync(data)
  function git(cwd, ...args) {
    return execFileSync(
      "git",
      [
        "-c",
        "core.hooksPath=/dev/null",
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@example.invalid",
        ...args,
      ],
      {
        cwd,
        encoding: "utf8",
        env: { PATH: process.env.PATH, HOME: temp, GIT_CONFIG_NOSYSTEM: "1" },
      }
    ).trim()
  }
  git(repo, "init", "-q", "-b", "main")
  return { repo, data, git, temp }
}

test("starts from committed HEAD, preserves subfolders and dirty changes, skips hooks", async (t) => {
  const { repo, data, git, temp } = fixture(t)
  const sub = join(repo, "src")
  mkdirSync(sub)
  writeFileSync(join(sub, "file"), "committed")
  git(repo, "add", "src")
  git(repo, "commit", "-qm", "initial")
  writeFileSync(join(sub, "file"), "local")
  git(repo, "add", "src")
  writeFileSync(join(repo, ".env"), "private")
  git(repo, "config", "core.hooksPath", temp)
  for (const hook of ["post-checkout", "reference-transaction"])
    writeFileSync(join(temp, hook), "#!/bin/sh\nexit 1\n", { mode: 0o755 })
  const first = await createWorktree(sub, "Fix #42", data)
  assert.match(first.branch, /^smith\/fix-42-[0-9a-f]{6}$/)
  assert.equal(
    first.folder,
    join(data, "worktrees", "example-repo", first.branch.slice(6), "src")
  )
  assert.equal(git(first.folder, "branch", "--show-current"), first.branch)
  assert.equal(readFileSync(join(first.folder, "file"), "utf8"), "committed")
  assert.ok(!existsSync(join(first.folder, "..", ".env")))
  assert.equal(git(repo, "branch", "--show-current"), "main")
  assert.equal(git(repo, "status", "--porcelain"), "M  src/file\n?? .env")
  const second = await createWorktree(first.folder, "Fix #42", data)
  assert.notEqual(second.branch, first.branch)
  assert.equal(
    second.folder,
    join(data, "worktrees", "example-repo", second.branch.slice(6), "src")
  )
})

test("rejects missing HEAD, nested storage, symlink redirects and checkout commands", async (t) => {
  const { repo, data, git, temp } = fixture(t)
  await assert.rejects(() => createWorktree(temp, undefined, data))
  await assert.rejects(() => createWorktree(repo, undefined, data))
  git(repo, "commit", "--allow-empty", "-qm", "initial")
  await assert.rejects(() => createWorktree(repo, undefined, repo), /outside/)
  symlinkSync(temp, join(data, "worktrees"))
  await assert.rejects(
    () => createWorktree(repo, undefined, data),
    /Expected a directory/
  )
  git(repo, "config", "filter.custom.smudge", "false")
  await assert.rejects(() => createWorktree(repo, undefined, data), /filters/)
  assert.equal(git(repo, "branch", "--format=%(refname:short)"), "main")
})

test("names are labels, never options, paths or existing branch references", async (t) => {
  const { repo, data, git } = fixture(t)
  git(repo, "commit", "--allow-empty", "-qm", "initial")
  const { branch, folder } = await createWorktree(
    repo,
    "--force ../../main; $(touch oops)\n",
    data
  )
  assert.match(branch, /^smith\/force-+main-touch-oops-[0-9a-f]{6}$/)
  assert.equal(folder, join(data, "worktrees", "example-repo", branch.slice(6)))
  assert.ok(!existsSync(join(repo, "oops")))
  assert.match(
    (await createWorktree(repo, undefined, data)).branch,
    /^smith\/agent-[0-9a-f]{6}$/
  )
})

test("copies only plain private files of the top folder, never over the checkout", async (t) => {
  const { repo, data, git, temp } = fixture(t)
  writeFileSync(join(repo, ".gitignore"), ".env*\n!.env.example\nlocal.json\n")
  writeFileSync(join(repo, ".env.example"), "KEY=committed")
  git(repo, "add", ".")
  git(repo, "commit", "-qm", "Files")
  writeFileSync(join(repo, ".env.example"), "KEY=changed")
  writeFileSync(join(repo, ".env"), "KEY=secret", { mode: 0o600 })
  writeFileSync(join(repo, ".env.local"), "A=1")
  writeFileSync(join(repo, "local.json"), "{}")
  writeFileSync(join(repo, ".env.big"), Buffer.alloc(1024 * 1024 + 1))
  mkdirSync(join(repo, ".env.d"))
  writeFileSync(join(temp, "outside"), "outside")
  symlinkSync(join(temp, "outside"), join(repo, ".env.link"))
  const { folder, copied } = await createWorktree(
    repo,
    "files",
    data,
    undefined,
    [".env*"]
  )
  assert.deepEqual(copied.sort(), [".env", ".env.local"])
  assert.equal(readFileSync(join(folder, ".env"), "utf8"), "KEY=secret")
  assert.equal(statSync(join(folder, ".env")).mode & 0o777, 0o600)
  assert.equal(
    readFileSync(join(folder, ".env.example"), "utf8"),
    "KEY=committed"
  )
  assert.ok(!existsSync(join(folder, "local.json")))
  assert.equal(git(folder, "status", "--porcelain"), "")
  // A star is the only thing with a meaning. A pattern can't leave the folder.
  assert.deepEqual(copyFiles(repo, folder, ["local.json"]), ["local.json"])
  assert.deepEqual(copyFiles(repo, folder, [".*", "local.json"]), [])
  assert.deepEqual(copyFiles(repo, folder, ["../outside", "(", "[a-z]*"]), [])
  assert.deepEqual((await createWorktree(repo, "none", data)).copied, [])
})
