import type { OverviewNode } from "@/features/smith/overview/overview-forest"
import { openMachine } from "@/lib/smith/machine"

export function openOverviewNode({
  kind,
  machineId,
  agentId,
  jobId,
  project,
}: OverviewNode) {
  if (kind === "draft") {
    openMachine(machineId, { action: { type: "new-agent", project } })
    return
  }
  openMachine(machineId, {
    agentId,
    ...(jobId ? { action: { type: "open-job-terminal", jobId } } : {}),
  })
}
