/** What the Git plugin does in a repository: stage, commit, push, and so on. */
import {
  badRequest,
  clearGitCache,
  git,
  gitAllowFailure,
  validateRefName,
  validateRelative,
  validateRevision,
  type GitOutput,
} from "../../toolkit.ts"
import { changedFiles } from "./changes.ts"

function combine(outputs: GitOutput[]): GitOutput {
  return {
    stdout: outputs
      .map((output) => output.stdout.trim())
      .filter(Boolean)
      .join("\n"),
    stderr: outputs
      .map((output) => output.stderr.trim())
      .filter(Boolean)
      .join("\n"),
  }
}

function actionPaths(
  path: string | undefined,
  previousPath: string | undefined
) {
  const paths = [
    ...new Set(
      [path, previousPath]
        .filter((value): value is string => Boolean(value?.trim()))
        .map(validateRelative)
    ),
  ]
  if (paths.length === 0) throw badRequest("file path is required")
  return paths
}

export async function stage(
  cwd: string,
  action: string,
  all: boolean,
  path?: string,
  previousPath?: string
) {
  let output: GitOutput
  if (action === "unstage-all")
    output = await git(cwd, ["reset", "--", "."], 15_000)
  else if (action === "unstage")
    output = await git(
      cwd,
      ["reset", "HEAD", "--", ...actionPaths(path, previousPath)],
      15_000
    )
  else if (all || action === "stage-all")
    output = await git(cwd, ["add", "-A"], 15_000)
  else
    output = await git(
      cwd,
      ["add", "--", ...actionPaths(path, previousPath)],
      15_000
    )
  clearGitCache()
  return output
}

export async function discard(
  cwd: string,
  action: string,
  all: boolean,
  path?: string,
  previousPath?: string,
  fileStatus?: string
) {
  const outputs: GitOutput[] = []
  if (action === "nuke-working-tree") {
    outputs.push(await git(cwd, ["reset", "--hard", "HEAD"], 20_000))
    outputs.push(await git(cwd, ["clean", "-fd"], 20_000))
  } else if (all || action === "discard-all") {
    outputs.push(
      await git(cwd, ["restore", "--staged", "--worktree", "."], 20_000)
    )
    outputs.push(await git(cwd, ["clean", "-fd"], 20_000))
  } else if (fileStatus === "??") {
    outputs.push(
      await git(
        cwd,
        ["clean", "-f", "--", ...actionPaths(path, previousPath)],
        15_000
      )
    )
  } else {
    outputs.push(
      await git(
        cwd,
        [
          "restore",
          "--staged",
          "--worktree",
          "--",
          ...actionPaths(path, previousPath),
        ],
        15_000
      )
    )
  }
  clearGitCache()
  return combine(outputs)
}

export async function push(cwd: string, force: boolean) {
  const before = (
    await gitAllowFailure(cwd, ["log", "--format=%s", "@{upstream}..HEAD"])
  ).stdout
    .split("\n")
    .filter(Boolean)
  const output = await git(
    cwd,
    force ? ["push", "--force-with-lease"] : ["push"],
    120_000
  )
  clearGitCache()
  return { ...output, pushedCommitMessages: before }
}

/** Update remote-tracking refs without merging or touching the working tree.
 * Never interpret a missing upstream as zero incoming commits. */
export async function fetchRemotes(cwd: string) {
  if (!(await git(cwd, ["remote"])).stdout.trim())
    throw badRequest("No Git remote configured")
  const output = await git(cwd, ["fetch", "--all", "--prune"], 120_000)
  clearGitCache()
  const upstream = (
    await gitAllowFailure(cwd, [
      "rev-parse",
      "--verify",
      "--quiet",
      "@{upstream}",
    ])
  ).stdout.trim()
  if (!upstream)
    return {
      ...output,
      message: "Fetched remotes. No upstream branch to compare.",
    }
  const { stdout } = await git(cwd, [
    "rev-list",
    "--left-right",
    "--count",
    `${upstream}...HEAD`,
  ])
  const [behind, ahead] = stdout.trim().split(/\s+/).map(Number)
  const message =
    behind === 0
      ? "Nothing to pull"
      : ahead
        ? `Branches have diverged: ${behind} behind, ${ahead} ahead`
        : `${behind} ${behind === 1 ? "commit" : "commits"} to pull`
  return { ...output, message }
}

