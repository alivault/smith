import { copyTextToClipboard } from "@/features/smith/markdown-renderer"
import { toast } from "@/lib/smith/toast"

/** Copy an agent's ID (for example `s168777`), as agents use it in tools. */
export async function copyAgentId(agentId: string) {
  try {
    await copyTextToClipboard(agentId)
    toast.success(`Copied ${agentId}`)
  } catch {
    toast.error("Could not copy the agent ID")
  }
}

/** Copy the git branch of an agent's own worktree. */
export async function copyBranchName(branch: string) {
  try {
    await copyTextToClipboard(branch)
    toast.success(`Copied ${branch}`)
  } catch {
    toast.error("Could not copy the branch name")
  }
}
