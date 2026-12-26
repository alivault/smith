import {
  checkValue,
  type Context,
  type EpochMs,
  type FolderPath,
  invalid,
  withCancel,
} from "@earendil-works/pi-roam/v1"
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/server"
import {
  type Commit,
  type CommitFile,
  type Detail,
  messages,
  objectId,
} from "./contract.ts"

// Read committed objects only. Never invoke a pager, signature verifier, external
// diff driver or textconv from repository configuration. Do not follow submodules.
export type Find = { count: number; by?: string[]; paths?: string[] }
export type Ask = { id: string; paths?: string[] } | Find | "local" | "remote"
export function historyCommand(ask: Ask) {
  const git = [
    "git",
    "--no-pager",
    "--no-optional-locks",
    "--no-replace-objects",
    "-c",
    "core.fsmonitor=false",
    "-c",
    "core.hooksPath=/dev/null",
  ]
  const flags = [
    "--no-show-signature",
    "--no-notes",
    "--no-decorate",
    "--no-color",
    "--no-ext-diff",
    "--no-textconv",
  ]
  if (ask === "remote") return [...git, "remote", "-v"]
  if (ask === "local")
    return [
      ...git,
      "rev-list",
      "--max-count=5000",
      "HEAD",
      "--not",
      "--remotes",
    ]
  if ("count" in ask)
    return [
      ...git,
      "log",
      ...flags.filter((flag) => flag !== "--no-decorate"),
      "--decorate=full",
      "--no-patch",
      "--date-order",
      "-z",
      `-${ask.count}`,
      "--format=%H%x00%P%x00%an%x00%at%x00%D%x00%s",
      ...(ask.by ?? []),
      "HEAD",
      "--",
      ...(ask.paths ?? []),
    ]
  const { id, paths } = ask
  if (checkValue(objectId, id) !== undefined)
    throw invalid("args", "history: expected a full commit ID")
  return [
    ...git,
    "show",
    ...flags,
    "--submodule=short",
    "--find-renames",
    "--root",
    "--diff-merges=first-parent",
    ...(paths
      ? ["--patch", "--src-prefix=a/", "--dst-prefix=b/", "--format="]
      : ["--raw", "--numstat", "-z", `--format=${head}`]),
    `${id}^{commit}`,
    "--",
    // From the top of the repository, and never a pattern.
    ...(paths ?? []).map((path) => `:(top,literal)${path}`),
  ]
}

const head = "%s%x00%an%x00%at%x00%P%x00%b%x00"
const maxChars = 256 * 1024
const maxLog = 4 * 1024 * 1024
export async function readGit(
  env: ExecutionEnv,
  cwd: FolderPath,
  ctx: Context,
  ask: Ask
) {
  const most = typeof ask === "object" && "id" in ask ? maxChars : maxLog
  let text = ""
  let cut = false
  const run = withCancel(ctx)
  const result = await env.exec(
    historyCommand(ask),
    {
      cwd,
      timeout: 15000,
      env: {
        GIT_NO_LAZY_FETCH: "1",
        GIT_ALLOW_PROTOCOL: "",
        GIT_TERMINAL_PROMPT: "0",
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_PAGER: "cat",
        LC_ALL: "C",
      },
      onOutput(chunk, _ctx, info) {
        if (cut || info.stream !== "stdout") return
        text += chunk
        if (text.length > most) {
          cut = true
          text = text.slice(0, most)
          run.cancel(new Error("history: output bound reached"))
        }
      },
    },
    run.context
  )
  ctx.abortSignal?.throwIfAborted()
  if (!cut && (!result.ok || result.value.exitCode !== 0)) {
    // Never forward command diagnostics (which may include local paths or credentials).
    throw invalid("args", "history: git failed", {
      message: messages.message(
        typeof ask === "object" && "id" in ask ? "failed" : "unavailable"
      ),
    })
  }
  return { text, cut }
}

