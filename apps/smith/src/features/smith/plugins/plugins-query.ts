import { queryOptions, useQuery, type QueryClient } from "@tanstack/react-query"

import { emitSmithEvent } from "@/features/smith/agent/events"
import { buildRequestUrl, fetchJson } from "@/features/smith/app-shell-utils"
import {
  externalTabId,
  newPlugins,
  tabPluginsOf,
  type PluginInfo,
  type PluginsResponse,
} from "@/features/smith/plugins/external-plugins"
import { useMachineId } from "@/lib/smith/machine-context"
import { toast } from "@/lib/smith/toast"

type Target = { machineId: string; viewerContextId: string }

export function pluginsQueryOptions({ machineId, viewerContextId }: Target) {
  return queryOptions({
    queryKey: ["smith", "plugins", machineId] as const,
    queryFn: () =>
      fetchJson<PluginsResponse>(
        buildRequestUrl("/api/plugins", {
          machineId,
          contextId: viewerContextId,
        })
      ),
    staleTime: 30_000,
  })
}

export function readTabPlugins(queryClient: QueryClient, target: Target) {
  return tabPluginsOf(
    queryClient.getQueryData(pluginsQueryOptions(target).queryKey)
  )
}

export function useTabPlugins(viewerContextId: string) {
  const machineId = useMachineId()
  const { data } = useQuery({
    ...pluginsQueryOptions({ machineId, viewerContextId }),
    enabled: viewerContextId !== "",
  })
  return tabPluginsOf(data)
}

export async function changePlugin(
  queryClient: QueryClient,
  target: Target,
  path: string,
  body: Record<string, unknown>
) {
  const data = await fetchJson<PluginsResponse>(
    buildRequestUrl(`/api/plugins/${path}`, {
      machineId: target.machineId,
      contextId: target.viewerContextId,
    }),
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }
  )
  queryClient.setQueryData(pluginsQueryOptions(target).queryKey, data)
  return data
}

export async function turnPlugin(
  queryClient: QueryClient,
  target: Target,
  { id }: Pick<PluginInfo, "id">,
  enabled: boolean
) {
  const data = await changePlugin(queryClient, target, `${id}/enabled`, {
    enabled,
  })
  if (enabled && tabPluginsOf(data).some((plugin) => plugin.id === id))
    emitSmithEvent("smith:open-sidebar-tab", { tab: externalTabId(id) })
  return data
}

export async function handlePluginsChanged(
  queryClient: QueryClient,
  target: Target
) {
  const options = pluginsQueryOptions(target)
  const before = queryClient.getQueryData(options.queryKey)
  const after = await queryClient.fetchQuery({ ...options, staleTime: 0 })
  if (document.visibilityState !== "visible") return
  for (const plugin of newPlugins(before, after))
    toast(`New plugin: ${plugin.title}`, {
      id: `new-plugin-${target.machineId}-${plugin.id}`,
      duration: 20_000,
      action: {
        label: "Turn on",
        onClick: () => {
          turnPlugin(queryClient, target, plugin, true).catch(
            (error: unknown) => {
              toast.error(
                error instanceof Error ? error.message : String(error)
              )
            }
          )
        },
      },
    })
}
