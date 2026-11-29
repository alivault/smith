#!/usr/bin/env node
/**
 * A fake `gh` for the fake Smith (`fake-smith.mjs` puts it first on PATH).
 *
 * For a repository whose `origin` is a bare repository under
 * `$FAKE_GH_REMOTES`, it plays GitHub: the repository, pull requests with
 * review threads, create, comment, review, reply to and resolve a thread,
 * and `pr checkout`. The pull requests live in `$FAKE_GH_STATE` (JSON). For
 * any other folder it runs the real gh (`$REAL_GH`), so other projects work
 * as before.
 *
 * It answers only the calls that Smith's server makes (see
 * `apps/smith/server/src/services/github*.ts`); the GraphQL queries are told
 * apart by their fields. Nothing goes to GitHub.
 */
import { execFileSync, spawnSync } from "node:child_process"
import { existsSync, readFileSync, writeFileSync } from "node:fs"

const args = process.argv.slice(2)
const cwd = process.cwd()
const remotes = process.env.FAKE_GH_REMOTES ?? ""
const statePath = process.env.FAKE_GH_STATE ?? ""

function git(dir, gitArgs, options = {}) {
  return execFileSync("git", gitArgs, {
    cwd: dir,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    ...options,
  }).trim()
}

function originOf(dir) {
  try {
    return git(dir, ["remote", "get-url", "origin"])
  } catch {
    return ""
  }
}

const origin = originOf(cwd)
if (!remotes || !origin.startsWith(remotes)) {
  // Not a fake repository: the real gh.
  const real = process.env.REAL_GH
  if (!real) {
    console.error("gh: not found")
    process.exit(127)
  }
  const result = spawnSync(real, args, { stdio: "inherit" })
  process.exit(result.status ?? 1)
}

const bare = origin
const repoName = bare
  .split("/")
  .pop()
  .replace(/\.git$/, "")
const owner = "fake"
const nameWithOwner = `${owner}/${repoName}`
const repoUrl = `https://github.com/${nameWithOwner}`
const viewer = "ios-tester"

/** @type {{ prs: any[] }} */
const state = existsSync(statePath)
  ? JSON.parse(readFileSync(statePath, "utf8"))
  : { prs: [] }
const save = () => writeFileSync(statePath, JSON.stringify(state, null, 2))
const out = (value) => process.stdout.write(`${JSON.stringify(value)}\n`)
const fail = (message, code = 1) => {
  process.stderr.write(`${message}\n`)
  process.exit(code)
}
const readStdin = () => {
  try {
    return readFileSync(0, "utf8")
  } catch {
    return ""
  }
}
const now = () => new Date().toISOString()
const id = (prefix) => `${prefix}_${Math.random().toString(36).slice(2, 10)}`

function prOf(number) {
  const pr = state.prs.find((entry) => entry.number === Number(number))
  if (!pr) fail(`no pull requests found for ${number}`)
  return pr
}

function headOid(pr) {
  try {
    return git(bare, ["rev-parse", `refs/heads/${pr.headRefName}`])
  } catch {
    return ""
  }
}

function numstat(pr) {
  try {
    return git(bare, [
      "diff",
      "--numstat",
      `${pr.baseRefName}...${pr.headRefName}`,
    ])
      .split("\n")
      .filter(Boolean)
      .map((line) => {
        const [added, removed, path] = line.split("\t")
        return {
          path,
          additions: Number(added) || 0,
          deletions: Number(removed) || 0,
          changeType: "MODIFIED",
        }
      })
  } catch {
    return []
  }
}

const rollup = { nodes: [{ commit: { statusCheckRollup: null } }] }

function listNode(pr) {
  return {
    number: pr.number,
    title: pr.title,
    state: pr.state,
    isDraft: pr.isDraft,
    url: `${repoUrl}/pull/${pr.number}`,
    headRefName: pr.headRefName,
    headRefOid: headOid(pr),
    baseRefName: pr.baseRefName,
    updatedAt: pr.updatedAt,
    reviewDecision: "",
    mergeable: "MERGEABLE",
    isCrossRepository: false,
    headRepositoryOwner: { login: owner },
    author: { login: pr.author },
    labels: { nodes: [] },
    comments: { totalCount: pr.comments.length },
    reviewThreads: {
      nodes: pr.threads.map((thread) => ({ isResolved: thread.isResolved })),
    },
    commits: rollup,
  }
}

