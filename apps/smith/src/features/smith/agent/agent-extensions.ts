import { useQuery, type QueryClient } from "@tanstack/react-query"

import { buildRequestUrl, fetchJson } from "@/features/smith/app-shell-utils"
import { useToolRenderContext } from "@/features/smith/tool-renderers/registry"
import {
  applyListUpdate,
  type ListUpdate,
  type TrackedAgents,
} from "@/lib/smith/list-changes"
import { useMachineId } from "@/lib/smith/machine-context"

export type AgentExtensionState = Record<string, unknown>

type AgentExtensionsResponse = {
  ok: true
  agentId: string
  state: AgentExtensionState
  lists?: { subagents: ListUpdate<{ id: string }> }
}

function trackedSubagents(
  state: AgentExtensionState | undefined
): TrackedAgents<{ id: string }> | undefined {
  return typeof state?.subagentsCursor === "string"
    ? {
        cursor: state.subagentsCursor,
        agents: (state.subagents ?? []) as Array<{ id: string }>,
      }
    : undefined
}

export function withSubagents(
  { state, lists }: Pick<AgentExtensionsResponse, "state" | "lists">,
  previous: AgentExtensionState | undefined
): AgentExtensionState {
  if (!lists) return state
  const { cursor, agents } = applyListUpdate(
    trackedSubagents(previous),
    lists.subagents
  )
  return {
    ...state,
    subagentsCursor: cursor,
    ...(agents.length > 0 ? { subagents: agents } : {}),
  }
}

export function agentExtensionsQueryKey(
  viewerContextId: string,
  agentId: string
) {
  return ["smith", "agent-extensions", viewerContextId, agentId] as const
}

const EVERY_AGENT = "*"

type Refreshes = {
  waiting: Set<string>
  running: Map<string, Promise<void>>
}

const refreshes = new WeakMap<QueryClient, Refreshes>()

function refreshesOf(queryClient: QueryClient) {
  const known = refreshes.get(queryClient)
  if (known) return known
  const created: Refreshes = { waiting: new Set(), running: new Map() }
  refreshes.set(queryClient, created)
  return created
}

export function refreshAgentExtensions(
  queryClient: QueryClient,
  viewerContextId: string,
  agentId: string
) {
  const queryKey =
    agentId === EVERY_AGENT
      ? ["smith", "agent-extensions", viewerContextId]
      : agentExtensionsQueryKey(viewerContextId, agentId)
  const id = JSON.stringify(queryKey)
  const { waiting, running } = refreshesOf(queryClient)
  if (waiting.has(id)) return
  waiting.add(id)
  const refresh = (running.get(id) ?? Promise.resolve())
    .then(async () => {
      waiting.delete(id)
      const query = queryClient.getQueryState(queryKey)
      if (query?.fetchStatus === "fetching" && query.data === undefined)
        await queryClient.cancelQueries({ queryKey })
      await queryClient.invalidateQueries({ queryKey })
    })
    .finally(() => {
      if (running.get(id) === refresh) running.delete(id)
    })
  running.set(id, refresh)
}

export function useAgentExtensions<T = AgentExtensionState>(
  viewerContextId: string,
  agentId: string | undefined,
  enabled = true,
  select?: (state: AgentExtensionState) => T
) {
  const machineId = useMachineId()
  return useQuery({
    queryKey: agentExtensionsQueryKey(viewerContextId, agentId ?? ""),
    queryFn: async ({ client, queryKey }) => {
      const previous = () => client.getQueryData<AgentExtensionState>(queryKey)
      const response = await fetchJson<AgentExtensionsResponse>(
        buildRequestUrl("/api/agent/extensions", {
          machineId,
          contextId: viewerContextId,
          agentId,
          searchParams: { since: trackedSubagents(previous())?.cursor ?? "" },
        })
      )
      return withSubagents(response, previous())
    },
    select,
    enabled: Boolean(enabled && viewerContextId && agentId),
    staleTime: 30_000,
  })
}

export function useWaitingForAnswer() {
  const { viewerContextId, agentId } = useToolRenderContext()
  const query = useAgentExtensions(viewerContextId, agentId)
  const questions = query.data?.questions
  return Array.isArray(questions) && questions.length > 0
}

export function postAgentJson<T>(
  machineId: string,
  viewerContextId: string,
  agentId: string | undefined,
  path: string,
  body: Record<string, unknown>
) {
  return fetchJson<T>(
    buildRequestUrl(path, { machineId, contextId: viewerContextId, agentId }),
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }
  )
}
