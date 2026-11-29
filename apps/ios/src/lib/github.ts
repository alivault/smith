/**
 * GitHub for the agent's repository, through the server's `gh` routes
 * (`/api/gh-*`, `/api/github/runs`), as the web's GitHub tab uses them.
 */
import type { SFSymbol } from "expo-symbols"
import { useMemo } from "react"
import type { ColorValue } from "react-native"

import { colors } from "@/ui/theme"

import { apiGet, apiPost } from "./api"
import { agentContext, useServer } from "./server"
import { useWorkspace } from "./workspace"

export type GhRepo = {
  available: boolean
  viewerLogin?: string
  issuesEnabled?: boolean
  defaultBranch?: string
  nameWithOwner?: string
  url?: string
  viewerCanWrite?: boolean
  reason?: string
}

export type GhLabel = { name: string; color?: string; description?: string }

export type GhChecks = {
  state: "success" | "failure" | "pending" | "none"
  passed: number
  failed: number
  pending: number
  skipped: number
}

export type GhPrSummary = {
  number: number
  title: string
  state: "OPEN" | "CLOSED" | "MERGED"
  isDraft: boolean
  author: string
  headRefName: string
  baseRefName: string
  updatedAt: string
  url: string
  reviewDecision: string
  mergeable: string
  checks: GhChecks
  commentCount: number
  labels: GhLabel[]
}

export type GhComment = {
  id: string
  author: string
  body: string
  createdAt: string
  url?: string
}

export type GhThread = {
  id: string
  isResolved: boolean
  isOutdated?: boolean
  path: string
  line: number | null
  startLine?: number | null
  diffHunk?: string
  comments: GhComment[]
}

/** What the Create Pull Request screen needs to know about the branch. */
export type CreatePrInfo = {
  branch: string
  defaultBranch: string
  bases: string[]
  upstream: string
  ahead: number
  openPr: number | null
  /** Why a pull request cannot be made now; empty when it can. */
  reason: string
}

export type CheckoutInfo = {
  root: string
  current: string
  branch: string
  dirty: boolean
  /** The worktree that has the branch, or empty. */
  worktree: string
}

export type GhReview = {
  id: string
  author: string
  state: string
  body: string
  submittedAt: string
}

export type GhCheck = {
  name: string
  bucket: string
  state: string
  link: string
  workflow: string
  description: string
  startedAt: string
  completedAt: string
  runId?: string
  jobId?: string
}

export type GhPr = GhPrSummary & {
  body: string
  createdAt: string
  mergeStateStatus: string
  isCrossRepository: boolean
  additions: number
  deletions: number
  changedFiles: number
  reviews: GhReview[]
  comments: GhComment[]
  checkRuns: GhCheck[]
  threads: GhThread[]
  files: Array<{
    path: string
    additions: number
    deletions: number
    changeType: string
  }>
  assignees: string[]
  reviewRequests: string[]
}

export type GhIssueSummary = {
  number: number
  title: string
  state: "OPEN" | "CLOSED"
  labels: GhLabel[]
  author: string
  commentCount: number
  createdAt: string
  updatedAt: string
  url: string
}

export type GhIssue = GhIssueSummary & {
  body: string
  assignees: string[]
  comments: GhComment[]
}

export type GhRun = {
  databaseId: number
  name: string
  displayTitle: string
  status: string
  conclusion: string
  event: string
  headBranch: string
  headSha: string
  createdAt: string
  updatedAt: string
  url: string
  workflowName: string
  attempt?: number
  jobs?: Array<{
    databaseId: number
    name: string
    status: string
    conclusion: string
    startedAt: string
    completedAt: string
    url: string
    steps: Array<{
      number: number
      name: string
      status: string
      conclusion: string
    }>
  }>
}

export type MergeInfo = {
  allowed: Array<"merge" | "squash" | "rebase">
  defaultMethod: string
  state: string
  isDraft: boolean
  mergeable: string
  mergeStateStatus: string
  canAdmin: boolean
  squashTitle: string
  squashBody: string
}

