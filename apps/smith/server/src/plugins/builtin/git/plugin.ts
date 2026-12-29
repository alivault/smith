/**
 * The `git` plugin: the Changes and History tabs of the web client, and the
 * commit, push, fetch and pull actions.
 *
 * Its addresses are older than plugins, and the clients of other versions
 * use them, so they stay `/api/git-*`. They work on a folder (`cwd`), not on
 * an agent. The status of a folder and its branches are not here: Smith
 * needs them also while this plugin is off (`services/git.ts`).
 */
import { isAbsolute } from "node:path"

import type {
  SmithPlugin,
  SmithPluginRoute,
  SmithPluginRouteRequest,
} from "../../contract.ts"
import { badRequest, stringField } from "../../toolkit.ts"
import * as actions from "./actions.ts"
import * as changes from "./changes.ts"
import { FRESH_MAX_AGE_MS, GitOverviews } from "./overview.ts"

type GitBody = {
  cwd?: string
  action?: string
  all?: boolean
  path?: string
  previousPath?: string
  status?: string
  message?: string
  includeUnstaged?: boolean
  push?: boolean
  force?: boolean
  forcePush?: boolean
  commit?: string
  tagName?: string
  resetMode?: string
}

function required(value: string | null, name: string) {
  const trimmed = value?.trim()
  if (!trimmed) throw badRequest(`${name} is required`)
  return trimmed
}

function limitOf(query: URLSearchParams, name: string) {
  const text = query.get(name)?.trim()
  const value = Number(text)
  return text && Number.isFinite(value) ? value : undefined
}

/** A read of the repository of a folder. */
const read = (
  path: SmithPluginRoute["path"],
  run: (
    query: URLSearchParams,
    folder: () => Promise<string>
  ) => Promise<Record<string, unknown>>
): SmithPluginRoute => ({
  method: "GET",
  path,
  run: async (request) => {
    let cwd = ""
    const answer = await run(request.query, async () => {
      cwd = await request.folder(request.query.get("cwd"))
      return cwd
    })
    return { ok: true, cwd, ...answer }
  },
})

/** A change of the repository of a folder. All clients hear of it. */
const act = (
  path: SmithPluginRoute["path"],
  run: (
    body: GitBody,
    folder: () => Promise<string>
  ) => Promise<Record<string, unknown>>
): SmithPluginRoute => ({
  method: "POST",
  path,
  run: async (request) => {
    const body = await request.body<GitBody>()
    let cwd = ""
    const output = await run(body, async () => {
      cwd = await request.folder(body.cwd)
      return cwd
    })
    request.repositoryChanged(cwd)
    return { ok: true, cwd, ...output }
  },
})

