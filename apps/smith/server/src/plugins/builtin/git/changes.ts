/**
 * What the Changes and History tabs show: the changed files, the history
 * and its search, and the diffs.
 */
import { readFile } from "node:fs/promises"
import { join } from "node:path"

import {
  badRequest,
  branchChanges,
  branches,
  cachedGit,
  git,
  gitAllowFailure,
  insideWorkTree,
  NO_CHANGES,
  validateRelative,
  validateRevision,
} from "../../toolkit.ts"

const DEFAULT_COMMITS_LIMIT = 50
const MAX_COMMITS_LIMIT = 500

export async function changedFiles(cwd: string) {
  const output = await git(cwd, ["status", "--porcelain=v1", "-z"])
  const records = output.stdout.split("\0").filter(Boolean)
  const result: Array<{ status: string; path: string; previousPath?: string }> =
    []
  for (let index = 0; index < records.length; index += 1) {
    const record = records[index]!
    if (record.length < 3) continue
    const fileStatus = record.slice(0, 2)
    const path = record.slice(3)
    const renamed = fileStatus.includes("R") || fileStatus.includes("C")
    const previous = renamed ? records[index + 1] : undefined
    result.push({
      status: fileStatus,
      path,
      ...(previous ? { previousPath: previous } : {}),
    })
    if (renamed) index += 1
  }
  return result
}

/**
 * One history row: `<short>\t<full>␟<parents>␟<author>␟<relative date>␟<ISO
 * date>␟<subject>␟<<email>>` (␟ is U+001F). The email is the last field and
 * sits in angle brackets, so it is never empty. Older web clients read the
 * last field after the subject as a stats field that they do not show, so
 * their subject stays correct. New clients know the email by its brackets,
 * and read rows of older servers (no email) as before.
 */
const COMMIT_LOG_FORMAT =
  "--pretty=format:%h%x09%H%x1f%P%x1f%an%x1f%ar%x1f%aI%x1f%s%x1f<%ae>"

async function unpushedCommits(cwd: string) {
  return (await gitAllowFailure(cwd, ["rev-list", "@{upstream}..HEAD"])).stdout
    .split("\n")
    .filter(Boolean)
}

type CommitRef = { kind: "head" | "branch" | "remote" | "tag"; name: string }

/**
 * The branches and tags at the commits of these history rows, by full hash.
 * "head" is the current branch, or HEAD itself when it is on no branch.
 */
async function commitRefs(cwd: string, lines: Array<string>) {
  const shown = new Set(
    lines.map((line) => line.split("\t")[1]?.split("\x1f")[0] ?? "")
  )
  const refs: Record<string, Array<CommitRef>> = {}
  const add = (hash: string, ref: CommitRef) => {
    if (shown.has(hash)) (refs[hash] ??= []).push(ref)
  }
  const output = await gitAllowFailure(
    cwd,
    [
      "for-each-ref",
      // A tag with a message is an object of its own: `*objectname` is its
      // commit. `symref` is set for `origin/HEAD`, which only repeats a branch.
      "--format=%(HEAD)%09%(objectname)%09%(*objectname)%09%(symref)%09%(refname)",
      "refs/heads",
      "refs/remotes",
      "refs/tags",
    ],
    15_000
  )
  let onBranch = false
  for (const line of output.stdout.split("\n")) {
    const [current, object = "", tagged, symref, refname = ""] =
      line.split("\t")
    const [, group, name] =
      /^refs\/(heads|remotes|tags)\/(.+)$/.exec(refname) ?? []
    if (!name || symref) continue
    if (current === "*") {
      onBranch = true
      const list = shown.has(object) ? (refs[object] ??= []) : []
      list.unshift({ kind: "head", name })
      continue
    }
    add(tagged || object, {
      kind:
        group === "heads" ? "branch" : group === "remotes" ? "remote" : "tag",
      name,
    })
  }
  if (!onBranch) {
    const head = await gitAllowFailure(cwd, ["rev-parse", "HEAD"], 5000)
    const hash = head.stdout.trim()
    if (shown.has(hash))
      refs[hash] = [{ kind: "head", name: "HEAD" }, ...(refs[hash] ?? [])]
  }
  return refs
}

