import { errorText } from "@/features/smith/agent/shared"
import { postAgentJson } from "@/features/smith/agent/agent-extensions"
import { toast } from "@/lib/smith/toast"

function stop(
  path: string,
  body: Record<string, unknown>,
  { machineId, viewerContextId, agentId }: WorkOwner
) {
  void postAgentJson(machineId, viewerContextId, agentId, path, body).catch(
    (error: unknown) => toast.error(errorText(error))
  )
}

export type WorkOwner = {
  machineId: string
  viewerContextId: string
  agentId: string
}

export function stopAgent(owner: WorkOwner) {
  stop("/api/abort", {}, owner)
}

export function stopJob(owner: WorkOwner, jobId: string) {
  stop("/api/agent/job/stop", { jobId }, owner)
}
