/**
 * The agent's workspace: its project files and its git repository, through
 * the same routes as the web's right sidebar (`/api/files/*`, `/api/git-*`).
 * Each request names the agent's folder (`cwd`); the server resolves it
 * inside the agent's project.
 */
import { useLocalSearchParams } from "expo-router"
import { useEffect, useMemo, useState } from "react"

import { apiGet, apiPost, buildUrl } from "./api"
import { agentContext, useServer } from "./server"
import { useAgents } from "./use-agents"

export type GitStatus = {
  branch?: string
  detached: boolean
  revision?: string
  dirty: boolean
  changedFileCount: number
  ahead: number
  behind: number
  upstream?: string
  inline?: string
  label?: string
  title?: string
}

export type GitFile = { status: string; path: string; previousPath?: string }

export type GitBranch = {
  name: string
  current?: boolean
  ahead?: number
  behind?: number
  upstreamGone?: boolean
  hash?: string
  subject?: string
  relativeDate?: string
  committerDate?: string
}

export type GitCommit = {
  hash: string
  fullHash: string
  parents: string[]
  author: string
  email: string
  relativeDate: string
  fullDate: string
  subject: string
  stats: string
}

export type GitChanges = {
  files: GitFile[]
  localBranches: GitBranch[]
  remoteBranches: GitBranch[]
  commits: GitCommit[]
  commitsHasMore: boolean
  commitsTotal: number | null
  unpushedCommitHashes: string[]
}

export type GitOutput = { stdout: string; stderr: string }

export type CommitFile = {
  status: string
  path: string
  previousPath?: string
  linesAdded?: number
  linesDeleted?: number
}

export type ProjectFile = {
  path: string
  content: string
  version: string
  image?: { mimeType: string; size: number }
}

const FIELD = "\u001f"
const EMAIL_FIELD = /^<([^<>]*)>$/

/**
 * A row of `git log` from the server (as `parseGitCommitGraphLine` of the
 * web reads it): `<graph><hash>\t<full>␟<parents>␟<author>␟<relative>␟
 * <date>␟<subject>[␟<stats>]␟<email>`.
 */
export function parseCommit(line: string): GitCommit {
  const tab = line.indexOf("\t")
  const lead = tab < 0 ? line : line.slice(0, tab)
  const hash = /([0-9a-f]{5,40})$/i.exec(lead)?.[1] ?? ""
  const fields = tab < 0 ? [] : line.slice(tab + 1).split(FIELD)
  const [fullHash = "", parents = "", author = "", relativeDate = ""] = fields
  let rest = fields.slice(4)
  const fullDate = /^\d{4}-\d{2}-\d{2}T/.test(rest[0] ?? "") ? rest[0]! : ""
  if (fullDate) rest = rest.slice(1)
  const email = rest.length > 1 ? EMAIL_FIELD.exec(rest.at(-1) ?? "") : null
  if (email) rest = rest.slice(0, -1)
  const stats = rest.length > 1 ? (rest.at(-1) ?? "") : ""
  if (stats) rest = rest.slice(0, -1)
  return {
    hash,
    fullHash,
    parents: parents.split(/\s+/).filter(Boolean),
    author,
    email: email?.[1] ?? "",
    relativeDate,
    fullDate,
    subject: rest.join(FIELD).trim(),
    stats,
  }
}

export type FileState = {
  /** In the index (the X of `git status --porcelain`). */
  staged: boolean
  /** In the working tree, or untracked (the Y). */
  unstaged: boolean
  kind: "modified" | "added" | "deleted" | "renamed" | "untracked" | "conflict"
  letter: string
}

/** What a porcelain status (`XY`) means. */
export function fileState(status: string): FileState {
  const x = status[0] ?? " "
  const y = status[1] ?? " "
  if (status === "??")
    return { staged: false, unstaged: true, kind: "untracked", letter: "U" }
  const conflict =
    x === "U" ||
    y === "U" ||
    (x === "A" && y === "A") ||
    (x === "D" && y === "D")
  if (conflict)
    return { staged: false, unstaged: true, kind: "conflict", letter: "!" }
  const code = x !== " " ? x : y
  const kind =
    code === "A"
      ? "added"
      : code === "D"
        ? "deleted"
        : code === "R" || code === "C"
          ? "renamed"
          : "modified"
  return {
    staged: x !== " " && x !== "?",
    unstaged: y !== " ",
    kind,
    letter: code === "C" ? "R" : code,
  }
}

