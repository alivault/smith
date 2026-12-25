import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test, { type TestContext } from "node:test"
import {
  BACKGROUND_CONTEXT as ctx,
  type FolderPath,
} from "@earendil-works/pi-roam/v1"
import { NodeExecutionEnv } from "@earendil-works/pi-roam/v1/server"
import { userGit } from "./user-git.ts"

// Two clones of a local bare repository. No network, no personal configuration.
function fixture(t: TestContext) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "smith-git-")))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const config = join(root, "gitconfig")
  writeFileSync(
    config,
    "[user]\n name = Fixture\n email = fixture@example.invalid\n[init]\n defaultBranch = main\n[commit]\n gpgSign = false\n"
  )
  const old = { ...process.env }
  Object.assign(process.env, {
    GIT_CONFIG_GLOBAL: config,
    GIT_CONFIG_NOSYSTEM: "1",
  })
  t.after(() => {
    process.env = old
  })
  const git = (cwd: string, ...args: string[]) =>
    execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe" }).trim()
  const remote = join(root, "remote.git")
  git(root, "init", "-q", "--bare", remote)
  const clone = (name: string) => {
    const cwd = join(root, name) as FolderPath
    git(root, "clone", "-q", remote, cwd)
    const write = (path: string, text: string) =>
      writeFileSync(join(cwd, path), text)
    return {
      cwd,
      write,
      git: (...args: string[]) => git(cwd, ...args),
      own: userGit(new NodeExecutionEnv({ cwd }), cwd, ctx),
    }
  }
  const one = clone("one")
  one.write("tracked", "first")
  one.git("add", ".")
  one.git("commit", "-qm", "First")
  one.git("push", "-q", "-u", "origin", "main")
  return { root, one, clone }
}
const saying = (words: RegExp) => (error: unknown) => {
  const text = JSON.stringify(error) + String((error as Error).message)
  const data = JSON.stringify((error as { data?: unknown }).data ?? "")
  assert.match(text + data, words)
  return true
}

