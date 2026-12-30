import {
  useIsMutating,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query"

import { buildRequestUrl, fetchJson } from "@/features/smith/app-shell-utils"
import { copyRightSidebarTextToClipboard } from "@/features/smith/right-sidebar-git-data"
import { smithQueryKeys } from "@/features/smith/query-keys"
import { getErrorMessage } from "@/features/smith/right-sidebar-shared"
import type {
  GhIssue,
  GhIssueComment,
  GhIssueCommentResponse,
  GhIssueCreateResponse,
  GhIssueLabelsResponse,
  GhIssueStateResponse,
  GhIssueResponse,
  GhIssueSummary,
  GhIssuesResponse,
  GhLabel,
  GhLabelsResponse,
  GhRepo,
  GhRepoResponse,
} from "@/lib/smith/api"
import { useMachineId } from "@/lib/smith/machine-context"
import { queueMachineAction } from "@/lib/smith/machine"
import { toast } from "@/lib/smith/toast"

export type IssueState = "open" | "closed" | "all"
export type GhRepoData = Extract<GhRepoResponse, { ok: true }>
export type GhIssuesData = Extract<GhIssuesResponse, { ok: true }>
export type GhLabelsData = Extract<GhLabelsResponse, { ok: true }>
export type GhIssueData = Extract<GhIssueResponse, { ok: true }>
export type GhIssueCreateData = Extract<GhIssueCreateResponse, { ok: true }>
export type GhIssueStateData = Extract<GhIssueStateResponse, { ok: true }>
export type GhIssueCommentData = Extract<GhIssueCommentResponse, { ok: true }>
export type GhIssueLabelsData = Extract<GhIssueLabelsResponse, { ok: true }>
export type AvailableRepo = Extract<GhRepo, { available: true }>

const REPO_STALE_MS = 5 * 60_000
const ISSUES_STALE_MS = 30_000

export function useGitHubRepo({
  viewerContextId,
  cwd,
  enabled,
}: {
  viewerContextId: string
  cwd: string
  enabled: boolean
}) {
  const machineId = useMachineId()
  return useQuery({
    queryKey: smithQueryKeys.ghRepo(viewerContextId, cwd),
    queryFn: async () =>
      (
        await fetchJson<GhRepoData>(
          buildRequestUrl(`/api/gh-repo?cwd=${encodeURIComponent(cwd)}`, {
            machineId,
            contextId: viewerContextId,
          })
        )
      ).repo,
    enabled: Boolean(enabled && viewerContextId && cwd),
    staleTime: REPO_STALE_MS,
    retry: false,
  })
}

export function issueAgentPrompt(repo: AvailableRepo, issue: GhIssue) {
  const body = issue.body.trim()
  return [
    `Work on GitHub issue ${repo.nameWithOwner}#${issue.number}: ${issue.title}`,
    issue.url,
    body ? `\n${body}` : "",
    issue.comments.length > 0
      ? `\nThe issue has comments (${issue.comments.length}). Read them with \`gh issue view ${issue.number} --comments\`.`
      : "",
  ]
    .filter(Boolean)
    .join("\n")
}

export function issueReference(repo: AvailableRepo, issue: GhIssueSummary) {
  return `GitHub issue ${repo.nameWithOwner}#${issue.number}: ${issue.title} (${issue.url})`
}

export type ShownComment = GhIssueComment & { pending?: boolean }
export type CachedIssue = Omit<GhIssue, "comments"> & {
  comments: Array<ShownComment>
}
type QuerySnapshot = Array<[ReadonlyArray<unknown>, unknown]>

const SUMMARY_KEYS = [
  "number",
  "title",
  "state",
  "stateReason",
  "labels",
  "author",
  "commentCount",
  "createdAt",
  "updatedAt",
  "url",
] as const

function issueSummary(issue: GhIssueSummary): GhIssueSummary {
  const summary = {} as Record<string, unknown>
  for (const key of SUMMARY_KEYS) {
    if (issue[key] !== undefined) summary[key] = issue[key]
  }
  return summary as GhIssueSummary
}

const RECENT_WRITE_MS = 30_000
const recentWrites = new Map<
  string,
  Map<number, { summary: GhIssueSummary; until: number }>
>()

function writesKey(viewerContextId: string, cwd: string) {
  return `${viewerContextId}\0${cwd}`
}

function rememberWrite(key: string, summary: GhIssueSummary) {
  let writes = recentWrites.get(key)
  if (!writes) {
    writes = new Map()
    recentWrites.set(key, writes)
  }
  writes.set(summary.number, {
    summary,
    until: Date.now() + RECENT_WRITE_MS,
  })
}

function currentWrites(key: string) {
  const writes = recentWrites.get(key)
  if (!writes) return []
  const now = Date.now()
  for (const [number, write] of writes) {
    if (write.until <= now) writes.delete(number)
  }
  return [...writes.values()].map((write) => write.summary)
}

type ListFilter = { state: string; label: string; search: string }

function placeInList(
  list: Array<GhIssueSummary>,
  issue: GhIssueSummary,
  filter: ListFilter
) {
  const index = list.findIndex((item) => item.number === issue.number)
  if (filter.search) return index < 0 ? list : list.with(index, issue)
  const belongs =
    (filter.state === "all" || filter.state === issue.state.toLowerCase()) &&
    (!filter.label || issue.labels.some((item) => item.name === filter.label))
  if (!belongs) return index < 0 ? list : list.toSpliced(index, 1)
  if (index >= 0) return list.with(index, issue)
  const at = list.findIndex((item) => item.number < issue.number)
  return list.toSpliced(at < 0 ? list.length : at, 0, issue)
}

export function useIssueCache(viewerContextId: string, cwd: string) {
  const queryClient = useQueryClient()
  const prefix = smithQueryKeys.ghIssues(viewerContextId, cwd)
  const queries = () =>
    queryClient.getQueryCache().findAll({ queryKey: prefix })

  const find = (number: number): GhIssueSummary | undefined => {
    const detail = queryClient.getQueryData<CachedIssue>(
      smithQueryKeys.ghIssue(viewerContextId, cwd, number)
    )
    if (detail) return detail
    for (const query of queries()) {
      const data = query.state.data
      if (!Array.isArray(data)) continue
      const found = (data as Array<GhIssueSummary>).find(
        (item) => item.number === number
      )
      if (found) return found
    }
    return undefined
  }

  const apply = (
    issue: GhIssueSummary & Partial<Omit<CachedIssue, keyof GhIssueSummary>>
  ) => {
    queryClient.setQueryData<CachedIssue>(
      smithQueryKeys.ghIssue(viewerContextId, cwd, issue.number),
      (current) =>
        current
          ? {
              ...current,
              ...issue,
              comments: issue.comments ?? current.comments,
            }
          : issue.body !== undefined
            ? {
                body: "",
                assignees: [],
                ...issue,
                comments: issue.comments ?? [],
              }
            : undefined
    )
    const summary = issueSummary(issue)
    rememberWrite(writesKey(viewerContextId, cwd), summary)
    for (const query of queries()) {
      const key = query.queryKey
      if (key[4] !== "list" || !Array.isArray(query.state.data)) continue
      const [state, label, search] = key.slice(5) as [string, string, string]
      const list = query.state.data as Array<GhIssueSummary>
      const next = placeInList(list, summary, { state, label, search })
      if (next !== list) queryClient.setQueryData(key, next)
    }
  }

  const changeComments = (
    number: number,
    change: (comments: Array<ShownComment>) => Array<ShownComment>
  ) => {
    queryClient.setQueryData<CachedIssue>(
      smithQueryKeys.ghIssue(viewerContextId, cwd, number),
      (current) =>
        current ? { ...current, comments: change(current.comments) } : current
    )
  }

  const begin = async (): Promise<QuerySnapshot> => {
    await queryClient.cancelQueries({ queryKey: prefix })
    return queryClient.getQueriesData({ queryKey: prefix })
  }
  const rollBack = (snapshot: QuerySnapshot | undefined) => {
    recentWrites.delete(writesKey(viewerContextId, cwd))
    for (const [key, data] of snapshot ?? [])
      queryClient.setQueryData(key, data)
  }

  return { find, apply, changeComments, begin, rollBack }
}

export function useIssueMutations({
  viewerContextId,
  cwd,
  viewerLogin,
}: {
  viewerContextId: string
  cwd: string
  viewerLogin: string
}) {
  const machineId = useMachineId()
  const queryClient = useQueryClient()
  const cache = useIssueCache(viewerContextId, cwd)
  const prefix = smithQueryKeys.ghIssues(viewerContextId, cwd)
  const mutationKey = ["smith", "gh-issue-write", viewerContextId, cwd]
  const scope = { id: `gh-issue-write:${viewerContextId}:${cwd}` }
  const post = <T>(path: string, body: Record<string, unknown>) =>
    fetchJson<T>(
      buildRequestUrl(path, { machineId, contextId: viewerContextId }),
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ cwd, ...body }),
      }
    )
  const onSettled = () => {
    if (queryClient.isMutating({ mutationKey }) > 1) return
    void queryClient.invalidateQueries({
      queryKey: prefix,
      predicate: (query) => query.queryKey[4] === "list",
    })
    void queryClient.invalidateQueries({
      queryKey: smithQueryKeys.ghRepo(viewerContextId, cwd),
    })
  }
  const onError = (
    error: unknown,
    _input: unknown,
    snapshot: QuerySnapshot | undefined
  ) => {
    cache.rollBack(snapshot)
    void queryClient.invalidateQueries({ queryKey: prefix })
    toast.error(getErrorMessage(error, "The GitHub request failed"))
  }

  return {
    create: useMutation({
      mutationKey,
      scope,
      mutationFn: (input: {
        title: string
        body: string
        labels: Array<string>
      }) => post<GhIssueCreateData>("/api/gh-issue/create", input),
      onSuccess: (data) => cache.apply({ ...data.issue, comments: [] }),
      onSettled,
      onError: (error) => onError(error, undefined, undefined),
    }),
    comment: useMutation({
      mutationKey,
      scope,
      mutationFn: (input: {
        number: number
        body: string
        pendingId: string
      }) =>
        post<GhIssueCommentData>("/api/gh-issue/comment", {
          number: input.number,
          body: input.body,
        }),
      onMutate: async (input) => {
        const snapshot = await cache.begin()
        const issue = cache.find(input.number)
        if (issue)
          cache.apply({ ...issue, commentCount: issue.commentCount + 1 })
        cache.changeComments(input.number, (comments) => [
          ...comments,
          {
            id: input.pendingId,
            author: viewerLogin,
            body: input.body,
            createdAt: new Date().toISOString(),
            url: "",
            pending: true,
          },
        ])
        return snapshot
      },
      onSuccess: (data, input) =>
        cache.changeComments(input.number, (comments) =>
          comments.map((item) =>
            item.id === input.pendingId ? data.comment : item
          )
        ),
      onSettled,
      onError,
    }),
    setState: useMutation({
      mutationKey,
      scope,
      mutationFn: (input: {
        number: number
        state: "open" | "closed"
        reason?: "completed" | "not planned"
      }) => post<GhIssueStateData>("/api/gh-issue/state", input),
      onMutate: async (input) => {
        const snapshot = await cache.begin()
        const issue = cache.find(input.number)
        if (issue) {
          cache.apply({
            ...issue,
            state: input.state === "open" ? "OPEN" : "CLOSED",
            stateReason:
              input.state === "open"
                ? "REOPENED"
                : input.reason === "not planned"
                  ? "NOT_PLANNED"
                  : "COMPLETED",
          })
        }
        return snapshot
      },
      onSuccess: (data, input) => {
        const issue = cache.find(input.number) ?? data.issue
        cache.apply({
          ...issue,
          state: data.issue.state,
          stateReason: data.issue.stateReason,
          updatedAt: data.issue.updatedAt,
        })
      },
      onSettled,
      onError,
    }),
    editLabels: useMutation({
      mutationKey,
      scope,
      mutationFn: (input: {
        number: number
        add: Array<GhLabel>
        remove: Array<string>
      }) =>
        post<GhIssueLabelsData>("/api/gh-issue/labels", {
          number: input.number,
          addLabels: input.add.map((label) => label.name),
          removeLabels: input.remove,
        }),
      onMutate: async (input) => {
        const snapshot = await cache.begin()
        const issue = cache.find(input.number)
        if (issue) {
          const names = new Set([
            ...input.remove,
            ...input.add.map((label) => label.name),
          ])
          cache.apply({
            ...issue,
            labels: [
              ...issue.labels.filter((label) => !names.has(label.name)),
              ...input.add,
            ].sort((a, b) => a.name.localeCompare(b.name)),
          })
        }
        return snapshot
      },
      onSuccess: (data, input) => {
        const issue = cache.find(input.number)
        if (
          issue &&
          data.labels &&
          queryClient.isMutating({ mutationKey }) <= 1
        )
          cache.apply({ ...issue, labels: data.labels })
      },
      onSettled,
      onError,
    }),
  }
}

