import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"

import { errorText } from "@/features/smith/agent/shared"
import { buildRequestUrl, fetchJson } from "@/features/smith/app-shell-utils"
import { useMachineId } from "@/lib/smith/machine-context"
import { toast } from "@/lib/smith/toast"

export type AgentSettings = {
  /**
   * What new agents start with. Null: the machine has no model. It is in the
   * settings of Pi; a server without the feature `default-model` has none.
   */
  defaultModel: { provider: string; modelId: string } | null
  defaultThinkingLevel: string
  /** The thinking levels of the default model. */
  defaultThinkingLevels: Array<string>
  notifyTurnDone: boolean
  notifyNeedsInput: boolean
  /** Only on the hub: no push notifications while a computer is active. */
  silencePhoneAtComputer: boolean
  ntfyUrl: string
  publicUrl: string
  browserHeadless: boolean
  scratchSpillKb: number
  maxSubagents: number
  maxSubagentDepth: number
  worktreeCopy: Array<string>
  compactAtTokens: number
}

/** The settings of the shown machine, or of `machine` (the hub: "local"). */
export function useAgentSettings(viewerContextId: string, machine?: string) {
  const shownMachineId = useMachineId()
  const machineId = machine ?? shownMachineId
  const queryClient = useQueryClient()
  const queryKey = ["smith", "agent-settings", machineId, viewerContextId]
  const url = buildRequestUrl("/api/settings/agent", {
    machineId,
    contextId: viewerContextId,
  })
  const query = useQuery({
    queryKey,
    queryFn: () => fetchJson<AgentSettings & { ok: true }>(url),
  })
  const mutation = useMutation({
    mutationFn: (change: Partial<AgentSettings>) =>
      fetchJson<AgentSettings & { ok: true }>(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(change),
      }),
    onSuccess: (data) => queryClient.setQueryData(queryKey, data),
  })
  return {
    settings: query.data,
    save: (change: Partial<AgentSettings>) =>
      mutation.mutate(change, {
        onError: (error) => toast.error(errorText(error)),
      }),
    saveAsync: (change: Partial<AgentSettings>) => mutation.mutateAsync(change),
  }
}
