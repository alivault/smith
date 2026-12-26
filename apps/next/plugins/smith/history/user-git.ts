import {
  type Context,
  type FolderPath,
  invalid,
} from "@earendil-works/pi-roam/v1"
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/server"
import { type Act, messages, type Working } from "./contract.ts"
import { branchName, explain, parseStatus } from "./status.ts"

const bound = 2 * 1024 * 1024
class Refused extends Error {}
function refuse(why: string): never {
  throw new Refused(why)
}
async function told<T>(work: Promise<T>) {
  try {
    return await work
  } catch (error) {
    if (!(error instanceof Refused)) throw error
    throw invalid("args", "git refused", {
      message: messages.message("refused", error.message),
    })
  }
}

/**
 * The person's own Git on the machine an agent works on: their configuration,
 * sign-in, signing and hooks, as in a terminal there. Every argument is passed
 * as it is, never through a shell, and nothing can wait for an answer.
 */
export function userGit(env: ExecutionEnv, folder: FolderPath, ctx: Context) {
  async function run(cwd: string, args: string[], timeout = 20_000) {
    let out = ""
    let err = ""
    const result = await env.exec(
      ["git", "--no-pager", "--literal-pathspecs", ...args],
      {
        cwd,
        timeout,
        env: {
          LC_ALL: "C",
          GIT_PAGER: "cat",
          GIT_TERMINAL_PROMPT: "0",
          GIT_EDITOR: "true",
          SSH_ASKPASS_REQUIRE: "never",
        },
        onOutput(chunk, _ctx, { stream }) {
          if (stream === "stdout") {
            if (out.length < bound) out += chunk
          } else err = (err + chunk).slice(-8000)
        },
      },
      ctx
    )
    ctx.abortSignal?.throwIfAborted()
    const ok = result.ok && result.value.exitCode === 0
    return { ok, out, said: `${out.slice(-4000)}\n${err}` }
  }
  async function git(cwd: string, args: string[], timeout?: number) {
    const result = await run(cwd, args, timeout)
    if (!result.ok) refuse(explain(result.said))
    return result.out
  }
  async function top() {
    const found = await run(folder, ["rev-parse", "--show-toplevel"])
    if (!found.ok) refuse("This folder is not in a Git repository.")
    return found.out.replace(/\r?\n$/, "")
  }
  async function read(root: string): Promise<Working> {
    const [text, names, remotes, head, lines] = await Promise.all([
      git(root, [
        "--no-optional-locks",
        "-c",
        "core.fsmonitor=false",
        "status",
        "--porcelain=v2",
        "--branch",
        "-z",
        "--untracked-files=all",
      ]),
      git(root, [
        "for-each-ref",
        "--sort=-committerdate",
        "--count=300",
        "--format=%(refname:strip=2)",
        "refs/heads/",
      ]),
      git(root, ["remote"]),
      // Both fail before the first commit, which says enough.
      run(root, ["rev-parse", "HEAD"]),
      run(root, [
        "--no-optional-locks",
        "-c",
        "core.fsmonitor=false",
        "diff",
        "HEAD",
        "--shortstat",
        "--no-ext-diff",
        "--no-textconv",
      ]),
    ])
    const rows = (text: string) => text.split(/\r?\n/).filter(Boolean)
    const all = rows(remotes)
    return {
      root,
      ...parseStatus(text),
      mark: `${head.out.trim()}${lines.out.trim()}`,
      branches: rows(names),
      remote: all.includes("origin") ? "origin" : (all[0] ?? ""),
    }
  }
  async function push(root: string, force: boolean) {
    const { branch, upstream, ahead, remote } = await read(root)
    if (!branch) refuse("Switch to a branch first.")
    if (!remote) refuse("This repository has no remote.")
    await git(
      root,
      [
        "push",
        ...(force ? ["--force-with-lease"] : []),
        ...(upstream ? [] : ["--set-upstream", remote, `refs/heads/${branch}`]),
      ],
      120_000
    )
    if (!upstream) return `Published ${branch} to ${remote}.`
    return ahead ? `Pushed ${count(ahead, "commit")}.` : "Already up to date."
  }
  async function act(action: Act) {
    const root = await top()
    switch (action.kind) {
      case "fetch": {
        if (!(await read(root)).remote) refuse("This repository has no remote.")
        await git(root, ["fetch", "--all", "--prune"], 120_000)
        const { upstream, ahead, behind } = await read(root)
        if (!upstream) return "Fetched. This branch is not on the remote yet."
        if (!behind) return "Fetched. Nothing to pull."
        return ahead
          ? `${behind} to pull and ${ahead} to push: both sides have new commits.`
          : `${count(behind, "commit")} to pull.`
      }
      case "pull": {
        const { behind } = await read(root)
        await git(root, ["pull", "--ff-only"], 120_000)
        return behind ? `Pulled ${count(behind, "commit")}.` : "Pulled."
      }
      case "push":
        return push(root, action.force === true)
      case "commit": {
        const { files, more } = await read(root)
        const wanted = new Set(action.paths)
        const chosen = files.filter((file) => wanted.has(file.path))
        if (!chosen.length || chosen.length !== wanted.size)
          refuse("The changed files are different now. Look again.")
        const paths = chosen.flatMap(({ path, from }) =>
          from ? [path, from] : [path]
        )
        // `add` refuses a path that is already gone from both sides.
        await git(root, ["add", "--all", "--", ...chosen.map((f) => f.path)])
        // Everything, also to finish a merge. Else only these files, and what
        // else was staged stays staged.
        const everything = !more && chosen.length === files.length
        await git(
          root,
          [
            "commit",
            "--quiet",
            "-m",
            action.message,
            ...(everything ? [] : ["--only", "--", ...paths]),
          ],
          120_000
        )
        const id = (await git(root, ["rev-parse", "--short", "HEAD"])).trim()
        const done = `Committed ${count(chosen.length, "file")} as ${id}.`
        if (!action.push) return done
        try {
          return `${done} ${await push(root, false)}`
        } catch (error) {
          // The commit stands, so say both.
          if (!(error instanceof Refused)) throw error
          refuse(`${done} It is not pushed. ${error.message}`)
        }
      }
      case "switch":
        if (!(await read(root)).branches.includes(action.branch))
          refuse("That branch is gone.")
        await git(root, ["switch", "--no-guess", action.branch], 60_000)
        return `Now on ${action.branch}.`
      case "create":
        if (!branchName(action.branch))
          refuse("Git does not allow that branch name.")
        await git(
          root,
          [
            "switch",
            "--create",
            action.branch,
            ...(action.from ? [action.from] : []),
          ],
          60_000
        )
        return `Now on the new branch ${action.branch}.`
      case "revert": {
        const open = ["rev-parse", "--quiet", "--verify", "REVERT_HEAD"]
        if ((await run(root, open)).ok)
          refuse("Another revert is not finished here yet.")
        const parents = await git(root, [
          "show",
          "-s",
          "--format=%P",
          action.id,
        ])
        const merge = parents.trim().includes(" ")
        const done = await run(
          root,
          [
            "revert",
            "--no-edit",
            ...(merge ? ["--mainline", "1"] : []),
            action.id,
          ],
          120_000
        )
        if (!done.ok) {
          // Leave the files as they were, not half reverted.
          if (!(await run(root, open)).ok) refuse(explain(done.said))
          await git(root, ["revert", "--abort"])
          refuse(
            "Later commits changed the same lines, so it can't be reverted by itself. Nothing was changed."
          )
        }
        return `Reverted ${action.id.slice(0, 7)} in a new commit.`
      }
      case "undo": {
        const head = (await git(root, ["rev-parse", "HEAD"])).trim()
        if (head !== action.id) refuse("There is a newer commit now.")
        const local = await git(root, [
          "rev-list",
          "--max-count=1",
          "HEAD",
          "--not",
          "--remotes",
        ])
        if (!local.trim()) refuse("It is pushed already. Revert it instead.")
        if (!(await run(root, ["rev-parse", "--verify", "HEAD^"])).ok)
          refuse("The first commit can't be undone.")
        await git(root, ["reset", "--soft", "HEAD^"])
        return `Undid ${action.id.slice(0, 7)}. Its changes are uncommitted again.`
      }
      case "discard": {
        const file = (await read(root)).files.find(
          (each) => each.path === action.path
        )
        if (!file) refuse("That file has no changes any more.")
        const { path, from, kind, staged } = file
        if (kind === "new" && !staged)
          await git(root, ["clean", "--force", "--quiet", "--", path])
        else if (kind === "new")
          await git(root, ["rm", "--force", "--quiet", "--", path])
        else
          await git(root, [
            "restore",
            "--source=HEAD",
            "--staged",
            "--worktree",
            "--",
            path,
            ...(from ? [from] : []),
          ])
        return `Discarded the changes in ${path}.`
      }
    }
  }
  return {
    status: () => told(top().then(read)),
    act: (action: Act) => told(act(action)),
  }
}
const count = (n: number, what: string) => `${n} ${what}${n === 1 ? "" : "s"}`