export function useGitHubLabels(
  viewerContextId: string,
  cwd: string,
  enabled: boolean
) {
  const machineId = useMachineId()
  return useQuery({
    queryKey: smithQueryKeys.ghLabels(viewerContextId, cwd),
    queryFn: async () =>
      (
        await fetchJson<GhLabelsData>(
          buildRequestUrl(`/api/gh-labels?cwd=${encodeURIComponent(cwd)}`, {
            machineId,
            contextId: viewerContextId,
          })
        )
      ).labels,
    enabled: Boolean(enabled && viewerContextId && cwd),
    staleTime: REPO_STALE_MS,
  })
}

export function issueQueryOptions({
  machineId,
  viewerContextId,
  cwd,
  number,
}: {
  machineId: string
  viewerContextId: string
  cwd: string
  number: number
}) {
  return {
    queryKey: smithQueryKeys.ghIssue(viewerContextId, cwd, number),
    queryFn: async (): Promise<CachedIssue> => {
      const { issue } = await fetchJson<GhIssueData>(
        buildRequestUrl(
          `/api/gh-issue?cwd=${encodeURIComponent(cwd)}&number=${number}`,
          { machineId, contextId: viewerContextId }
        )
      )
      const write = currentWrites(writesKey(viewerContextId, cwd)).find(
        (item) => item.number === number
      )
      return write
        ? {
            ...issue,
            state: write.state,
            stateReason: write.stateReason,
            labels: write.labels,
          }
        : issue
    },
    staleTime: ISSUES_STALE_MS,
  }
}

