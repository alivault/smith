import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { writeFile, readFile } from "node:fs/promises"
import { join } from "node:path"
import { test } from "node:test"
import { fetchRemotes } from "../src/plugins/builtin/git/actions.ts"
import { status } from "../src/services/git.ts"
import { tempDir } from "./support.ts"

function git(cwd: string, ...args: string[]) {
  return execFileSync(
    "git",
    ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args],
    {
      cwd,
      encoding: "utf8",
      env: {
        ...process.env,
        GIT_CONFIG_GLOBAL: "/dev/null",
        GIT_CONFIG_NOSYSTEM: "1",
      },
    }
  ).trim()
}

void test("fetch refreshes incoming commits without changing HEAD, index or working files", async () => {
  const source = await tempDir("smith-upstream-")
  git(source, "init", "-qb", "main")
  git(source, "commit", "--allow-empty", "-qm", "initial")
  await assert.rejects(fetchRemotes(source), /No Git remote/)
  const cwd = await tempDir("smith-checkout-")
  git(cwd, "clone", "-q", source, ".")
  assert.equal((await fetchRemotes(cwd)).message, "Nothing to pull")
  const head = git(cwd, "rev-parse", "HEAD")
  const file = join(cwd, "local.txt")
  await writeFile(file, "staged")
  git(cwd, "add", "local.txt")
  await writeFile(file, "unstaged")
  git(source, "commit", "--allow-empty", "-qm", "remote")
  assert.equal((await status(cwd))?.behind, 0)
  assert.equal((await fetchRemotes(cwd)).message, "1 commit to pull")
  assert.equal((await status(cwd))?.behind, 1)
  assert.equal(git(cwd, "rev-parse", "HEAD"), head)
  assert.equal(git(cwd, "show", ":local.txt"), "staged")
  assert.equal(await readFile(file, "utf8"), "unstaged")
  git(cwd, "commit", "-qm", "local")
  assert.match((await fetchRemotes(cwd)).message, /diverged/)
  git(cwd, "branch", "--unset-upstream")
  assert.match((await fetchRemotes(cwd)).message, /No upstream/)
})
