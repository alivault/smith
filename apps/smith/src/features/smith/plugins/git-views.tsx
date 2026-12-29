/** The views of the Git plugin (`git.tsx`), in one chunk. */
import type * as React from "react"

import type {
  RightSidebarDocumentKind,
  RightSidebarPluginProps,
} from "@/features/smith/plugins/contract"
import {
  GIT_COMMIT_DIFF_KIND,
  GIT_HISTORY_TAB,
} from "@/features/smith/plugins/git-tabs"
import {
  CommitDiffContent,
  createGitCommitDiffTab,
} from "@/features/smith/right-sidebar-commit-diff"
import { GitCommitsSection } from "@/features/smith/right-sidebar-git-commits"
import { GitHistoryPanel } from "@/features/smith/right-sidebar-git-history-panel"
import { FileReviewContent } from "@/features/smith/right-sidebar-git-review"
import type {
  GitCommitDiffTab,
  GitCommitDiffTabRequest,
  SidebarDocument,
} from "@/features/smith/right-sidebar-types"

function openCommitDiff(
  request: GitCommitDiffTabRequest,
  onOpenDocument: RightSidebarPluginProps["onOpenDocument"]
) {
  if (!request.commit) return
  const tab = createGitCommitDiffTab(request)
  onOpenDocument({
    kind: GIT_COMMIT_DIFF_KIND,
    key: tab.key,
    title: tab.title,
    data: tab,
  })
}

export function ChangesTab({
  active,
  cwd,
  diffLineComments,
  onAddDiffLineComment,
  onOpenDocument,
  onOpenFile,
  onOpenTab,
  openedTabs,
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
      // The history is here until the user opens its tab.
      history={
        openedTabs.includes(GIT_HISTORY_TAB) ? null : (
          <GitHistoryPanel
            active={active}
            cwd={cwd}
            onOpenCommitDiff={(request) =>
              openCommitDiff(request, onOpenDocument)
            }
            onOpenTab={() => onOpenTab(GIT_HISTORY_TAB)}
            viewerContextId={viewerContextId}
          />
        )
      }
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
      onOpenCommitDiff={(request) => openCommitDiff(request, onOpenDocument)}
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