export function useIssueActions({
  viewerContextId,
  cwd,
  repo,
  labels,
  mutations,
}: {
  viewerContextId: string
  cwd: string
  repo: AvailableRepo | undefined
  labels: Array<GhLabel>
  mutations: ReturnType<typeof useIssueMutations>
}) {
  const machineId = useMachineId()
  const queryClient = useQueryClient()
  const name = repo?.nameWithOwner ?? ""
  const copy = async (text: string, what: string) => {
    try {
      await copyRightSidebarTextToClipboard(text)
      toast.success(`Copied the ${what}`)
    } catch (error) {
      toast.error(getErrorMessage(error, `Could not copy the ${what}`))
    }
  }
  return {
    startAgent: async (issue: GhIssueSummary) => {
      if (!repo) return
      let full: CachedIssue
      try {
        full = await queryClient.fetchQuery(
          issueQueryOptions({
            machineId,
            viewerContextId,
            cwd,
            number: issue.number,
          })
        )
      } catch (error) {
        toast.error(getErrorMessage(error, "Failed to load the issue"))
        return
      }
      queueMachineAction(machineId, {
        type: "new-agent",
        project: cwd,
        draft: { text: issueAgentPrompt(repo, full), images: [] },
      })
    },
    addToPrompt: (issue: GhIssueSummary) => {
      if (!repo) return
      queueMachineAction(machineId, {
        type: "insert-prompt",
        text: issueReference(repo, issue),
      })
    },
    close: (number: number, reason: "completed" | "not planned") =>
      mutations.setState.mutate({ number, state: "closed", reason }),
    reopen: (number: number) =>
      mutations.setState.mutate({ number, state: "open" }),
    toggleLabel: (issue: GhIssueSummary, name: string) => {
      const has = issue.labels.some((label) => label.name === name)
      const added = labels.find((label) => label.name === name)
      mutations.editLabels.mutate({
        number: issue.number,
        add: has || !added ? [] : [added],
        remove: has ? [name] : [],
      })
    },
    copyLink: (issue: GhIssueSummary) => void copy(issue.url, "link"),
    copyReference: (issue: GhIssueSummary) =>
      void copy(`${name}#${issue.number}`, "reference"),
  }
}