const LANGUAGES: Record<string, string> = {
  ts: "typescript",
  mts: "typescript",
  cts: "typescript",
  tsx: "tsx",
  js: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  jsx: "jsx",
  json: "json",
  jsonc: "jsonc",
  md: "markdown",
  mdx: "mdx",
  py: "python",
  rb: "ruby",
  rs: "rust",
  go: "go",
  swift: "swift",
  kt: "kotlin",
  java: "java",
  c: "c",
  h: "c",
  cc: "cpp",
  cpp: "cpp",
  hpp: "cpp",
  m: "objective-c",
  cs: "csharp",
  php: "php",
  sh: "bash",
  bash: "bash",
  zsh: "bash",
  fish: "fish",
  yml: "yaml",
  yaml: "yaml",
  toml: "toml",
  ini: "ini",
  css: "css",
  scss: "scss",
  less: "less",
  html: "html",
  htm: "html",
  xml: "xml",
  svg: "xml",
  vue: "vue",
  svelte: "svelte",
  sql: "sql",
  graphql: "graphql",
  dockerfile: "dockerfile",
  diff: "diff",
  patch: "diff",
  lua: "lua",
  dart: "dart",
  ex: "elixir",
  exs: "elixir",
  zig: "zig",
  nix: "nix",
}

/** The name of a path and its folder ("" at the top). */
export function splitPath(path: string) {
  const slash = path.lastIndexOf("/")
  return slash < 0
    ? { name: path, folder: "" }
    : { name: path.slice(slash + 1), folder: path.slice(0, slash) }
}

/** The Shiki language of a file, from its name. */
export function languageOf(path: string) {
  const name = path.split("/").pop()?.toLowerCase() ?? ""
  if (name === "dockerfile") return "dockerfile"
  if (name === "makefile") return "make"
  const extension = name.includes(".") ? name.split(".").pop()! : ""
  return LANGUAGES[extension]
}

