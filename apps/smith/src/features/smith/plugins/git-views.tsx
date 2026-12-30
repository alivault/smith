/** The views of the Git plugin (`git.tsx`), in one chunk. */
import type * as React from "react"

import { useMachineReadOnly } from "@/features/smith/machine-store"
import type {
  RightSidebarDocumentKind,
  RightSidebarPluginProps,
} from "@/features/smith/plugins/contract"
import { GIT_COMMIT_DIFF_KIND } from "@/features/smith/plugins/git-tabs"
import {
  CommitDiffContent,
  createGitCommitDiffTab,
} from "@/features/smith/right-sidebar-commit-diff"
import { GitCommitsSection } from "@/features/smith/right-sidebar-git-commits"
import { FileReviewContent } from "@/features/smith/right-sidebar-git-review"
import { GitPanelToolbar } from "@/features/smith/right-sidebar-git-toolbar"
import type {
  GitCommitDiffTab,
  SidebarDocument,
} from "@/features/smith/right-sidebar-types"
import { useIsMobile } from "@/hooks/use-mobile"
import { cn } from "@/lib/utils"

export function ChangesTab({
  active,
  cwd,
  diffLineComments,
  onAddDiffLineComment,
  onOpenFile,
  viewerContextId,
}: RightSidebarPluginProps) {
  return (
    <FileReviewContent
      active={active}
      cwd={cwd}
      diffLineComments={diffLineComments}
      onAddDiffLineComment={onAddDiffLineComment}
      // A file of the review opens in the preview tab.
      onOpenFile={(path, options = {}) => onOpenFile(path, options)}
      viewerContextId={viewerContextId}
    />
  )
}

export function HistoryTab({
  active,
  cwd,
  onOpenDocument,
  viewerContextId,
}: RightSidebarPluginProps) {
  const isMobile = useIsMobile()
  const machineReadOnly = useMachineReadOnly()
  const rowClassName = cn(
    "flex min-w-0 shrink-0 flex-col justify-center border-b border-border/70 bg-background p-2",
    // As high as with its buttons, also before they load.
    isMobile ? "min-h-[49px]" : "min-h-[45px]"
  )
  return (
    <GitCommitsSection
      active={active}
      cwd={cwd}
      header={(search) => (
        <>
          <fieldset disabled={machineReadOnly} className={rowClassName}>
            <GitPanelToolbar
              active={active}
              canCommit={false}
              cwd={cwd}
              viewerContextId={viewerContextId}
            />
          </fieldset>
          {search ? <div className={rowClassName}>{search}</div> : null}
        </>
      )}
      onOpenCommitDiff={(request) => {
        if (!request.commit) return
        const tab = createGitCommitDiffTab(request)
        onOpenDocument({
          kind: GIT_COMMIT_DIFF_KIND,
          key: tab.key,
          title: tab.title,
          data: tab,
        })
      }}
      viewerContextId={viewerContextId}
    />
  )
}

/** The commit diff of a stored document, or undefined when it has no commit. */
function commitDiffOf({ data }: SidebarDocument) {
  return [data.key, data.commit, data.shortHash, data.title, data.mode].every(
    (field) => typeof field === "string" && field !== ""
  )
    ? (data as GitCommitDiffTab)
    : undefined
}

export function CommitDiffDocument({
  document,
  ...props
}: React.ComponentProps<RightSidebarDocumentKind["Component"]>) {
  return <CommitDiffContent {...props} tab={commitDiffOf(document)} />
}