type Logged = Omit<Commit, "local">
export function parseLog(text: string): Logged[] {
  const fields = text.split("\0")
  const commits: Logged[] = []
  // Include complete records only, even if the last subject hit the output bound.
  for (let i = 0; i + 6 < fields.length + 1; i += 6) {
    const [id = "", parents = "", author = "", time, refs = "", subject] =
      fields.slice(i, i + 6)
    const at = Number(time) * 1000
    if (
      subject === undefined ||
      checkValue(objectId, id) !== undefined ||
      !Number.isSafeInteger(at) ||
      Math.abs(at) > 8.64e15
    )
      continue
    commits.push({
      id,
      parents: parents.split(" ").filter(Boolean),
      author,
      at: at as EpochMs,
      refs: parseRefs(refs),
      subject,
    })
  }
  return commits
}

/** `HEAD -> refs/heads/main, tag: refs/tags/v1, refs/remotes/origin/main` */
export function parseRefs(text: string): Commit["refs"] {
  const refs: Commit["refs"] = []
  for (const each of text.split(", ")) {
    const current = each.startsWith("HEAD -> ")
    const full = each.replace(/^(HEAD -> |tag: )/, "")
    const [, kind, name] = /^refs\/(heads|remotes|tags)\/(.+)$/.exec(full) ?? []
    if (!name || name.endsWith("/HEAD")) continue
    refs.push({
      name,
      kind: current
        ? "head"
        : kind === "heads"
          ? "branch"
          : kind === "tags"
            ? "tag"
            : "remote",
    })
  }
  return refs
}

/** The page of the first remote on GitHub, from `git remote -v`. */
export function parseWeb(text: string) {
  const rows = text.split("\n").map((row) => row.split(/\s+/))
  const remote = rows.find(([name]) => name === "origin") ?? rows[0]
  const [, repo] =
    /^(?:https:\/\/(?:[^@/]+@)?github\.com\/|(?:ssh:\/\/)?git@github\.com[:/])([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(
      remote?.[1] ?? ""
    ) ?? []
  return repo && `https://github.com/${repo}`
}

/** The searches that find a text: Git takes all its conditions together. */
export function finds(find: string, count: number): Find[] {
  const fixed = ["--fixed-strings", "--regexp-ignore-case"]
  // Git reads these patterns itself, so a name's own * and ? are literal.
  const name = find.replace(/[*?[\]\\]/g, "\\$&")
  return [
    { count, by: [...fixed, `--grep=${find}`] },
    { count, by: [...fixed, `--author=${find}`] },
    ...(/[./]/.test(find) && !/\s/.test(find)
      ? [
          {
            count,
            paths: [
              `:(top,icase,glob)**/*${name}*`,
              `:(top,icase,glob)**/*${name}*/**`,
            ],
          },
        ]
      : []),
  ]
}

const maxFiles = 2000
export function parseDetail({
  text,
  cut,
}: {
  text: string
  cut: boolean
}): Detail {
  const [subject = "", author = "", time, parents = "", body = "", ...rest] =
    text.split("\0")
  // What follows the last separator is not whole.
  rest.pop()
  const files = new Map<string, CommitFile>()
  for (let i = 0; i < rest.length; i++) {
    const row = rest[i]!.replace(/^\n+/, "")
    const raw = /^:.* ([A-Z])\d*$/.exec(row)
    if (raw) {
      const moved = raw[1] === "R" || raw[1] === "C"
      const from = moved ? rest[++i] : undefined
      const path = rest[++i]
      if (path)
        files.set(path, {
          path,
          ...(from ? { from } : {}),
          kind: kinds[raw[1]!] ?? "changed",
          added: 0,
          removed: 0,
          binary: false,
        })
      continue
    }
    const count = /^(\d+|-)\t(\d+|-)\t([^]*)$/.exec(row)
    if (!count) continue
    // A renamed file has its two names after the counts.
    const path = count[3] || rest[(i += 2)]
    const file = path && files.get(path)
    if (!file) continue
    file.binary = count[1] === "-"
    file.added = Number(count[1]) || 0
    file.removed = Number(count[2]) || 0
  }
  const at = Number(time) * 1000
  return {
    subject,
    body: body.trim(),
    author,
    at: (Number.isSafeInteger(at) && Math.abs(at) <= 8.64e15
      ? at
      : 0) as EpochMs,
    parents: parents.split(" ").filter(Boolean),
    files: [...files.values()].slice(0, maxFiles),
    cut: cut || files.size > maxFiles,
  }
}
const kinds: Record<string, CommitFile["kind"]> = {
  A: "added",
  C: "added",
  D: "deleted",
  R: "renamed",
}
