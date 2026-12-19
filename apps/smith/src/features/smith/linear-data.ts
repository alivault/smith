/**
 * The data of the Linear integration: the hub's routes
 * (`server/src/services/linear-routes.ts`) as queries. Linear is hub data:
 * every request goes to the hub, whatever machine the page shows.
 */
import { useQuery } from "@tanstack/react-query"

import { buildHubRequestUrl, fetchJson } from "@/features/smith/app-shell-utils"

export type LinearState = {
  id: string
  name: string
  type: string
  color: string
}

export type LinearPerson = { id: string; name: string }

export type LinearIssueSummary = {
  id: string
  identifier: string
  title: string
  url: string
  branchName: string
  priority: number
  priorityLabel: string
  updatedAt: string
  state: LinearState | null
  team: { id: string; key: string; name: string } | null
  project: { id: string; name: string } | null
  assignee: LinearPerson | null
  delegate: LinearPerson | null
  labels: Array<{ name: string; color: string }>
}

export type LinearIssue = LinearIssueSummary & {
  description: string
  comments: Array<{
    id: string
    body: string
    author: string
    createdAt: string
    url: string
  }>
}

export type LinearMapping = {
  kind: "team" | "project"
  id: string
  name: string
  machineId: string
  cwd: string
}

export type LinearStatus = {
  ok: true
  configured: boolean
  connected: boolean
  clientId: string
  clientSecretSet: boolean
  redirectUrl: string
  workspace?: { id: string; name: string; urlKey: string }
  appUser?: { id: string; name: string }
  me?: { id: string; name: string }
  mappings: Array<LinearMapping>
  webhook: {
    secretSet: boolean
    port: number
    funnelPort: number
    funnelPorts: Array<number>
    tailscaleName: string
    url: string
    funnelCommand: string
    funnelOffCommand: string
    listener?: {
      listening: boolean
      port: number
      error?: string
      lastEventAt?: number
      lastRejected?: { at: number; reason: string }
    }
  }
}

export type LinearDirectory = {
  ok: true
  teams: Array<{ id: string; key: string; name: string }>
  projects: Array<{ id: string; name: string; teamIds: Array<string> }>
  users: Array<LinearPerson>
}

export const linearKeys = {
  all: ["smith", "linear"] as const,
  status: () => [...linearKeys.all, "status"] as const,
  directory: () => [...linearKeys.all, "directory"] as const,
  issues: (filters: LinearIssueFilters) =>
    [...linearKeys.all, "issues", filters] as const,
  issue: (id: string) => [...linearKeys.all, "issue", id] as const,
  card: (id: string) => [...linearKeys.all, "card", id] as const,
}

export function linearUrl(
  path: string,
  viewerContextId: string,
  searchParams?: Record<string, string>
) {
  return buildHubRequestUrl(`/api/linear/${path}`, {
    contextId: viewerContextId,
    ...(searchParams ? { searchParams } : {}),
  })
}

export function postLinear<T>(
  path: string,
  viewerContextId: string,
  body: unknown
) {
  return fetchJson<T>(linearUrl(path, viewerContextId), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })
}

export function useLinearStatus(
  viewerContextId: string,
  options: { refetchInterval?: number | false } = {}
) {
  return useQuery({
    queryKey: linearKeys.status(),
    queryFn: () =>
      fetchJson<LinearStatus>(linearUrl("status", viewerContextId)),
    staleTime: 30_000,
    refetchInterval: options.refetchInterval ?? false,
  })
}

export function useLinearDirectory(viewerContextId: string, enabled: boolean) {
  return useQuery({
    queryKey: linearKeys.directory(),
    queryFn: () =>
      fetchJson<LinearDirectory>(linearUrl("directory", viewerContextId)),
    enabled,
    staleTime: 5 * 60_000,
    retry: false,
  })
}

export type LinearIssueFilters = {
  scope: "mine" | "assigned" | "delegated" | "all"
  team: string
  state: string
  q: string
}

export function useLinearIssues(
  viewerContextId: string,
  filters: LinearIssueFilters,
  enabled: boolean
) {
  return useQuery({
    queryKey: linearKeys.issues(filters),
    queryFn: async () =>
      (
        await fetchJson<{ ok: true; issues: Array<LinearIssueSummary> }>(
          linearUrl("issues", viewerContextId, {
            scope: filters.scope,
            ...(filters.team ? { team: filters.team } : {}),
            ...(filters.state ? { state: filters.state } : {}),
            ...(filters.q.trim() ? { q: filters.q.trim() } : {}),
          })
        )
      ).issues,
    enabled,
    staleTime: 30_000,
    retry: false,
    placeholderData: (previous) => previous,
  })
}

export function useLinearIssue(
  viewerContextId: string,
  id: string,
  enabled: boolean
) {
  return useQuery({
    queryKey: linearKeys.issue(id),
    queryFn: () =>
      fetchJson<{ ok: true; issue: LinearIssue; mapping?: LinearMapping }>(
        linearUrl("issue", viewerContextId, { id })
      ),
    enabled: enabled && Boolean(id),
    staleTime: 30_000,
    retry: false,
  })
}

/** The statuses that the filter offers, by Linear's state types. */
export const LINEAR_STATE_FILTERS = [
  { value: "open", label: "Open" },
  { value: "", label: "Any status" },
  { value: "triage", label: "Triage" },
  { value: "backlog", label: "Backlog" },
  { value: "unstarted", label: "Todo" },
  { value: "started", label: "In progress" },
  { value: "completed", label: "Done" },
  { value: "canceled", label: "Canceled" },
] as const

/** The prompt text of a Start agent; the hub adds the issue itself. */
export function startAgentLabel(mapping: LinearMapping | undefined) {
  return mapping ? `Start agent in ${shortPath(mapping.cwd)}` : "Start agent"
}

export function shortPath(path: string) {
  const parts = path.split("/").filter(Boolean)
  return parts.at(-1) ?? path
}