export function workspaceApi(
  server: string,
  context: string,
  agentPath: string,
  cwd: string
) {
  const query = { context, agent: agentPath }
  const get = <T>(path: string, extra: Record<string, string> = {}) =>
    apiGet<T & { ok: boolean }>(server, path, { ...query, cwd, ...extra })
  const post = <T = GitOutput>(path: string, body: Record<string, unknown>) =>
    apiPost<T & { ok: boolean }>(server, path, { cwd, ...body }, query)
  return {
    cwd,
    // Files
    tree: () => get<{ paths: string[]; totalCount: number }>("/api/files/tree"),
    read: (path: string) => get<ProjectFile>("/api/files/read", { path }),
    /** The file, or `unchanged` when it still has this version. */
    readIfChanged: (path: string, version: string) =>
      get<ProjectFile & { unchanged?: boolean }>("/api/files/read", {
        path,
        version,
      }),
    write: (path: string, content: string, version?: string) =>
      post<{ path: string; version: string }>("/api/files/write", {
        path,
        content,
        ...(version ? { version } : {}),
      }),
    rawUrl: (path: string, version?: string) =>
      buildUrl(server, "/api/files/raw", {
        ...query,
        cwd,
        path,
        ...(version ? { v: version } : {}),
      }),
    // Git
    status: () => get<{ gitStatus?: GitStatus }>("/api/git-status"),
    changes: (scope = "all", commitsLimit = 30) =>
      get<Omit<GitChanges, "commits"> & { commits: string[] }>(
        "/api/git-changes",
        { gitScope: scope, commitsLimit: String(commitsLimit) }
      ).then((result): GitChanges => ({
        files: result.files ?? [],
        localBranches: result.localBranches ?? [],
        remoteBranches: result.remoteBranches ?? [],
        commits: (result.commits ?? []).map(parseCommit),
        commitsHasMore: Boolean(result.commitsHasMore),
        commitsTotal: result.commitsTotal ?? null,
        unpushedCommitHashes: result.unpushedCommitHashes ?? [],
      })),
    searchCommits: (mode: string, q: string) =>
      get<{ commits: string[]; commitsHasMore?: boolean }>(
        "/api/git-commits-search",
        { mode, q, limit: "50" }
      ).then((result) => (result.commits ?? []).map(parseCommit)),
    diff: (path: string) => get<{ patch: string }>("/api/git-diff", { path }),
    stage: (action: "stage" | "unstage", file?: GitFile) =>
      post("/api/git-stage", {
        action,
        all: !file,
        ...(file
          ? {
              path: file.path,
              ...(file.previousPath ? { previousPath: file.previousPath } : {}),
            }
          : {}),
      }),
    discard: (file?: GitFile) =>
      post("/api/git-discard", {
        action: "discard",
        all: !file,
        ...(file
          ? {
              path: file.path,
              status: file.status,
              ...(file.previousPath ? { previousPath: file.previousPath } : {}),
            }
          : {}),
      }),
    checkout: (
      branch: string,
      options: { create?: boolean; startPoint?: string; track?: boolean } = {}
    ) => post("/api/git-checkout", { branch, ...options }),
    commit: (message: string, push: boolean, includeUnstaged: boolean) =>
      post<GitOutput & { pushedCommitMessages?: string[] }>("/api/git-commit", {
        message,
        push,
        includeUnstaged,
      }),
    commitMessage: () =>
      post<{ message: string; source: "ai" | "heuristic" }>(
        "/api/git-commit-message",
        {}
      ),
    push: (force = false) => post("/api/git-push", { force }),
    pull: () => post("/api/git-pull", {}),
    commitFiles: (commit: string) =>
      get<{ files: CommitFile[] }>("/api/git-commit-files", { commit }),
    commitBody: (commit: string) =>
      get<{ message: string }>("/api/git-commit-body", { commit }),
    commitDiff: (commit: string, path?: string, previousPath?: string) =>
      get<{ patch: string; title?: string }>("/api/git-commit-diff", {
        commit,
        ...(path ? { path } : {}),
        ...(previousPath ? { previousPath } : {}),
      }),
    commitAction: (
      action: string,
      commit: string,
      extra: { tagName?: string; resetMode?: string; message?: string } = {}
    ) => post("/api/git-commit-action", { action, commit, ...extra }),
  }
}

export type WorkspaceApi = ReturnType<typeof workspaceApi>

/**
 * The agent of a workspace screen (the `id` route value) and its folder:
 * the `cwd` route value, or the agent's folder from the agent list.
 */
export function useWorkspace() {
  const params = useLocalSearchParams<{ id: string; cwd?: string }>()
  const agentPath = String(params.id)
  const { server, installId } = useServer()
  const { allAgents } = useAgents()
  const listed = allAgents.find((agent) => agent.path === agentPath)
  const cwd = params.cwd || listed?.cwd || ""
  const api = useMemo(
    () =>
      workspaceApi(server, agentContext(installId, agentPath), agentPath, cwd),
    [server, installId, agentPath, cwd]
  )
  return { agentPath, cwd, api }
}

/** A value that loads again when `deps` change, with pull to refresh. */
export function useLoad<T>(load: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T>()
  const [error, setError] = useState<string>()
  const [loading, setLoading] = useState(true)
  const [tick, setTick] = useState(0)
  useEffect(() => {
    let cancelled = false
    setLoading(true)
    load()
      .then((value) => {
        if (cancelled) return
        setData(value)
        setError(undefined)
      })
      .catch((reason: unknown) => {
        if (!cancelled)
          setError(reason instanceof Error ? reason.message : String(reason))
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick])
  return {
    data,
    error,
    loading,
    reload: () => setTick((value) => value + 1),
    setData,
  }
}
