/**
 * The web part of the Git plugin: the Changes tab with the history below it,
 * the History tab, and the commit diffs that they open. The views are in `git-views.tsx`, which loads
 * with the sidebar.
 */
import { DiffIcon, FileDiffIcon, HistoryIcon } from "lucide-react"

import {
  GIT_FEATURE_MARKER as featureMarker,
  GIT_FEATURE as feature,
} from "@/features/smith/machine-store"
import type { SmithWebPlugin } from "@/features/smith/plugins/contract"
import {
  GIT_CHANGES_TAB,
  GIT_COMMIT_DIFF_KIND,
  GIT_HISTORY_TAB,
} from "@/features/smith/plugins/git-tabs"
import { ProjectFileTypeIcon } from "@/features/smith/right-sidebar-file-icons"
import { GitChangesTabCount } from "@/features/smith/right-sidebar-git-header-actions"
import { preloadableLazy } from "@/lib/preloadable-lazy"

const views = () => import("@/features/smith/plugins/git-views")
const changes = preloadableLazy(async () => (await views()).ChangesTab)
const history = preloadableLazy(async () => (await views()).HistoryTab)
const commitDiff = preloadableLazy(
  async () => (await views()).CommitDiffDocument
)

export const gitWebPlugin: SmithWebPlugin = {
  id: "git",
  contribute(contributions) {
    contributions.projectsColumn(
      async () =>
        (await import("@/features/smith/plugins/git-projects")).gitProjects
    )
    contributions.rightSidebarTab({
      id: GIT_CHANGES_TAB,
      title: "Changes",
      icon: <DiffIcon />,
      feature,
      featureMarker,
      leading: true,
      fixedOnPhone: true,
      Extra: GitChangesTabCount,
      // The commit diffs are in the same chunk.
      preload: () => Promise.all([changes.preload(), commitDiff.preload()]),
      Component: changes.Component,
    })
    contributions.rightSidebarTab({
      id: GIT_HISTORY_TAB,
      title: "History",
      // Until then, the history is at the bottom of the changes.
      onRequest: true,
      icon: <HistoryIcon />,
      feature,
      featureMarker,
      leading: true,
      preload: history.preload,
      Component: history.Component,
    })
    contributions.rightSidebarDocument({
      kind: GIT_COMMIT_DIFF_KIND,
      feature,
      featureMarker,
      icon: ({ data: { path } }) =>
        typeof path === "string" && path ? (
          <ProjectFileTypeIcon path={path} />
        ) : (
          <FileDiffIcon className="size-4 shrink-0 text-muted-foreground" />
        ),
      Component: commitDiff.Component,
    })
  },
}
