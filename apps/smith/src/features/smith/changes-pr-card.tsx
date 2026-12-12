/**
 * The Create PR row at the top of the Changes tab, when the current branch
 * has no pull request (or only a closed one). An open or merged pull
 * request shows no card here: the GitHub tab and the header chip show it.
 * Nothing shows when the folder is not a GitHub repository, `gh` cannot
 * read it, or the server is older.
 */
import { useQuery } from "@tanstack/react-query"

import { CreatePrButton } from "@/features/smith/create-pr-dialog"
import { useGitHubLive } from "@/features/smith/github-live"
import { gitStatusQueryOptions } from "@/features/smith/right-sidebar-git-data"
import { useCurrentBranchPr } from "@/features/smith/right-sidebar-prs-data"
import { normalizeCwd } from "@/features/smith/right-sidebar-shared"
import { useMachineId } from "@/lib/smith/machine-context"

export function ChangesPrCard({
  viewerContextId,
  cwd,
  active,
}: {
  viewerContextId: string
  cwd: string
  active: boolean
}) {
  const machineId = useMachineId()
  const normalizedCwd = normalizeCwd(cwd)
  const current = useCurrentBranchPr({
    viewerContextId,
    cwd: normalizedCwd,
    enabled: active,
  })
  const { branch, repo } = current
  const summary = current.pr
  const ahead =
    useQuery({
      ...gitStatusQueryOptions({
        machineId,
        viewerContextId,
        cwd: normalizedCwd,
      }),
      enabled: Boolean(active && viewerContextId && normalizedCwd),
      select: (data) => data.gitStatus?.ahead ?? 0,
      notifyOnChangeProps: ["data"],
    }).data ?? 0
  // Live while the tab shows: an agent can create the pull request, and
  // the row then goes away.
  useGitHubLive({
    viewerContextId,
    cwd: normalizedCwd,
    enabled: Boolean(active && repo && branch),
  })

  if (!active || !repo || summary === undefined) return null
  if (summary && summary.state !== "CLOSED") return null
  return (
    <CreatePrButton
      viewerContextId={viewerContextId}
      cwd={normalizedCwd}
      active={active}
      branch={branch}
      ahead={ahead}
    />
  )
}
