import { fetchJson } from "@/features/smith/app-shell-utils"
import type { AgentListEntry } from "@/lib/smith/api"
import { machineApiUrl } from "@/lib/smith/machine"
import { toast } from "@/lib/smith/toast"

export async function makeMainAgent(machineId: string, entry: AgentListEntry) {
  try {
    await fetchJson(machineApiUrl(machineId, "/api/agent/main"), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: entry.path }),
    })
  } catch (error) {
    toast.error("Could not make it the main agent", {
      description: error instanceof Error ? error.message : undefined,
    })
    return false
  }
  toast.success(`${entry.title} is the main agent now`)
  return true
}

export function withMainAgent<Index extends { agents: Array<AgentListEntry> }>(
  indexes: Record<string, Index>,
  path: string
): Record<string, Index> {
  const found = Object.entries(indexes).find(([, { agents }]) =>
    agents.some((entry) => entry.path === path)
  )
  if (!found) return indexes
  const [project, index] = found
  return {
    ...indexes,
    [project]: {
      ...index,
      agents: index.agents.map(({ main: _main, ...entry }) =>
        entry.path === path ? { ...entry, main: true } : entry
      ),
    },
  }
}
