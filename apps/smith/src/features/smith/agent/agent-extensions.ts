import { useQuery, type QueryClient } from "@tanstack/react-query"

import { buildRequestUrl, fetchJson } from "@/features/smith/app-shell-utils"
import { useToolRenderContext } from "@/features/smith/tool-renderers/registry"
import { useMachineId } from "@/lib/smith/machine-context"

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

const EVERY_AGENT = "*"

const refreshing = new WeakMap<QueryClient, Set<string>>()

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
  const waiting = refreshing.get(queryClient) ?? new Set<string>()
  refreshing.set(queryClient, waiting)
  if (waiting.has(id)) return
  waiting.add(id)
  queueMicrotask(() => {
    waiting.delete(id)
    void (async () => {
      const query = queryClient.getQueryState(queryKey)
      if (query?.fetchStatus === "fetching" && query.data === undefined)
        await queryClient.cancelQueries({ queryKey })
      await queryClient.invalidateQueries({ queryKey })
    })()
  })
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
