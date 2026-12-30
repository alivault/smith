import * as React from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"

import { emitSmithEvent, useSmithEvent } from "@/features/smith/agent/events"
import { buildRequestUrl, fetchJson } from "@/features/smith/app-shell-utils"
import { useMachineFeature } from "@/features/smith/machine-store"
import { smithQueryKeys } from "@/features/smith/query-keys"
import { gitStatusQueryOptions } from "@/features/smith/right-sidebar-git-data"
import { useGitHubRepo } from "@/features/smith/right-sidebar-issues-data"
import type {
  GhBranchPrsResponse,
  GhCheckSummary,
  GhPr,
  GhPrCheckLogResponse,
  GhPrDiffResponse,
  GhPrResponse,
  GhPrSummary,
  GhPrsResponse,
} from "@/lib/smith/api"
import { useMachineId } from "@/lib/smith/machine-context"

export type PrFilter = "mine" | "review" | "open"
type GhPrsData = Extract<GhPrsResponse, { ok: true }>
type GhPrData = Extract<GhPrResponse, { ok: true }>
type GhPrDiffData = Extract<GhPrDiffResponse, { ok: true }>
type GhPrCheckLogData = Extract<GhPrCheckLogResponse, { ok: true }>
type GhBranchPrsData = Extract<GhBranchPrsResponse, { ok: true }>

const PRS_STALE_MS = 30_000
const BRANCH_PRS_REFRESH_MS = 60_000
const BRANCH_PRS_LIVE_REFRESH_MS = 5 * 60_000

function useGet() {
  const machineId = useMachineId()
  return <T>(viewerContextId: string, path: string, params: URLSearchParams) =>
    fetchJson<T>(
      buildRequestUrl(`${path}?${params.toString()}`, {
        machineId,
        contextId: viewerContextId,
      })
    )
}

export function usePrList({
  viewerContextId,
  cwd,
  filter,
  search,
  enabled,
}: {
  viewerContextId: string
  cwd: string
  filter: PrFilter
  search: string
  enabled: boolean
}) {
  const get = useGet()
  return useQuery({
    queryKey: smithQueryKeys.ghPrList(viewerContextId, cwd, filter, search),
    queryFn: async () => {
      const params = new URLSearchParams({ cwd, filter })
      if (search) params.set("search", search)
      return (await get<GhPrsData>(viewerContextId, "/api/gh-prs", params)).prs
    },
    enabled: Boolean(enabled && viewerContextId && cwd),
    staleTime: PRS_STALE_MS,
    placeholderData: (previous) => previous,
  })
}

function findListedPr(
  queryClient: ReturnType<typeof useQueryClient>,
  viewerContextId: string,
  cwd: string,
  number: number
) {
  for (const query of queryClient.getQueryCache().findAll({
    queryKey: smithQueryKeys.ghPrs(viewerContextId, cwd),
  })) {
    const data = query.state.data
    if (query.queryKey[4] !== "list" || !Array.isArray(data)) continue
    const found = (data as Array<GhPrSummary>).find(
      (item) => item.number === number
    )
    if (found) return found
  }
  return undefined
}

export type ShownPr = GhPr & { partial?: boolean }

export function usePr({
  viewerContextId,
  cwd,
  number,
  enabled,
}: {
  viewerContextId: string
  cwd: string
  number: number
  enabled: boolean
}) {
  const get = useGet()
  const queryClient = useQueryClient()
  return useQuery<ShownPr>({
    queryKey: smithQueryKeys.ghPr(viewerContextId, cwd, number),
    queryFn: async () =>
      (
        await get<GhPrData>(
          viewerContextId,
          "/api/gh-pr",
          new URLSearchParams({ cwd, number: String(number) })
        )
      ).pr,
    enabled: Boolean(enabled && viewerContextId && cwd),
    staleTime: PRS_STALE_MS,
    placeholderData: () => {
      const summary = findListedPr(queryClient, viewerContextId, cwd, number)
      return summary
        ? {
            ...summary,
            partial: true,
            body: "",
            createdAt: "",
            mergeStateStatus: "",
            headRepositoryOwner: "",
            headRepository: "",
            isCrossRepository: false,
            additions: 0,
            deletions: 0,
            changedFiles: 0,
            reviews: [],
            comments: [],
            checkRuns: [],
            threads: [],
            files: [],
          }
        : undefined
    },
  })
}

export function usePrDiff({
  viewerContextId,
  cwd,
  number,
  enabled,
}: {
  viewerContextId: string
  cwd: string
  number: number
  enabled: boolean
}) {
  const get = useGet()
  return useQuery({
    queryKey: smithQueryKeys.ghPrDiff(viewerContextId, cwd, number),
    queryFn: () =>
      get<GhPrDiffData>(
        viewerContextId,
        "/api/gh-pr/diff",
        new URLSearchParams({ cwd, number: String(number) })
      ),
    enabled: Boolean(enabled && viewerContextId && cwd),
    staleTime: PRS_STALE_MS,
  })
}