function viewPr(pr) {
  const files = numstat(pr)
  return {
    number: pr.number,
    title: pr.title,
    state: pr.state,
    isDraft: pr.isDraft,
    author: { login: pr.author },
    headRefName: pr.headRefName,
    baseRefName: pr.baseRefName,
    updatedAt: pr.updatedAt,
    createdAt: pr.createdAt,
    url: `${repoUrl}/pull/${pr.number}`,
    reviewDecision: "",
    mergeable: "MERGEABLE",
    statusCheckRollup: [],
    comments: pr.comments,
    labels: [],
    body: pr.body,
    reviews: pr.reviews,
    files,
    mergeStateStatus: "CLEAN",
    headRepositoryOwner: { login: owner },
    headRepository: { name: repoName },
    isCrossRepository: false,
    additions: files.reduce((sum, file) => sum + file.additions, 0),
    deletions: files.reduce((sum, file) => sum + file.deletions, 0),
    changedFiles: files.length,
    assignees: [],
    reviewRequests: [],
  }
}

function threadNode(thread) {
  return {
    id: thread.id,
    isResolved: thread.isResolved,
    isOutdated: false,
    path: thread.path,
    line: thread.line,
    startLine: null,
    originalLine: thread.line,
    comments: {
      nodes: thread.comments.map((comment) => ({
        id: comment.id,
        author: { login: comment.author },
        body: comment.body,
        createdAt: comment.createdAt,
        url: `${repoUrl}/pull/${thread.number}#discussion_${comment.id}`,
        diffHunk: thread.diffHunk ?? "",
      })),
    },
  }
}

function field(name) {
  for (let index = 0; index < args.length - 1; index += 1) {
    if (args[index] !== "-f" && args[index] !== "-F") continue
    const value = args[index + 1]
    if (value.startsWith(`${name}=`)) return value.slice(name.length + 1)
  }
  return undefined
}

function graphql() {
  const query = field("query") ?? ""
  const number = Number(field("number"))
  if (/\bunresolveReviewThread\b|\bresolveReviewThread\b/.test(query)) {
    const name = query.includes("unresolveReviewThread")
      ? "unresolveReviewThread"
      : "resolveReviewThread"
    const thread = state.prs
      .flatMap((pr) => pr.threads)
      .find((entry) => entry.id === field("thread"))
    if (!thread) fail("Could not resolve to a node")
    thread.isResolved = name === "resolveReviewThread"
    save()
    return out({
      data: { [name]: { thread: { isResolved: thread.isResolved } } },
    })
  }
  if (query.includes("addPullRequestReviewThreadReply")) {
    const thread = state.prs
      .flatMap((pr) => pr.threads)
      .find((entry) => entry.id === field("thread"))
    if (!thread) fail("Could not resolve to a node")
    const comment = {
      id: id("C"),
      author: viewer,
      body: field("body") ?? "",
      createdAt: now(),
    }
    thread.comments.push(comment)
    save()
    return out({
      data: {
        addPullRequestReviewThreadReply: {
          comment: { id: comment.id, url: "" },
        },
      },
    })
  }
  if (
    query.includes("reviewThreads(first: 100)") &&
    query.includes("isOutdated")
  ) {
    const pr = prOf(number)
    return out({
      data: {
        repository: {
          pullRequest: {
            reviewThreads: {
              nodes: pr.threads.map((thread) =>
                threadNode({ ...thread, number: pr.number })
              ),
            },
          },
        },
      },
    })
  }
  if (query.includes("viewerMergeHeadlineText")) {
    const pr = prOf(number)
    return out({
      data: {
        repository: {
          mergeCommitAllowed: true,
          squashMergeAllowed: true,
          rebaseMergeAllowed: true,
          viewerDefaultMergeMethod: "SQUASH",
          defaultBranchRef: { name: "main" },
          pullRequest: {
            state: pr.state,
            isDraft: pr.isDraft,
            mergeable: "MERGEABLE",
            mergeStateStatus: "CLEAN",
            viewerCanMergeAsAdmin: true,
            title: pr.title,
            headRefName: pr.headRefName,
            headRefOid: headOid(pr),
            isCrossRepository: false,
            viewerMergeHeadlineText: `${pr.title} (#${pr.number})`,
            viewerMergeBodyText: "",
          },
        },
      },
    })
  }
  if (query.includes("pullRequests(headRefName:")) {
    const repository = {}
    for (let index = 0; ; index += 1) {
      const branch = field(`b${index}`)
      if (branch === undefined) break
      repository[`b${index}`] = {
        nodes: state.prs
          .filter((pr) => pr.headRefName === branch)
          .map(listNode),
      }
    }
    return out({ data: { viewer: { login: viewer }, repository } })
  }
  if (query.includes("pullRequests(states: OPEN")) {
    return out({
      data: {
        repository: {
          pullRequests: {
            nodes: state.prs.filter((pr) => pr.state === "OPEN").map(listNode),
          },
        },
      },
    })
  }
  if (query.includes("search(")) {
    const q = field("q") ?? ""
    const prs = state.prs.filter(
      (pr) =>
        pr.state === "OPEN" &&
        (!q.includes("author:@me") || pr.author === viewer) &&
        !q.includes("review-requested:@me")
    )
    return out({ data: { search: { nodes: prs.map(listNode) } } })
  }
  if (query.includes("suggestedReviewers")) {
    return out({
      data: {
        viewer: { login: viewer },
        repository: {
          assignableUsers: { nodes: [{ login: viewer, name: "iOS Tester" }] },
          pullRequest: { suggestedReviewers: [] },
        },
      },
    })
  }
  if (query.includes("nameWithOwner")) {
    return out({ data: { repository: { nameWithOwner } } })
  }
  if (query.includes("defaultBranchRef")) {
    return out({ data: { repository: { defaultBranchRef: { name: "main" } } } })
  }
  fail(`fake gh: unknown query: ${query.slice(0, 120)}`)
}