export type IssueActions = ReturnType<typeof useIssueActions>

export function useIssueList({
  viewerContextId,
  cwd,
  state,
  label,
  search,
  enabled,
}: {
  viewerContextId: string
  cwd: string
  state: IssueState
  label: string
  search: string
  enabled: boolean
}) {
  const machineId = useMachineId()
  return useQuery({
    queryKey: smithQueryKeys.ghIssueList(
      viewerContextId,
      cwd,
      state,
      label,
      search
    ),
    queryFn: async () => {
      const params = new URLSearchParams({ cwd, state })
      if (label) params.set("label", label)
      if (search) params.set("search", search)
      const { issues } = await fetchJson<GhIssuesData>(
        buildRequestUrl(`/api/gh-issues?${params.toString()}`, {
          machineId,
          contextId: viewerContextId,
        })
      )
      return currentWrites(writesKey(viewerContextId, cwd)).reduce(
        (list, issue) => placeInList(list, issue, { state, label, search }),
        issues
      )
    },
    enabled: Boolean(enabled && viewerContextId && cwd),
    staleTime: ISSUES_STALE_MS,
    placeholderData: (previous) => previous,
  })
}

export function useIssue({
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
  const machineId = useMachineId()
  const cache = useIssueCache(viewerContextId, cwd)
  return useQuery<CachedIssue>({
    ...issueQueryOptions({ machineId, viewerContextId, cwd, number }),
    enabled: Boolean(enabled && viewerContextId && cwd),
    placeholderData: () => {
      const summary = cache.find(number)
      return summary
        ? { ...summary, body: "", assignees: [], comments: [] }
        : undefined
    },
  })
}

export function useIssueSaving(viewerContextId: string, cwd: string) {
  return (
    useIsMutating({
      mutationKey: ["smith", "gh-issue-write", viewerContextId, cwd],
    }) > 0
  )
}
