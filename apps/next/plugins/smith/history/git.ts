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
  type Detail,
  limit,
  messages,
  objectId,
} from "./contract.ts"

// Read committed objects only. Never invoke a pager, signature verifier, external
// diff driver or textconv from repository configuration. Do not follow submodules.
export function historyCommand(id?: string) {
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
  if (id === undefined)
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
  if (checkValue(objectId, id) !== undefined)
    throw invalid("args", "history: expected a full commit ID")
  return [
    ...git,
    "show",
    ...flags,
    "--submodule=short",
    "--no-renames",
    "--root",
    "--diff-merges=first-parent",
    "--stat",
    "--patch",
    "--format=%b%x00",
    `${id}^{commit}`,
    "--",
  ]
}

const maxChars = 256 * 1024
export async function readGit(
  env: ExecutionEnv,
  cwd: FolderPath,
  ctx: Context,
  id?: string
) {
  let text = ""
  let cut = false
  const run = withCancel(ctx)
  const result = await env.exec(
    historyCommand(id),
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
      message: messages.message(id ? "failed" : "unavailable"),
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

export function parseDetail({
  text,
  cut,
}: {
  text: string
  cut: boolean
}): Detail {
  const split = text.indexOf("\0")
  if (split < 0) return { body: text, patch: "", cut }
  const patch = text.slice(split + 1).replace(/^\s*---\n/, "")
  // A pathological diff with many short lines would create too many DOM nodes.
  const lines = patch.split("\n", 3001)
  return {
    body: text.slice(0, split).trim(),
    patch: lines.slice(0, 3000).join("\n"),
    cut: cut || lines.length > 3000,
  }
}