/** A message of the model, or a simple one when the model gives none. */
async function commitMessage(request: SmithPluginRouteRequest) {
  const body = await request.body<GitBody>()
  const cwd = await request.folder(body.cwd)
  try {
    const diff = await actions.commitMessageContext(cwd)
    if (!diff.trim()) throw badRequest("No changes to commit")
    const answer = await request.complete(
      `Write one concise imperative git commit subject, at most 72 characters. Return only the subject with no quotes or markdown.\n\n${diff}`
    )
    const message = (answer.split("\n").find((line) => line.trim()) ?? "")
      .trim()
      .replace(/^[`"']+|[`"']+$/g, "")
      .slice(0, 72)
    if (message) return { ok: true, cwd, message, source: "ai" }
    throw new Error("AI returned an empty message")
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    const message = await actions.heuristicCommitMessage(cwd)
    return { ok: true, cwd, message, source: "heuristic", reason }
  }
}

const overviews = new GitOverviews()

const routes: readonly SmithPluginRoute[] = [
  // The state of many folders (`cwd`, more than one time), for the Projects
  // page. It does not watch them: that would poll each one each second.
  // `fresh=1` is for the read after a git event.
  {
    method: "GET",
    path: "/api/git-overview",
    run: async (request) => {
      const folders = request.query.getAll("cwd").filter(isAbsolute)
      const answers = await overviews.read(
        folders,
        request.query.get("fresh") === "1" ? FRESH_MAX_AGE_MS : undefined
      )
      return { ok: true, folders: answers }
    },
  },

  read("/api/git-changes", async (query, folder) => {
    const requested = query.get("gitScope") ?? query.get("scope") ?? "all"
    const scope = ["all", "files", "branches", "commits"].includes(requested)
      ? requested
      : "all"
    return changes.changes(
      await folder(),
      scope,
      limitOf(query, "commitsLimit")
    )
  }),

  // All that the branch changes since it left its base, also what is not
  // committed. `git-diff` and `git-review` take `base.commit` as `base`.
  read("/api/git-branch-files", async (_query, folder) =>
    changes.branchFiles(await folder())
  ),

  // Search the history of HEAD: `mode` is message (default), code, author, or
  // file; `q` is the text or the path. The rows and `commitsHasMore` are the
  // same as in `/api/git-changes`.
  read("/api/git-commits-search", async (query, folder) => {
    const mode = changes.commitSearchMode(query.get("mode"))
    return changes.searchCommits(
      await folder(),
      mode,
      query.get("q"),
      limitOf(query, "limit")
    )
  }),

  read("/api/git-diff", async (query, folder) => {
    const path = required(query.get("path"), "path")
    const patch = await changes.fileDiff(
      await folder(),
      path,
      stringField(query.get("base")),
      stringField(query.get("previousPath"))
    )
    return { path, patch }
  }),

  read("/api/git-review", async (query, folder) => {
    const path = required(query.get("path"), "path")
    return changes.fileReview(
      await folder(),
      path,
      stringField(query.get("previousPath")),
      stringField(query.get("base"))
    )
  }),

  read("/api/git-commit-files", async (query, folder) => {
    const commit = required(query.get("commit"), "commit")
    return { commit, files: await changes.commitFiles(await folder(), commit) }
  }),

  read("/api/git-commit-body", async (query, folder) => {
    const commit = required(query.get("commit"), "commit")
    const message = await changes.commitMessage(await folder(), commit)
    return { commit, message }
  }),

  read("/api/git-commit-diff", async (query, folder) => {
    const commit = required(query.get("commit"), "commit")
    const requested = query.get("mode")
    const mode =
      requested === "head" || requested === "previous" ? requested : "commit"
    const diff = await changes.commitDiff(
      await folder(),
      commit,
      mode,
      stringField(query.get("path")),
      stringField(query.get("previousPath"))
    )
    return { commit, mode, ...diff }
  }),

  read("/api/git-commit-remote-url", async (query, folder) => {
    const commit = required(query.get("commit"), "commit")
    const remoteUrl = await changes.commitRemoteUrl(await folder(), commit)
    return { commit, remoteUrl }
  }),

  act("/api/git-stage", async (body, folder) =>
    actions.stage(
      await folder(),
      body.action ?? "stage",
      Boolean(body.all),
      stringField(body.path),
      stringField(body.previousPath)
    )
  ),

  act("/api/git-discard", async (body, folder) =>
    actions.discard(
      await folder(),
      body.action ?? "discard",
      Boolean(body.all),
      stringField(body.path),
      stringField(body.previousPath),
      body.status
    )
  ),

  act("/api/git-commit", async (body, folder) => {
    const message = stringField(body.message)
    if (!message) throw badRequest("commit message is required")
    return actions.commit(
      await folder(),
      message,
      body.includeUnstaged !== false,
      Boolean(body.push),
      Boolean(body.forcePush)
    )
  }),

  { method: "POST", path: "/api/git-commit-message", run: commitMessage },

  act("/api/git-push", async (body, folder) =>
    actions.push(await folder(), Boolean(body.force || body.forcePush))
  ),

  act("/api/git-fetch", async (_body, folder) =>
    actions.fetchRemotes(await folder())
  ),

  act("/api/git-pull", async (_body, folder) => actions.pull(await folder())),

  act("/api/git-commit-action", async (body, folder) => {
    const action = stringField(body.action)
    if (!action) throw badRequest("action is required")
    const commit = stringField(body.commit)
    if (!commit) throw badRequest("commit is required")
    return actions.commitAction(await folder(), action, commit, {
      ...(body.tagName ? { tagName: body.tagName } : {}),
      ...(body.resetMode ? { resetMode: body.resetMode } : {}),
      ...(body.message ? { message: body.message } : {}),
    })
  }),
]

export const gitPlugin: SmithPlugin = {
  manifest: {
    id: "git",
    title: "Git",
    version: "1.0.0",
    features: [
      "git-overview",
      "git-history",
      "git-history-search",
      "git-commit-body",
      "git-branch-files",
      "git-mutations",
    ],
  },
  routes,
  // The routes and the views of the web client are all it has.
  contribute: () => {},
}
