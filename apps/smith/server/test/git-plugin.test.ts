/**
 * The Git plugin on and off, over HTTP: the same addresses while it is on,
 * a clear 404 while it is off, and the parts of git that Smith keeps.
 */
import assert from "node:assert/strict"
import { execFile, spawn } from "node:child_process"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { test } from "node:test"
import { promisify } from "node:util"

import { smithPlugins } from "../src/plugins/index.ts"
import { gitPlugin } from "../src/plugins/builtin/git/plugin.ts"
import { tempDir } from "./support.ts"

const run = promisify(execFile)

type Answer = { status: number; body: Record<string, unknown> }
type Call = (path: string, body?: object) => Promise<Answer>

/** A server on a repository with one commit and one changed file. */
async function withServer(
  disabledPlugins: string[],
  body: (call: Call, repo: string) => Promise<void>
) {
  const root = await tempDir("smith-git-plugin-")
  const data = join(root, "data")
  const repo = join(root, "repo")
  await mkdir(data)
  await mkdir(repo)
  await writeFile(
    join(data, "settings.json"),
    JSON.stringify({ disabledPlugins })
  )
  await run("git", ["init", "-q", "-b", "main"], { cwd: repo })
  await writeFile(join(repo, "a.txt"), "one\n")
  await run("git", ["add", "."], { cwd: repo })
  await run(
    "git",
    ["-c", "user.name=T", "-c", "user.email=t@t", "commit", "-qm", "First"],
    { cwd: repo }
  )
  await writeFile(join(repo, "a.txt"), "two\n")
  const child = spawn(
    process.execPath,
    [
      "dist/smith-server.mjs",
      "serve",
      "--port",
      "0",
      "--data-dir",
      data,
      "--web-dir",
      "none",
    ],
    {
      env: {
        ...process.env,
        HOME: root,
        PI_CODING_AGENT_DIR: join(data, "agent"),
      },
      stdio: ["ignore", "pipe", "pipe"],
    }
  )
  let log = ""
  child.stdout.on("data", (chunk) => (log += String(chunk)))
  child.stderr.on("data", (chunk) => (log += String(chunk)))
  const exited = new Promise<void>((done) => child.once("exit", () => done()))
  try {
    let port: number | undefined
    for (let i = 0; i < 150 && !port; i++) {
      port = await readFile(join(data, "server.json"), "utf8").then(
        (text) => (JSON.parse(text) as { port: number }).port,
        () => undefined
      )
      if (child.exitCode !== null) throw new Error(log)
      if (!port) await new Promise((done) => setTimeout(done, 100))
    }
    assert.ok(port, log)
    await body(async (path, input) => {
      const response = await fetch(`http://127.0.0.1:${port}${path}`, {
        ...(input
          ? {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify(input),
            }
          : {}),
      })
      return {
        status: response.status,
        body: (await response.json()) as Record<string, unknown>,
      }
    }, repo)
  } finally {
    child.kill("SIGTERM")
    await exited
  }
}

/** The features in the manifest and of the hub's own machine. */
async function listedFeatures(call: Call) {
  const manifest = await call("/api/client/manifest")
  const { body } = await call("/api/machines")
  const [local] = body.machines as Array<{ id: string; features?: string[] }>
  const { features } = manifest.body.capabilities as { features: string[] }
  assert.deepEqual(local.features, features)
  return features
}

void test("the Git plugin is in the catalog and names its routes once", () => {
  assert.ok(smithPlugins.includes(gitPlugin))
  const names = (gitPlugin.routes ?? []).map(
    ({ method, path }) => `${method} ${path}`
  )
  assert.equal(new Set(names).size, names.length)
  assert.ok(names.every((name) => name.includes(" /api/git-")))
})

void test("with the plugin on, all addresses answer", async () => {
  await withServer([], async (call, repo) => {
    const cwd = `cwd=${encodeURIComponent(repo)}`
    const listed = await listedFeatures(call)
    for (const feature of ["git-plugin", "git", "git-history", "todo"])
      assert.ok(listed.includes(feature), feature)

    const changes = await call(`/api/git-changes?${cwd}`)
    assert.equal(changes.status, 200)
    const files = changes.body.files as Array<{ path: string }>
    assert.deepEqual(
      files.map((file) => file.path),
      ["a.txt"]
    )
    const commits = changes.body.commits
    assert.match(JSON.stringify(commits), /First/)
    assert.equal(
      (await call(`/api/git-changes?${cwd}&gitScope=branches`)).status,
      200
    )
    const diff = await call(`/api/git-diff?${cwd}&path=a.txt`)
    assert.equal(diff.status, 200)
    assert.equal((await call(`/api/git-status?${cwd}`)).status, 200)

    // The Projects page.
    assert.ok(listed.includes("git-overview"))
    const plain = join(repo, "..")
    const overview = await call(
      `/api/git-overview?${cwd}&cwd=${encodeURIComponent(plain)}&cwd=relative`
    )
    assert.equal(overview.status, 200)
    const folders = overview.body.folders as Record<
      string,
      { state: string; repository?: { branch?: string; changedFiles: number } }
    >
    assert.deepEqual(Object.keys(folders).sort(), [plain, repo].sort())
    assert.equal(folders[repo]?.repository?.branch, "main")
    assert.equal(folders[repo].repository.changedFiles, 1)
    assert.equal(folders[plain]?.state, "none")

    const discarded = await call("/api/git-discard", {
      cwd: repo,
      paths: ["a.txt"],
      path: "a.txt",
    })
    assert.equal(discarded.status, 200, JSON.stringify(discarded.body))
    assert.equal(await readFile(join(repo, "a.txt"), "utf8"), "one\n")
  })
})