async function commits(cwd: string, limit: number) {
  const output = await gitAllowFailure(
    cwd,
    [
      "log",
      COMMIT_LOG_FORMAT,
      "--date-order",
      "-n",
      String(limit + 1),
      "--no-color",
      "HEAD",
    ],
    15_000
  )
  const lines = output.stdout.split("\n").filter(Boolean)
  const hasMore = lines.length > limit
  const shown = lines.slice(0, limit)
  return {
    commits: shown,
    hasMore,
    total: hasMore ? await commitCount(cwd) : lines.length,
    unpushed: await unpushedCommits(cwd),
    refs: await commitRefs(cwd, shown),
  }
}

/** The number of commits in the history of HEAD. Null when git fails. */
async function commitCount(cwd: string) {
  const output = await gitAllowFailure(
    cwd,
    ["rev-list", "--count", "HEAD"],
    15_000
  )
  const count = Number.parseInt(output.stdout.trim(), 10)
  return Number.isFinite(count) ? count : null
}

export const COMMIT_SEARCH_MODES = [
  "message",
  "code",
  "author",
  "file",
] as const
export type CommitSearchMode = (typeof COMMIT_SEARCH_MODES)[number]

export const MAX_COMMIT_SEARCH_LENGTH = 200

export function commitSearchMode(value: string | null | undefined) {
  const mode = value?.trim() || "message"
  if (!(COMMIT_SEARCH_MODES as ReadonlyArray<string>).includes(mode))
    throw badRequest(`invalid search mode: ${mode}`)
  return mode as CommitSearchMode
}

function commitSearchQuery(value: string | null | undefined) {
  const query = value?.trim() ?? ""
  if (!query) throw badRequest("search query is required")
  if (query.length > MAX_COMMIT_SEARCH_LENGTH)
    throw badRequest(
      `search query is longer than ${MAX_COMMIT_SEARCH_LENGTH} characters`
    )
  if (["\0", "\n", "\r"].some((character) => query.includes(character)))
    throw badRequest("search query must be one line")
  return query
}

/**
 * The arguments that limit `git log` to the commits that match. The query is
 * always one argument that starts with an option name (or follows `--`), so
 * text such as `--all` stays text. Message and author search are literal and
 * ignore case; code search (`-S`) is literal.
 */
function commitSearchArgs(mode: CommitSearchMode, query: string) {
  switch (mode) {
    case "message":
      return {
        options: ["--fixed-strings", "--regexp-ignore-case", `--grep=${query}`],
        paths: [],
      }
    case "author":
      return {
        options: [
          "--fixed-strings",
          "--regexp-ignore-case",
          `--author=${query}`,
        ],
        paths: [],
      }
    case "code":
      return { options: [`-S${query}`], paths: [] }
    case "file":
      return { options: ["--follow"], paths: [validateRelative(query)] }
  }
}

/**
 * The commits of HEAD that match a search, newest first, in the same row
 * format as the history (`changes`). `hasMore` tells whether a larger limit
 * gives more rows.
 */
export async function searchCommits(
  cwd: string,
  requestedMode: string | null | undefined,
  requestedQuery: string | null | undefined,
  requestedLimit: number | undefined
) {
  const mode = commitSearchMode(requestedMode)
  const query = commitSearchQuery(requestedQuery)
  const { options, paths } = commitSearchArgs(mode, query)
  const limit = Math.min(
    MAX_COMMITS_LIMIT,
    Math.max(1, requestedLimit ?? DEFAULT_COMMITS_LIMIT)
  )
  const empty = {
    mode,
    query,
    commits: null,
    commitsHasMore: false,
    commitsTotal: null as number | null,
    commitsLimit: 0,
    unpushedCommitHashes: null,
  }
  if (!(await insideWorkTree(cwd))) return empty
  return (
    (await cachedGit(`search:${cwd}:${mode}:${limit}:${query}`, async () => {
      const head = await gitAllowFailure(
        cwd,
        ["rev-parse", "--verify", "-q", "HEAD"],
        5000
      )
      if (!head.stdout.trim())
        return {
          ...empty,
          commits: [],
          commitsTotal: 0,
          commitsLimit: limit,
          unpushedCommitHashes: [],
        }
      // `--literal-pathspecs` keeps a file name such as `:(top)x` a name.
      const output = await git(
        cwd,
        [
          "--literal-pathspecs",
          "log",
          COMMIT_LOG_FORMAT,
          "--date-order",
          "-n",
          String(limit + 1),
          "--no-color",
          ...options,
          "HEAD",
          "--",
          ...paths,
        ],
        15_000
      )
      const lines = output.stdout.split("\n").filter(Boolean)
      const hasMore = lines.length > limit
      // All the matches, for the count. Only when the page does not have
      // them all.
      const total = hasMore
        ? await gitAllowFailure(
            cwd,
            [
              "--literal-pathspecs",
              "log",
              "--pretty=format:%h",
              ...options,
              "HEAD",
              "--",
              ...paths,
            ],
            15_000
          ).then((all) => {
            // A failed or cut-off count is less than this page: no count.
            const count = all.stdout.split("\n").filter(Boolean).length
            return count > limit ? count : null
          })
        : lines.length
      const shown = lines.slice(0, limit)
      return {
        mode,
        query,
        commits: shown,
        commitsHasMore: hasMore,
        commitsTotal: total,
        commitsLimit: limit,
        unpushedCommitHashes: await unpushedCommits(cwd),
        commitRefs: await commitRefs(cwd, shown),
      }
    })) ?? empty
  )
}