export function checkLogQueryOptions({
  machineId,
  viewerContextId,
  cwd,
  number,
  check,
}: {
  machineId: string
  viewerContextId: string
  cwd: string
  number: number
  check: string
}) {
  return {
    queryKey: smithQueryKeys.ghPrCheckLog(viewerContextId, cwd, number, check),
    queryFn: async () =>
      (
        await fetchJson<GhPrCheckLogData>(
          buildRequestUrl(
            `/api/gh-pr/check-log?${new URLSearchParams({ cwd, number: String(number), check }).toString()}`,
            { machineId, contextId: viewerContextId }
          )
        )
      ).check,
    staleTime: Infinity,
    retry: false,
  }
}

export function useCheckLog({
  viewerContextId,
  cwd,
  number,
  check,
  enabled,
}: {
  viewerContextId: string
  cwd: string
  number: number
  check: string
  enabled: boolean
}) {
  const machineId = useMachineId()
  return useQuery({
    ...checkLogQueryOptions({ machineId, viewerContextId, cwd, number, check }),
    enabled: Boolean(enabled && viewerContextId && cwd && check),
  })
}

export function useBranchPrs({
  viewerContextId,
  cwd,
  branches,
  enabled,
}: {
  viewerContextId: string
  cwd: string
  branches: Array<string>
  enabled: boolean
}) {
  const get = useGet()
  const live = useMachineFeature("github-live")
  const key = [...new Set(branches)].sort().join(",")
  return useQuery({
    queryKey: smithQueryKeys.ghBranchPrs(viewerContextId, cwd, key),
    queryFn: async () =>
      (
        await get<GhBranchPrsData>(
          viewerContextId,
          "/api/gh-branch-prs",
          new URLSearchParams({ cwd, branches: key })
        )
      ).prs,
    enabled: Boolean(enabled && viewerContextId && cwd && key),
    staleTime: PRS_STALE_MS,
    refetchInterval: live ? BRANCH_PRS_LIVE_REFRESH_MS : BRANCH_PRS_REFRESH_MS,
    retry: false,
  })
}

export function useCurrentBranchPr({
  viewerContextId,
  cwd,
  worktreeBranch,
  enabled = true,
}: {
  viewerContextId: string
  cwd: string
  worktreeBranch?: string
  enabled?: boolean
}) {
  const machineId = useMachineId()
  const available = useMachineFeature("github-prs")
  const on = Boolean(enabled && available && viewerContextId && cwd)
  const statusBranch = useQuery({
    ...gitStatusQueryOptions({ machineId, viewerContextId, cwd }),
    enabled: on && !worktreeBranch,
    select: (data) => data.gitStatus?.branch ?? "",
    notifyOnChangeProps: ["data"],
  }).data
  const branch = worktreeBranch || statusBranch || ""
  const repoQuery = useGitHubRepo({
    viewerContextId,
    cwd,
    enabled: on && Boolean(branch),
  })
  const repo = repoQuery.data?.available === true ? repoQuery.data : undefined
  const prs = useBranchPrs({
    viewerContextId,
    cwd,
    branches: branch ? [branch] : [],
    enabled: on && Boolean(repo),
  })
  return {
    branch,
    repo,
    pr:
      repo && branch && prs.isSuccess ? (prs.data[branch] ?? null) : undefined,
  }
}

export function checksTitle(checks: GhCheckSummary) {
  const parts = [
    checks.failed ? `${checks.failed} failed` : "",
    checks.pending ? `${checks.pending} pending` : "",
    checks.passed ? `${checks.passed} passed` : "",
    checks.skipped ? `${checks.skipped} skipped` : "",
  ].filter(Boolean)
  return parts.length > 0 ? `Checks: ${parts.join(", ")}` : "No checks"
}

export type GitHubItem = { kind: "pr" | "issue"; number: number }
export type RequestedGitHubItem = GitHubItem & { at: number }

let pendingItem: (RequestedGitHubItem & { machineId: string }) | null = null
const OPEN_ITEM_TTL_MS = 10_000

export function openGitHubItem(
  machineId: string,
  { kind, number }: GitHubItem
) {
  pendingItem = { machineId, kind, number, at: Date.now() }
  emitSmithEvent("smith:open-sidebar-tab", { tab: "issues" })
  emitSmithEvent("smith:open-github-item", { machineId })
}

export function useGitHubItemRequests(
  onRequest: (item: RequestedGitHubItem) => void
) {
  const machineId = useMachineId()
  const take = React.useEffectEvent(() => {
    const pending = pendingItem
    if (!pending || pending.machineId !== machineId) return
    const { kind, number, at } = pending
    pendingItem = null
    if (Date.now() - at <= OPEN_ITEM_TTL_MS) onRequest({ kind, number, at })
  })
  React.useEffect(() => {
    take()
  }, [machineId])
  useSmithEvent("smith:open-github-item", (detail) => {
    if (detail.machineId === machineId) take()
  })
}
