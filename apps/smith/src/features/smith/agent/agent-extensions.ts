import {
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query"

import { useSmithEvent } from "@/features/smith/agent/events"
import { buildRequestUrl, fetchJson } from "@/features/smith/app-shell-utils"
import { useToolRenderContext } from "@/features/smith/tool-renderers/registry"
import { useMachineId } from "@/lib/smith/machine-context"

/** One value for each agent state provider on the server. */
export type AgentExtensionState = Record<string, unknown>

type AgentExtensionsResponse = {
  ok: true
  agentId: string
  state: AgentExtensionState
}

export function agentExtensionsQueryKey(
  viewerContextId: string,
  agentId: string
) {
  return ["smith", "agent-extensions", viewerContextId, agentId] as const
}

const refreshing = new WeakMap<QueryClient, Set<string>>()

/**
 * Read the state of an agent again after a change. Many components show parts
 * of it and hear of the same change: together, they read it one time.
 */
export function refreshAgentExtensions(
  queryClient: QueryClient,
  viewerContextId: string,
  agentId: string
) {
  const queryKey = agentExtensionsQueryKey(viewerContextId, agentId)
  const id = JSON.stringify(queryKey)
  const waiting = refreshing.get(queryClient) ?? new Set<string>()
  refreshing.set(queryClient, waiting)
  if (waiting.has(id)) return
  waiting.add(id)
  queueMicrotask(() => {
    waiting.delete(id)
    void (async () => {
      // An invalidation does not start the first load again, so its answer
      // could be from before this change.
      const query = queryClient.getQueryState(queryKey)
      if (query?.fetchStatus === "fetching" && query.data === undefined)
        await queryClient.cancelQueries({ queryKey })
      await queryClient.invalidateQueries({ queryKey })
    })()
  })
}

/**
 * The agent state, read again when the server says it changed. With `select`,
 * the caller renders only when that part changes.
 */
export function useAgentExtensions<T = AgentExtensionState>(
  viewerContextId: string,
  agentId: string | undefined,
  enabled = true,
  select?: (state: AgentExtensionState) => T
) {
  const machineId = useMachineId()
  const queryClient = useQueryClient()
  useSmithEvent("smith:agent-extensions", (detail) => {
    if (!agentId || (detail.agentId !== agentId && detail.agentId !== "*"))
      return
    refreshAgentExtensions(queryClient, viewerContextId, agentId)
  })
  return useQuery({
    queryKey: agentExtensionsQueryKey(viewerContextId, agentId ?? ""),
    queryFn: async () => {
      const response = await fetchJson<AgentExtensionsResponse>(
        buildRequestUrl("/api/agent/extensions", {
          machineId,
          contextId: viewerContextId,
          agentId,
        })
      )
      return response.state
    },
    select,
    enabled: Boolean(enabled && viewerContextId && agentId),
    staleTime: 30_000,
  })
}

/** Whether the shown agent waits for an answer from the user. */
export function useWaitingForAnswer() {
  const { viewerContextId, agentId } = useToolRenderContext()
  const query = useAgentExtensions(viewerContextId, agentId)
  const questions = query.data?.questions
  return Array.isArray(questions) && questions.length > 0
}

/** Send a JSON request to an agent route. */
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
