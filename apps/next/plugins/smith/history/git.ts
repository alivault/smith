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
  limit,
  messages,
  objectId,
} from "./contract.ts"

// Read committed objects only. Never invoke a pager, signature verifier, external
// diff driver or textconv from repository configuration. Do not follow submodules.
export type Ask = { id: string; paths?: string[] }
export function historyCommand(ask?: Ask) {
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
  if (ask === undefined)
    return [
      ...git,
      "log",
      ...flags,
      "--no-patch",
      "-z",
      `-${limit}`,
      "--format=%H%x00%an%x00%at%x00%s",
      "HEAD",
      "--",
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
export async function readGit(
  env: ExecutionEnv,
  cwd: FolderPath,
  ctx: Context,
  ask?: Ask
) {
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
        if (text.length > maxChars) {
          cut = true
          text = text.slice(0, maxChars)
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
      message: messages.message(ask ? "failed" : "unavailable"),
    })
  }
  return { text, cut }
}

export function parseLog(text: string): Commit[] {
  const fields = text.split("\0")
  const commits: Commit[] = []
  // Include complete records only, even if the last subject hit the output bound.
  for (let i = 0; i + 4 < fields.length; i += 4) {
    const id = fields[i]!
    const at = Number(fields[i + 2]) * 1000
    if (
      checkValue(objectId, id) !== undefined ||
      !Number.isSafeInteger(at) ||
      Math.abs(at) > 8.64e15
    )
      continue
    commits.push({
      id,
      author: fields[i + 1]!,
      at: at as EpochMs,
      subject: fields[i + 3]!,
    })
  }
  return commits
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