test("commits chosen files with the person's name, then pushes and pulls", async (t) => {
  const { one, clone } = fixture(t)
  const two = clone("two")
  one.write("tracked", "second")
  one.write("a new file", "new")
  one.write("later", "not now")
  assert.deepEqual(
    (await one.own.status()).files.map(({ path, kind }) => [path, kind]),
    [
      ["tracked", "changed"],
      ["a new file", "new"],
      ["later", "new"],
    ]
  )
  const commit = await one.own.act({
    kind: "commit",
    message: "-m is no option\n\nBody",
    paths: ["tracked", "a new file"],
  })
  assert.match(commit, /^Committed 2 files as [0-9a-f]{7,}\.$/)
  assert.equal(
    one.git("log", "-1", "--format=%an|%s|%b"),
    "Fixture|-m is no option|Body"
  )
  const status = await one.own.status()
  assert.deepEqual([status.ahead, status.behind], [1, 0])
  assert.deepEqual(
    status.files.map((file) => file.path),
    ["later"]
  )
  assert.equal(await one.own.act({ kind: "push" }), "Pushed 1 commit.")
  assert.equal(await two.own.act({ kind: "fetch" }), "1 commit to pull.")
  assert.equal(await two.own.act({ kind: "pull" }), "Pulled 1 commit.")
  assert.equal(readFileSync(join(two.cwd, "tracked"), "utf8"), "second")
})
test("what was staged beside the chosen files stays staged", async (t) => {
  const { one } = fixture(t)
  one.write("tracked", "changed")
  one.write("staged", "x")
  one.git("add", "staged")
  await one.own.act({ kind: "commit", message: "Only", paths: ["tracked"] })
  assert.equal(one.git("show", "--name-only", "--format=", "HEAD"), "tracked")
  assert.deepEqual((await one.own.status()).files, [
    { path: "staged", kind: "new", staged: true },
  ])
})
test("a deleted and a renamed file can be committed", async (t) => {
  const { one } = fixture(t)
  one.write("rename me", "a long enough text to be the same file")
  one.git("add", ".")
  one.git("commit", "-qm", "Second")
  one.git("mv", "rename me", "renamed")
  rmSync(join(one.cwd, "tracked"))
  one.write("other", "stays")
  await one.own.act({
    kind: "commit",
    message: "Both",
    paths: ["renamed", "tracked"],
  })
  assert.deepEqual(one.git("ls-files").split("\n"), ["renamed"])
  assert.deepEqual(
    (await one.own.status()).files.map((f) => f.path),
    ["other"]
  )
})
test("both sides moved: nothing is lost, and forcing needs to be asked", async (t) => {
  const { one, clone } = fixture(t)
  const two = clone("two")
  two.write("tracked", "theirs")
  await two.own.act({
    kind: "commit",
    message: "Theirs",
    paths: ["tracked"],
    push: true,
  })
  one.write("tracked", "ours")
  await assert.rejects(
    one.own.act({
      kind: "commit",
      message: "Ours",
      paths: ["tracked"],
      push: true,
    }),
    saying(/Committed 1 file as .*It is not pushed\. The remote has commits/)
  )
  assert.equal(one.git("log", "-1", "--format=%s"), "Ours")
  await assert.rejects(one.own.act({ kind: "pull" }), saying(/Both sides/))
  await assert.rejects(
    one.own.act({ kind: "push" }),
    saying(/Pull first|remote has commits/)
  )
  await one.own.act({ kind: "fetch" })
  await one.own.act({ kind: "push", force: true })
  await two.own.act({ kind: "fetch" })
  assert.equal(two.git("log", "-1", "--format=%s", "origin/main"), "Ours")
})
test("branches: a new one is published by its first push", async (t) => {
  const { one } = fixture(t)
  await one.own.act({ kind: "create", branch: "topic/new" })
  assert.equal((await one.own.status()).upstream, "")
  assert.equal(
    await one.own.act({ kind: "push" }),
    "Published topic/new to origin."
  )
  assert.equal((await one.own.status()).upstream, "origin/topic/new")
  await one.own.act({ kind: "switch", branch: "main" })
  assert.equal((await one.own.status()).branch, "main")
  for (const act of [
    { kind: "switch", branch: "nowhere" },
    { kind: "switch", branch: "--detach" },
    { kind: "create", branch: "-D" },
    { kind: "create", branch: "main" },
  ] as const)
    await assert.rejects(one.own.act(act))
  assert.equal((await one.own.status()).branch, "main")
})
test("discarding touches one listed file only", async (t) => {
  const { one, root } = fixture(t)
  one.write("tracked", "changed")
  one.write("new", "new")
  one.write(":(glob)*", "literal")
  mkdirSync(join(one.cwd, "folder"))
  writeFileSync(join(one.cwd, "folder/inside"), "x")
  const discard = (path: string) =>
    one.own.act({ kind: "discard", path, confirmed: true })
  await discard("tracked")
  assert.equal(readFileSync(join(one.cwd, "tracked"), "utf8"), "first")
  await discard(":(glob)*")
  await discard("folder/inside")
  assert.deepEqual(
    (await one.own.status()).files.map((f) => f.path),
    ["new"]
  )
  writeFileSync(join(root, "outside"), "x")
  for (const path of ["../outside", ".", "folder", "tracked"])
    await assert.rejects(discard(path))
  assert.ok(existsSync(join(root, "outside")))
  assert.ok(existsSync(join(one.cwd, "new")))
})
test("the person's hooks run, and their refusal is shown", async (t) => {
  const { one } = fixture(t)
  writeFileSync(
    join(one.cwd, ".git/hooks/pre-commit"),
    "#!/bin/sh\necho 'Lint failed in a.ts' >&2\nexit 1\n",
    { mode: 0o755 }
  )
  one.write("tracked", "changed")
  await assert.rejects(
    one.own.act({ kind: "commit", message: "x", paths: ["tracked"] }),
    saying(/Lint failed in a\.ts/)
  )
  assert.equal(one.git("log", "-1", "--format=%s"), "First")
})
test("a merge is finished with all of its files", async (t) => {
  const { one } = fixture(t)
  one.git("switch", "-qc", "side")
  one.write("tracked", "side")
  one.git("commit", "-qam", "Side")
  one.git("switch", "-q", "main")
  one.write("tracked", "main")
  one.git("commit", "-qam", "Main")
  assert.throws(() => one.git("merge", "side"))
  assert.equal((await one.own.status()).files[0]!.kind, "conflict")
  one.write("tracked", "resolved")
  await one.own.act({ kind: "commit", message: "Merged", paths: ["tracked"] })
  assert.equal(one.git("log", "-1", "--format=%p").split(" ").length, 2)
})
