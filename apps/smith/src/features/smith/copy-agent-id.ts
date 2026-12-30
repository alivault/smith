import { copyTextToClipboard } from "@/features/smith/markdown-renderer"
import { toast } from "@/lib/smith/toast"

export async function copyAgentId(agentId: string) {
  try {
    await copyTextToClipboard(agentId)
    toast.success(`Copied ${agentId}`)
  } catch {
    toast.error("Could not copy the agent ID")
  }
}

export async function copyBranchName(branch: string) {
  try {
    await copyTextToClipboard(branch)
    toast.success(`Copied ${branch}`)
  } catch {
    toast.error("Could not copy the branch name")
  }
}
