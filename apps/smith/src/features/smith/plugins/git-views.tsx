/** The views of the Git plugin (`git.tsx`), in one chunk. */
import type * as React from "react"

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
import type {
  GitCommitDiffTab,
  SidebarDocument,
} from "@/features/smith/right-sidebar-types"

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
  return (
    <GitCommitsSection
      active={active}
      cwd={cwd}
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
