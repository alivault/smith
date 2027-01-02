import type { OverviewNode } from "@/features/smith/overview/overview-forest"
import { openMachine } from "@/lib/smith/machine"

export function openOverviewNode({ machineId, agentId, jobId }: OverviewNode) {
  openMachine(machineId, {
    agentId,
    ...(jobId ? { action: { type: "open-job-terminal", jobId } } : {}),
  })
}