function prCommand(command, rest) {
  const number = rest[0]
  switch (command) {
    case "view":
      return out(viewPr(prOf(number)))
    case "checks":
      return fail("no checks reported on the 'x' branch", 1)
    case "diff": {
      const pr = prOf(number)
      process.stdout.write(
        `${git(bare, ["diff", `${pr.baseRefName}...${pr.headRefName}`])}\n`
      )
      return
    }
    case "create": {
      const base = rest[rest.indexOf("--base") + 1]
      const head = rest[rest.indexOf("--head") + 1]
      const title = rest[rest.indexOf("--title") + 1]
      const body = readStdin()
      if (
        state.prs.some((pr) => pr.headRefName === head && pr.state === "OPEN")
      )
        fail(`a pull request for branch "${head}" already exists`)
      const created = {
        number: Math.max(0, ...state.prs.map((pr) => pr.number)) + 1,
        title,
        body,
        state: "OPEN",
        isDraft: rest.includes("--draft"),
        author: viewer,
        headRefName: head,
        baseRefName: base,
        createdAt: now(),
        updatedAt: now(),
        comments: [],
        reviews: [],
        threads: [],
      }
      state.prs.push(created)
      git(bare, [
        "update-ref",
        `refs/pull/${created.number}/head`,
        `refs/heads/${head}`,
      ])
      save()
      process.stdout.write(`${repoUrl}/pull/${created.number}\n`)
      return
    }
    case "checkout": {
      const pr = prOf(number)
      const local = rest.includes("--branch")
        ? rest[rest.indexOf("--branch") + 1]
        : pr.headRefName
      git(cwd, [
        "fetch",
        "--quiet",
        "origin",
        `+refs/heads/${pr.headRefName}:refs/remotes/origin/${pr.headRefName}`,
      ])
      git(cwd, ["checkout", "-B", local, `origin/${pr.headRefName}`])
      git(cwd, ["branch", "--set-upstream-to", `origin/${pr.headRefName}`])
      process.stdout.write(`Switched to branch '${local}'\n`)
      return
    }
    case "comment": {
      const pr = prOf(number)
      const body = rest.includes("--body")
        ? rest[rest.indexOf("--body") + 1]
        : readStdin()
      pr.comments.push({
        id: id("IC"),
        author: { login: viewer },
        body,
        createdAt: now(),
        url: "",
      })
      save()
      process.stdout.write(`${repoUrl}/pull/${pr.number}#issuecomment\n`)
      return
    }
    case "ready": {
      const pr = prOf(number)
      pr.isDraft = rest.includes("--undo")
      save()
      return
    }
    case "close":
    case "reopen": {
      const pr = prOf(number)
      pr.state = command === "close" ? "CLOSED" : "OPEN"
      save()
      return
    }
    default:
      fail(`fake gh: pr ${command} is not supported`)
  }
}

const [group, command, ...rest] = args
if (group === "api" && command === "user") {
  process.stdout.write(`${viewer}\n`)
} else if (group === "api" && command === "graphql") {
  graphql()
} else if (group === "api" && args.includes("POST")) {
  // A review: repos/{owner}/{repo}/pulls/N/reviews with --input -.
  const number = /pulls\/(\d+)\/reviews/.exec(args.join(" "))?.[1]
  if (!number) fail(`fake gh: api ${args.join(" ")} is not supported`)
  const pr = prOf(number)
  const input = JSON.parse(readStdin() || "{}")
  const states = {
    APPROVE: "APPROVED",
    REQUEST_CHANGES: "CHANGES_REQUESTED",
    COMMENT: "COMMENTED",
  }
  const review = {
    id: id("R"),
    author: { login: viewer },
    state: states[input.event] ?? "COMMENTED",
    body: input.body ?? "",
    submittedAt: now(),
  }
  pr.reviews.push(review)
  save()
  out({ id: 1, state: review.state, html_url: `${repoUrl}/pull/${number}` })
} else if (group === "repo" && command === "view") {
  out({
    nameWithOwner,
    url: repoUrl,
    hasIssuesEnabled: false,
    viewerPermission: "ADMIN",
    defaultBranchRef: { name: "main" },
  })
} else if (group === "pr") {
  prCommand(command, rest)
} else {
  fail(`fake gh: ${args.join(" ")} is not supported`)
}
