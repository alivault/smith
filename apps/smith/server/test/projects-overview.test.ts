/**
 * The data of the Projects page: the overview of the projects of a machine,
 * and the state of their repositories from the Git plugin.
 */
import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import { chmod, mkdir, rename, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { test } from "node:test"
import { promisify } from "node:util"

import {
  GitOverviews,
  parseStatus,
  type GitOverviewAnswer,
} from "../src/plugins/builtin/git/overview.ts"
import {
  projectsOverview,
  type ProjectAgentFacts,
} from "../src/services/project-overview.ts"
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

test("git overview: clean, changed, upstream, detached, and no repository", async () => {
  const root = await tempDir("smith-git-overview-")
  const clean = await repository(root, "clean")
  const changed = await repository(root, "changed")
  await writeFile(join(changed, "a.txt"), "two\n")
  await writeFile(join(changed, "new file.txt"), "new\n")

  // One commit ahead and two behind.
  const origin = await repository(root, "origin")
  const clone = join(root, "clone")
  await git(root, "clone", "-q", origin, clone)
  await commit(origin, "b.txt", "Second")
  await commit(origin, "c.txt", "Third")
  await commit(clone, "d.txt", "Fix: “quotes” | and tabs\tstay")
  await git(clone, "fetch", "-q")

  const detached = await repository(root, "detached")
  await git(detached, "checkout", "-q", "--detach")
  const gone = join(root, "gone-upstream")
  await git(root, "clone", "-q", origin, gone)
  await git(gone, "update-ref", "-d", "refs/remotes/origin/main")
  const empty = join(root, "empty")
  await mkdir(empty)
  await git(empty, "init", "-q", "-b", "main")
  const plain = join(root, "plain")
  await mkdir(plain)
  const missing = join(root, "missing")

  const folders = [clean, changed, clone, detached, gone, empty, plain, missing]
  const answers = await new GitOverviews({ waitMs: 20_000 }).read(folders)
  assert.deepEqual(Object.keys(answers).sort(), [...folders].sort())

  const first = repositoryOf(answers[clean])
  assert.equal(first.branch, "main")
  assert.equal(first.changedFiles, 0)
  assert.equal(first.upstream, undefined)
  assert.equal(first.lastCommit?.subject, "First of clean")
  assert.ok(Date.parse(first.lastCommit.time) > Date.now() - 3_600_000)

  assert.equal(repositoryOf(answers[changed]).changedFiles, 2)

  const behind = repositoryOf(answers[clone])
  assert.deepEqual(behind.upstream, {
    name: "origin/main",
    ahead: 1,
    behind: 2,
  })
  assert.equal(behind.lastCommit?.subject, "Fix: “quotes” | and tabs\tstay")

  const loose = repositoryOf(answers[detached])
  assert.equal(loose.branch, undefined)
  assert.match(loose.revision ?? "", /^[0-9a-f]{7}$/)

  assert.equal(repositoryOf(answers[gone]).upstream, undefined)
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
      upstream: { name: "origin/feature/one", ahead: 3, behind: 0 },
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

test("projects overview: folders, agents, jobs, worktrees, and servers", async () => {
  const root = await tempDir("smith-projects-overview-")
  const one = join(root, "one")
  const inner = join(one, "inner")
  const worktree = join(root, "worktree")
  await mkdir(inner, { recursive: true })
  await mkdir(worktree)
  const moved = join(root, "moved")
  await mkdir(moved)
  await rename(moved, join(root, "elsewhere"))

  const empty = (): ProjectAgentFacts => ({
    agentCount: 0,
    jobs: [],
    worktreePaths: [],
  })
  const facts = new Map([
    [
      one,
      {
        agentCount: 3,
        latest: { id: "a", title: "Agent", time: 5 },
        jobs: [
          {
            id: "j1",
            name: "dev",
            state: "running" as const,
            agentId: "a",
            agentTitle: "Agent",
          },
        ],
        worktreePaths: [worktree, join(root, "removed-worktree")],
      },
    ],
    [inner, empty()],
    [moved, empty()],
  ])
  const server = (
    port: number,
    cwd: string,
    agentId: string,
    label?: string
  ) => ({
    port,
    cwd,
    agentId,
    ...(label ? { label } : {}),
    listening: port !== 5003,
  })
  const answer = await projectsOverview([one, inner, moved], {
    agents: {
      projectFacts: () => facts,
      has: (id) => id === "a",
      projectOf: () => one,
    },
    servers: {
      list: async () => [
        server(5001, worktree, "a", "dev"),
        server(5002, join(inner, "web"), "deleted"),
        server(5003, one, "a"),
      ],
    },
  })
  assert.deepEqual(answer[one], {
    folder: "ok",
    agentCount: 3,
    latest: { id: "a", title: "Agent", time: 5 },
    jobs: facts.get(one)!.jobs,
    worktrees: 1,
    servers: [{ port: 5001, label: "dev", agentId: "a" }],
  })
  assert.equal(answer[inner]?.folder, "ok")
  assert.deepEqual(answer[inner].servers, [{ port: 5002 }])
  assert.equal(answer[moved]?.folder, "missing")
})