export async function changes(
  cwd: string,
  scope: string,
  commitsLimit: number | undefined
) {
  if (scope === "branches") return branchChanges(cwd)
  if (!(await insideWorkTree(cwd))) return NO_CHANGES
  const limit = Math.min(
    MAX_COMMITS_LIMIT,
    Math.max(1, commitsLimit ?? DEFAULT_COMMITS_LIMIT)
  )
  return (
    (await cachedGit(`changes:${cwd}:${scope}:${limit}`, async () => {
      const wantFiles = scope === "all" || scope === "files"
      const wantBranches = scope === "all"
      const wantCommits = scope === "all" || scope === "commits"
      const files = wantFiles ? await changedFiles(cwd) : []
      const branchLists = wantBranches
        ? await branches(cwd)
        : { localBranches: [], remoteBranches: [] }
      const history = wantCommits
        ? await commits(cwd, limit)
        : { commits: [], hasMore: false, total: null, unpushed: [], refs: {} }
      return {
        files,
        localBranches: branchLists.localBranches,
        remoteBranches: branchLists.remoteBranches,
        commits: history.commits,
        commitsHasMore: history.hasMore,
        commitsTotal: history.total,
        commitsLimit: wantCommits ? limit : 0,
        unpushedCommitHashes: history.unpushed,
        commitRefs: history.refs,
      }
    })) ?? NO_CHANGES
  )
}

/** The base of the current branch: where it left the default branch. */
type BranchBase = {
  /** The commit that the branch is compared with. */
  commit: string
  /** The name to show, for example "main". */
  name: string
}

async function firstLine(cwd: string, args: string[]) {
  return (await gitAllowFailure(cwd, args, 5000)).stdout.trim()
}

/**
 * The default branch of the repository, also when HEAD is on it: then the
 * base is the remote branch, so what is not pushed shows. Without a remote,
 * the local `main` or `master`.
 */