export async function pull(cwd: string) {
  const output = await git(cwd, ["pull", "--ff-only"], 120_000)
  clearGitCache()
  return output
}

export async function commit(
  cwd: string,
  message: string,
  includeUnstaged: boolean,
  shouldPush: boolean,
  forcePush: boolean
) {
  if (!message.trim()) throw badRequest("commit message is required")
  const outputs: GitOutput[] = []
  if (includeUnstaged) outputs.push(await git(cwd, ["add", "-A"], 20_000))
  outputs.push(await git(cwd, ["commit", "-m", message], 60_000))
  let pushed: string[] | undefined
  if (shouldPush) {
    const result = await push(cwd, forcePush)
    pushed = result.pushedCommitMessages
    outputs.push(result)
  }
  clearGitCache()
  return {
    ...combine(outputs),
    ...(pushed ? { pushedCommitMessages: pushed } : {}),
  }
}

export async function commitAction(
  cwd: string,
  action: string,
  target: string,
  options: { tagName?: string; resetMode?: string; message?: string }
) {
  validateRevision(target)
  let output: GitOutput
  switch (action) {
    case "checkout":
      output = await git(cwd, ["switch", "--detach", target], 30_000)
      break
    case "cherry-pick":
      output = await git(cwd, ["cherry-pick", target], 60_000)
      break
    case "revert":
      output = await git(cwd, ["revert", "--no-edit", target], 60_000)
      break
    case "tag": {
      const tag = options.tagName?.trim()
      if (!tag) throw badRequest("tagName is required")
      validateRefName(tag)
      output = await git(cwd, ["tag", tag, target], 20_000)
      break
    }
    case "reset": {
      const mode =
        options.resetMode === "soft"
          ? "--soft"
          : options.resetMode === "hard"
            ? "--hard"
            : "--mixed"
      output = await git(cwd, ["reset", mode, target], 30_000)
      break
    }
    case "rebase":
      output = await git(cwd, ["rebase", target], 120_000)
      break
    case "drop":
      output = await git(
        cwd,
        ["rebase", "--onto", `${target}^`, target],
        120_000
      )
      break
    case "squash": {
      const message = options.message?.trim()
      if (!message) throw badRequest("message is required")
      const reset = await git(cwd, ["reset", "--soft", `${target}^`], 30_000)
      const committed = await git(cwd, ["commit", "-m", message], 60_000)
      output = combine([reset, committed])
      break
    }
    default:
      throw badRequest("unsupported commit action")
  }
  clearGitCache()
  return output
}

export async function commitMessageContext(cwd: string) {
  const staged = await gitAllowFailure(
    cwd,
    ["diff", "--cached", "--stat", "--patch", "--no-ext-diff"],
    15_000
  )
  const working = await gitAllowFailure(
    cwd,
    ["diff", "--stat", "--patch", "--no-ext-diff"],
    15_000
  )
  const fileStatus = await gitAllowFailure(cwd, ["status", "--short"])
  return `STATUS:\n${fileStatus.stdout}\n\nSTAGED DIFF:\n${staged.stdout}\n\nWORKING DIFF:\n${working.stdout}`.slice(
    0,
    24_000
  )
}

export async function heuristicCommitMessage(cwd: string) {
  const changed = await changedFiles(cwd)
  if (changed.length === 0) throw badRequest("No changes to commit")
  if (changed.length === 1) return `Update ${changed[0]!.path}`
  return `Update ${changed.length} files`
}
