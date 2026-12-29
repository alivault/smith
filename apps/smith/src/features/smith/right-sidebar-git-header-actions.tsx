import * as React from "react"
import { useQuery } from "@tanstack/react-query"

import { TitleTooltip } from "@/components/ui/tooltip"
import {
  formatHeaderGitStatusText,
  getGitChangedFileCount,
  gitStatusQueryOptions,
  selectGitStatusSummary,
} from "@/features/smith/right-sidebar-git-data"
import {
  useGitAvailable,
  useMachineReadOnly,
} from "@/features/smith/machine-store"
import {
  GIT_CHANGES_TAB,
  GIT_HISTORY_TAB,
} from "@/features/smith/plugins/git-tabs"
import { normalizeCwd } from "@/features/smith/right-sidebar-shared"
import type { RightSidebarPluginTabId } from "@/features/smith/right-sidebar-types"
import { preloadableLazy } from "@/lib/preloadable-lazy"
import { useMachineId } from "@/lib/smith/machine-context"

const branchDialog = preloadableLazy(async () => {
  const module =
    await import("@/features/smith/right-sidebar-git-branch-dialog")
  return module.GitBranchDialog
})

function useGitChangedFileCount(viewerContextId: string, cwd?: string) {
  const machineId = useMachineId()
  const normalizedCwd = normalizeCwd(cwd)
  const statusQuery = useQuery({
    ...gitStatusQueryOptions({
      machineId,
      viewerContextId,
      cwd: normalizedCwd,
    }),
    enabled: Boolean(viewerContextId && normalizedCwd),
    select: (data) =>
      data.gitStatus === null ? null : getGitChangedFileCount(data.gitStatus),
    notifyOnChangeProps: ["data"],
  })
  // null: not a git repository. undefined: the status is not loaded yet.
  return statusQuery.data
}

function GitChangedFileCountBadge({
  count,
}: {
  count: number | null | undefined
}) {
  if (!count) return null
  const label = plural(count, "changed file")
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className="ml-1.5 text-xs font-normal text-muted-foreground tabular-nums"
    >
      {count}
    </span>
  )
}

/** The number of changed files, shown after the label of the Changes tab. */
export function GitChangesTabCount({
  viewerContextId,
  cwd,
}: {
  viewerContextId: string
  cwd?: string
}) {
  const count = useGitChangedFileCount(viewerContextId, cwd)
  return <GitChangedFileCountBadge count={count} />
}

const headerGitLinkClassName =
  "rounded-sm underline-offset-2 outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring/50"

function plural(count: number, word: string) {
  return `${count} ${word}${count === 1 ? "" : "s"}`
}

/**
 * The branch and the git state of the header, for example
 * "main · 4 changes · ↑2 ↓1". The branch opens the branch switcher of the
 * Changes tab, the changes open that tab, and the commits ahead and behind open the History tab. Without the Git plugin, it
 * is only the branch.
 */
export function HeaderGitStatusText({
  viewerContextId,
  cwd,
  className,
  onOpenTab,
}: {
  viewerContextId: string
  cwd?: string
  className?: string
  onOpenTab: (tab: RightSidebarPluginTabId) => void
}) {
  const machineId = useMachineId()
  const gitAvailable = useGitAvailable()
  const readOnly = useMachineReadOnly()
  const [switcher, setSwitcher] = React.useState({ used: false, open: false })
  const normalizedCwd = normalizeCwd(cwd)
  const statusQuery = useQuery({
    ...gitStatusQueryOptions({
      machineId,
      viewerContextId,
      cwd: normalizedCwd,
    }),
    enabled: Boolean(viewerContextId && normalizedCwd),
    select: selectGitStatusSummary,
    notifyOnChangeProps: ["data"],
  })
  const gitStatus = statusQuery.data
  if (!gitStatus) return null
  const label = gitStatus.label || formatHeaderGitStatusText(gitStatus)
  if (!label) return null
  const changed = gitAvailable ? gitStatus.changedFileCount : 0
  const { ahead, behind } = gitAvailable ? gitStatus : { ahead: 0, behind: 0 }
  const commitsTitle = [
    ahead > 0 ? `${plural(ahead, "commit")} ahead` : "",
    behind > 0 ? `${plural(behind, "commit")} behind` : "",
  ]
    .filter(Boolean)
    .join(", ")

  return (
    <span
      className={`inline-flex min-w-0 items-center gap-1 text-xs whitespace-nowrap text-muted-foreground ${className ?? ""}`}
    >
      {gitAvailable && !readOnly ? (
        <TitleTooltip title="Switch branch">
          <button
            type="button"
            aria-haspopup="dialog"
            data-header-branch
            className={`min-w-0 truncate ${headerGitLinkClassName}`}
            onPointerEnter={() => void branchDialog.preload()}
            onClick={() => setSwitcher({ used: true, open: true })}
          >
            {label}
          </button>
        </TitleTooltip>
      ) : (
        <span className="min-w-0 truncate">{label}</span>
      )}
      {switcher.used ? (
        // The header is a drag handle of the conversation, and React sends it
        // the events of the dialog too.
        <span
          className="contents"
          onPointerDown={(event) => event.stopPropagation()}
          onTouchStart={(event) => event.stopPropagation()}
        >
          <React.Suspense>
            <branchDialog.Component
              viewerContextId={viewerContextId}
              cwd={normalizedCwd}
              active
              gitStatus={gitStatus}
              open={switcher.open}
              onOpenChange={(open) => setSwitcher({ used: true, open })}
            />
          </React.Suspense>
        </span>
      ) : null}
      {changed > 0 ? (
        <>
          <span aria-hidden="true">·</span>
          <TitleTooltip
            title={`${plural(changed, "changed file")}. Open the review.`}
          >
            <button
              type="button"
              className={`shrink-0 ${headerGitLinkClassName}`}
              onClick={() => onOpenTab(GIT_CHANGES_TAB)}
            >
              {plural(changed, "change")}
            </button>
          </TitleTooltip>
        </>
      ) : null}
      {commitsTitle ? (
        <>
          <span aria-hidden="true">·</span>
          <TitleTooltip title={`${commitsTitle}. Open the history.`}>
            <button
              type="button"
              className={`shrink-0 tabular-nums ${headerGitLinkClassName}`}
              onClick={() => onOpenTab(GIT_HISTORY_TAB)}
            >
              {[ahead > 0 ? `↑${ahead}` : "", behind > 0 ? `↓${behind}` : ""]
                .filter(Boolean)
                .join(" ")}
            </button>
          </TitleTooltip>
        </>
      ) : null}
    </span>
  )
}