async function branchBase(cwd: string): Promise<BranchBase | null> {
  const remoteHead = await firstLine(cwd, [
    "symbolic-ref",
    "--short",
    "-q",
    "refs/remotes/origin/HEAD",
  ])
  const candidates = [
    ...(remoteHead ? [`refs/remotes/${remoteHead}`] : []),
    "refs/remotes/origin/main",
    "refs/remotes/origin/master",
    "refs/heads/main",
    "refs/heads/master",
  ]
  const current = await firstLine(cwd, [
    "symbolic-ref",
    "--short",
    "-q",
    "HEAD",
  ])
  for (const ref of candidates) {
    // Empty when the ref does not exist, or has no commit in common.
    const commit = await firstLine(cwd, ["merge-base", ref, "HEAD"])
    if (!commit) continue
    const short = ref.replace(/^refs\/(remotes|heads)\//, "")
    const local = short.replace(/^origin\//, "")
    return { commit, name: local === current ? short : local }
  }
  return null
}

/** `M\0path\0` or `R100\0old\0new\0`, from `--name-status -z`. */
function parseNameStatusRecords(output: string) {
  const fields = output.split("\0")
  const files: Array<{ status: string; path: string; previousPath?: string }> =
    []
  for (let index = 0; index + 1 < fields.length; index += 2) {
    const status = fields[index]!.slice(0, 1)
    if (status === "R" || status === "C") {
      files.push({
        status,
        path: fields[index + 2] ?? "",
        previousPath: fields[index + 1]!,
      })
      index += 1
    } else files.push({ status, path: fields[index + 1]! })
  }
  return files.filter((file) => file.status && file.path)
}

/**
 * All that the branch changes, also what is not committed: the work tree
 * against the commit where the branch left its base. `base` is null when the
 * repository has no such commit; `files` is null without a repository.
 */
export async function branchFiles(cwd: string) {
  if (!(await insideWorkTree(cwd))) return { base: null, files: null }
  return (
    (await cachedGit(`branch-files:${cwd}`, async () => {
      const base = await branchBase(cwd)
      if (!base) return { base, files: [] }
      const args = ["diff", "--no-ext-diff", "-M", "-z"]
      const [nameStatus, numstat, uncommitted] = await Promise.all([
        git(cwd, [...args, "--name-status", base.commit, "--"], 15_000),
        gitAllowFailure(cwd, [...args, "--numstat", base.commit, "--"], 15_000),
        changedFiles(cwd),
      ])
      const counts = parseNumstat(numstat.stdout)
      const files = parseNameStatusRecords(nameStatus.stdout).map((file) => ({
        ...file,
        ...counts.get(file.path),
      }))
      // `git diff` does not know new files that git does not track.
      const known = new Set(files.map((file) => file.path))
      for (const { status, path } of uncommitted)
        if (status === "??" && !known.has(path)) files.push({ status, path })
      return {
        base,
        files: files.sort((left, right) =>
          left.path < right.path ? -1 : left.path > right.path ? 1 : 0
        ),
      }
    })) ?? { base: null, files: null }
  )
}

/** The diff of a new file that git does not track. */
async function untrackedDiff(cwd: string, relative: string) {
  const fileStatus = await gitAllowFailure(
    cwd,
    ["status", "--porcelain=v1", "--", relative],
    5000
  )
  if (!fileStatus.stdout.startsWith("??")) return ""
  const output = await gitAllowFailure(cwd, [
    "diff",
    "--no-index",
    "--no-ext-diff",
    "--",
    "/dev/null",
    relative,
  ])
  return output.stdout
}

/** The diff of a file: what is not committed, or all since `base`. */
export async function fileDiff(
  cwd: string,
  path: string,
  base?: string,
  previousPath?: string
) {
  const relative = validateRelative(path)
  if (base) {
    validateRevision(base)
    const paths = previousPath
      ? [validateRelative(previousPath), relative]
      : [relative]
    const since = await git(
      cwd,
      ["diff", "--no-ext-diff", "-M", base, "--", ...paths],
      15_000
    )
    return since.stdout || untrackedDiff(cwd, relative)
  }
  let output = await git(cwd, ["diff", "--no-ext-diff", "--", relative])
  if (!output.stdout)
    output = await git(cwd, [
      "diff",
      "--cached",
      "--no-ext-diff",
      "--",
      relative,
    ])
  return output.stdout || untrackedDiff(cwd, relative)
}

/** Both sides of a file: the work tree, and HEAD or `base`. */
export async function fileReview(
  cwd: string,
  path: string,
  previousPath: string | undefined,
  base = "HEAD"
) {
  validateRevision(base)
  const relative = validateRelative(path)
  const previous = previousPath ? validateRelative(previousPath) : undefined
  const old = await gitAllowFailure(cwd, [
    "show",
    `${base}:${previous ?? relative}`,
  ])
  let newContent = ""
  let binary = old.stdout.includes("\0")
  try {
    const bytes = await readFile(join(cwd, relative))
    if (bytes.includes(0)) binary = true
    else if (bytes.length <= 4 * 1024 * 1024)
      newContent = bytes.toString("utf8")
  } catch {
    // Deleted or unreadable: the new side is empty.
  }
  // Binary content does not give a line diff, and it can hang the renderer.
  return {
    path: relative,
    previousPath: previous,
    oldContent: binary ? "" : old.stdout,
    newContent: binary ? "" : newContent,
    binary,
  }
}

function parseNameStatus(output: string) {
  return output
    .split("\n")
    .map((line) => line.split("\t"))
    .filter((fields) => fields.length >= 2)
    .map((fields) => {
      const renamed = /^[RC]/.test(fields[0]!) && fields.length >= 3
      return {
        status: fields[0]!,
        path: renamed ? fields[2]! : fields[1]!,
        ...(renamed ? { previousPath: fields[1]! } : {}),
      }
    })
}

// `git diff-tree --numstat -z` gives `added\tdeleted\tpath\0`, or for a
// rename `added\tdeleted\t\0old\0new\0`. A binary file gives `-` for both.
function parseNumstat(output: string) {
  const counts = new Map<string, { linesAdded: number; linesDeleted: number }>()
  const records = output.split("\0")
  for (let index = 0; index < records.length; index += 1) {
    const fields = records[index]!.split("\t")
    if (fields.length < 3) continue
    let path = fields[2]!
    if (!path) {
      path = records[index + 2] ?? ""
      index += 2
    }
    const linesAdded = Number.parseInt(fields[0]!, 10)
    const linesDeleted = Number.parseInt(fields[1]!, 10)
    if (!path || Number.isNaN(linesAdded) || Number.isNaN(linesDeleted))
      continue
    counts.set(path, { linesAdded, linesDeleted })
  }
  return counts
}

export async function commitFiles(cwd: string, commit: string) {
  validateRevision(commit)
  // A merge commit shows its changes against the first parent, as on GitHub.
  // Without this, diff-tree prints nothing for a merge.
  const args = [
    "diff-tree",
    "--no-commit-id",
    "-r",
    "-M",
    "--root",
    "--diff-merges=first-parent",
  ]
  const [nameStatus, numstat] = await Promise.all([
    git(cwd, [...args, "--name-status", commit]),
    gitAllowFailure(cwd, [...args, "--numstat", "-z", commit]),
  ])
  const counts = parseNumstat(numstat.stdout)
  return parseNameStatus(nameStatus.stdout).map((file) => ({
    ...file,
    ...counts.get(file.path),
  }))
}

/** The full message of a commit: the subject and the body. */
export async function commitMessage(cwd: string, commit: string) {
  validateRevision(commit)
  const output = await git(
    cwd,
    ["show", "-s", "--no-show-signature", "--format=%B", commit, "--"],
    5000
  )
  return output.stdout.trim()
}

export async function commitDiff(
  cwd: string,
  commit: string,
  mode: string,
  path?: string,
  previousPath?: string
) {
  validateRevision(commit)
  const relative = path ? validateRelative(path) : undefined
  const previous = previousPath ? validateRelative(previousPath) : undefined
  const title =
    mode === "head"
      ? `Changes since ${commit}`
      : mode === "previous"
        ? `Changes in ${commit}`
        : (
            await gitAllowFailure(
              cwd,
              ["show", "-s", "--format=%h %s", commit],
              5000
            )
          ).stdout.trim() || commit
  const args =
    mode === "head"
      ? ["diff", `${commit}..HEAD`, "--no-ext-diff"]
      : mode === "previous"
        ? ["diff", `${commit}^`, commit, "--no-ext-diff"]
        : [
            "show",
            "--format=fuller",
            "--stat",
            "--patch",
            "--no-ext-diff",
            "--diff-merges=first-parent",
            commit,
          ]
  if (relative || previous) {
    args.push("--")
    if (previous) args.push(previous)
    if (relative && relative !== previous) args.push(relative)
  }
  const output = await git(cwd, args, 15_000)
  return { title, patch: output.stdout, path: relative, previousPath: previous }
}

function remoteCommitUrl(remote: string, hash: string) {
  let base: string | undefined
  if (remote.startsWith("git@")) {
    const [host, path] = remote.slice(4).split(/:(.*)/s)
    if (host && path) base = `https://${host}/${path}`
  } else if (remote.startsWith("http://") || remote.startsWith("https://")) {
    base = remote
  } else if (remote.startsWith("ssh://git@")) {
    const rest = remote.slice("ssh://git@".length)
    const slash = rest.indexOf("/")
    if (slash > 0)
      base = `https://${rest.slice(0, slash)}/${rest.slice(slash + 1)}`
  }
  if (!base) return undefined
  return `${base.replace(/\/+$/, "").replace(/\.git$/, "")}/commit/${hash}`
}

export async function commitRemoteUrl(cwd: string, commit: string) {
  validateRevision(commit)
  const hash = (await git(cwd, ["rev-parse", commit], 5000)).stdout.trim()
  const remote = (
    await git(cwd, ["remote", "get-url", "origin"], 5000)
  ).stdout.trim()
  const url = remoteCommitUrl(remote, hash)
  if (!url) throw badRequest("No remote URL found")
  return url
}
