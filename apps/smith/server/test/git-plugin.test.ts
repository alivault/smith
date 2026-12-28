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

    // The Projects page: this server, and its Git plugin.
    assert.ok(listed.includes("projects-overview"))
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
    const projects = await call(
      `/api/projects/overview?project=${encodeURIComponent(repo)}`
    )
    assert.deepEqual(projects.body.projects, {
      [repo]: {
        folder: "ok",
        agentCount: 0,
        jobs: [],
        worktrees: 0,
        servers: [],
      },
    })
    assert.deepEqual((await call("/api/projects/overview")).body.projects, {})

    const discarded = await call("/api/git-discard", {
      cwd: repo,
      paths: ["a.txt"],
      path: "a.txt",
    })
    assert.equal(discarded.status, 200, JSON.stringify(discarded.body))
    assert.equal(await readFile(join(repo, "a.txt"), "utf8"), "one\n")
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