export function githubApi(
  server: string,
  context: string,
  agentPath: string,
  cwd: string
) {
  const query = { context, agent: agentPath }
  const get = <T>(path: string, extra: Record<string, string> = {}) =>
    apiGet<T & { ok: boolean }>(
      server,
      path,
      { ...query, cwd, ...extra },
      60_000
    )
  const post = <T = { ok: boolean }>(
    path: string,
    body: Record<string, unknown>
  ) => apiPost<T & { ok: boolean }>(server, path, { cwd, ...body }, query)
  return {
    repo: () => get<{ repo: GhRepo }>("/api/gh-repo").then((r) => r.repo),
    prs: (filter: string, search: string) =>
      get<{ prs: GhPrSummary[] }>("/api/gh-prs", {
        filter,
        ...(search ? { search } : {}),
        limit: "50",
      }).then((r) => r.prs),
    pr: (number: number) =>
      get<{ pr: GhPr }>("/api/gh-pr", { number: String(number) }).then(
        (r) => r.pr
      ),
    prDiff: (number: number) =>
      get<{ patch: string }>("/api/gh-pr/diff", { number: String(number) }),
    checkLog: (number: number, check: string) =>
      get<{
        check:
          | { kind: "actions"; log: string; truncated: boolean; link: string }
          | { kind: "link"; link: string }
      }>("/api/gh-pr/check-log", { number: String(number), check }).then(
        (r) => r.check
      ),
    replyToThread: (threadId: string, body: string) =>
      post("/api/gh-pr/thread-reply", { threadId, body }),
    resolveThread: (threadId: string, resolved: boolean) =>
      post<{ isResolved: boolean }>("/api/gh-pr/thread-resolve", {
        threadId,
        resolved,
      }),
    createPrInfo: () =>
      get<{ info: CreatePrInfo }>("/api/gh-pr/create-info").then((r) => r.info),
    /** A title and description from the commits (the model, or a guess). */
    prText: (base: string) =>
      post<{
        title: string
        body: string
        source: "ai" | "heuristic"
        reason?: string
      }>("/api/gh-pr/text", { base }),
    createPr: (input: {
      base: string
      title: string
      body: string
      draft: boolean
    }) =>
      post<{ url: string; number: number; branch: string }>(
        "/api/gh-pr/create",
        input
      ),
    checkoutInfo: (number: number) =>
      get<{ info: CheckoutInfo }>("/api/gh-pr/checkout-info", {
        number: String(number),
      }).then((r) => r.info),
    checkout: (number: number, mode: "switch" | "worktree") =>
      post<{
        mode: "switch" | "worktree"
        branch: string
        agentPath?: string
        note?: string
      }>("/api/gh-pr/checkout", { number, mode }),
    commentPr: (number: number, body: string) =>
      post("/api/gh-pr/comment", { number, body }),
    review: (
      number: number,
      event: "APPROVE" | "REQUEST_CHANGES" | "COMMENT",
      body: string
    ) => post("/api/gh-pr/review", { number, event, body }),
    mergeInfo: (number: number) =>
      get<{ info: MergeInfo }>("/api/gh-pr/merge-info", {
        number: String(number),
      }).then((r) => r.info),
    merge: (number: number, method: string) =>
      post<{ merged: boolean; state: string }>("/api/gh-pr/merge", {
        number,
        method,
      }),
    setPrOpen: (number: number, open: boolean) =>
      post("/api/gh-pr/state", { number, open }),
    setDraft: (number: number, draft: boolean) =>
      post("/api/gh-pr/draft", { number, draft }),
    rerunFailed: (number: number) =>
      post("/api/gh-pr/rerun-failed", { number }),
    issues: (state: string, search: string) =>
      get<{ issues: GhIssueSummary[] }>("/api/gh-issues", {
        state,
        ...(search ? { search } : {}),
      }).then((r) => r.issues),
    issue: (number: number) =>
      get<{ issue: GhIssue }>("/api/gh-issue", {
        number: String(number),
      }).then((r) => r.issue),
    createIssue: (title: string, body: string) =>
      post<{ issue: { number: number; url: string } }>("/api/gh-issue/create", {
        title,
        body,
      }),
    commentIssue: (number: number, body: string) =>
      post("/api/gh-issue/comment", { number, body }),
    setIssueState: (number: number, state: "open" | "closed") =>
      post("/api/gh-issue/state", { number, state }),
    runs: () => get<{ runs: GhRun[] }>("/api/github/runs").then((r) => r.runs),
    run: (id: number) =>
      get<{ run: GhRun }>(`/api/github/runs/${id}`).then((r) => r.run),
    jobLog: (run: number, job: number) =>
      get<{ check: { log: string; truncated: boolean; link: string } }>(
        `/api/github/runs/${run}/log`,
        { job: String(job) }
      ).then((r) => r.check),
    rerun: (run: number, failedOnly: boolean) =>
      post(`/api/github/runs/${run}/rerun`, { failedOnly }),
    cancelRun: (run: number) => post(`/api/github/runs/${run}/cancel`, {}),
  }
}

export type GithubApi = ReturnType<typeof githubApi>

export function useGithub() {
  const { agentPath, cwd } = useWorkspace()
  const { server, installId } = useServer()
  const api = useMemo(
    () => githubApi(server, agentContext(installId, agentPath), agentPath, cwd),
    [server, installId, agentPath, cwd]
  )
  return { agentPath, cwd, api }
}

/** The SF Symbol and color of a run, job, or check result. */
export function resultIcon(
  status: string,
  conclusion: string
): { icon: SFSymbol; color: ColorValue } {
  const value = (conclusion || status).toLowerCase()
  if (["success", "pass", "passed"].includes(value))
    return { icon: "checkmark.circle.fill", color: colors.green }
  if (
    ["failure", "fail", "failed", "timed_out", "startup_failure"].includes(
      value
    )
  )
    return { icon: "xmark.circle.fill", color: colors.red }
  if (["cancelled", "cancel", "skipped", "skipping", "neutral"].includes(value))
    return { icon: "minus.circle", color: colors.gray }
  return { icon: "clock", color: colors.orange }
}