void test("the files of a branch: committed, renamed, changed and new", async () => {
  await withServer([], async (call, repo) => {
    const cwd = `cwd=${encodeURIComponent(repo)}`
    const git = (...args: string[]) =>
      run("git", ["-c", "user.name=T", "-c", "user.email=t@t", ...args], {
        cwd: repo,
      })
    type Files = Array<{ status: string; path: string; linesAdded?: number }>
    const read = async () => {
      // Answers of a moment ago stay in the cache for less than a second.
      await new Promise((done) => setTimeout(done, 800))
      const answer = await call(`/api/git-branch-files?${cwd}`)
      assert.equal(answer.status, 200, JSON.stringify(answer.body))
      const { base, files } = answer.body as {
        base: { commit: string; name: string } | null
        files: Files
      }
      return { base, files }
    }
    assert.ok((await listedFeatures(call)).includes("git-branch-files"))
    await writeFile(join(repo, "old name.txt"), "1\n2\n3\n4\n5\n")
    await git("add", ".")
    await git("commit", "-qm", "Second")
    const base = (await git("rev-parse", "HEAD")).stdout.trim()

    await git("switch", "-qc", "topic")
    await git("mv", "old name.txt", "new name.txt")
    await writeFile(join(repo, "a.txt"), "two\nthree\n")
    await git("commit", "-qam", "Third")
    await writeFile(join(repo, "a.txt"), "two\nthree\nfour\n")
    await writeFile(join(repo, "ünique.txt"), "new\n")
    const topic = await read()
    assert.deepEqual(topic.base, { commit: base, name: "main" })
    assert.deepEqual(topic.files, [
      { status: "M", path: "a.txt", linesAdded: 2, linesDeleted: 0 },
      {
        status: "R",
        path: "new name.txt",
        previousPath: "old name.txt",
        linesAdded: 0,
        linesDeleted: 0,
      },
      { status: "??", path: "ünique.txt" },
    ])

    // The diff and both sides are against the base, not HEAD.
    const query = `${cwd}&base=${base}`
    const diff = await call(`/api/git-diff?${query}&path=a.txt`)
    assert.match(String(diff.body.patch), /\+three\n\+four/)
    const review = await call(`/api/git-review?${query}&path=a.txt`)
    assert.equal(review.body.oldContent, "two\n")
    assert.equal(review.body.newContent, "two\nthree\nfour\n")
    const created = await call(
      `/api/git-diff?${query}&path=${encodeURIComponent("ünique.txt")}`
    )
    assert.match(String(created.body.patch), /\+new/)
    assert.equal(
      (await call(`/api/git-diff?${cwd}&base=--output%3Dx&path=a.txt`)).status,
      400
    )

    // On the default branch: what the remote does not have.
    await git("stash", "-qu")
    await git("switch", "-q", "main")
    await git("update-ref", "refs/remotes/origin/main", "HEAD~1")
    const main = await read()
    assert.equal(main.base?.name, "origin/main")
    assert.deepEqual(
      main.files.map((file) => file.path),
      ["a.txt", "old name.txt"]
    )

    // No commit in common with a default branch.
    await git("switch", "-q", "--orphan", "alone")
    assert.deepEqual(await read(), { base: null, files: [] })
  })
})

void test("with the plugin off, only the git of Smith answers", async () => {
  await withServer(["git", "todo"], async (call, repo) => {
    const cwd = `cwd=${encodeURIComponent(repo)}`
    const listed = await listedFeatures(call)
    assert.ok(listed.includes("git-plugin"))
    for (const feature of [
      "git",
      "git-history",
      "git-mutations",
      "git-overview",
      "todo",
    ])
      assert.ok(!listed.includes(feature), feature)

    for (const { method, path } of gitPlugin.routes ?? []) {
      const answer =
        method === "GET"
          ? await call(`${path}?${cwd}`)
          : await call(path, { cwd: repo })
      assert.equal(answer.status, 404, path)
      assert.match(JSON.stringify(answer.body), /The Git plugin is off\./)
    }

    // The branch label, the branch picker of new agents, and worktrees.
    const status = await call(`/api/git-status?${cwd}`)
    assert.equal(status.status, 200)
    assert.match(JSON.stringify(status.body), /"main"/)
    const branches = await call(`/api/git-changes?${cwd}&gitScope=branches`)
    assert.equal(branches.status, 200)
    assert.match(JSON.stringify(branches.body), /"main"/)
    const checkout = await call("/api/git-checkout", {
      cwd: repo,
      branch: "next",
      create: true,
    })
    assert.equal(checkout.status, 200)
    const { stdout } = await run("git", ["branch", "--show-current"], {
      cwd: repo,
    })
    assert.equal(stdout.trim(), "next")
    // The change of the file is still there: nothing ran.
    assert.equal(await readFile(join(repo, "a.txt"), "utf8"), "two\n")
  })
})
