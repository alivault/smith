import { buildRequestUrl, fetchJson } from "@/features/smith/app-shell-utils"
import type { ProjectsColumn } from "@/features/smith/plugins/contract"
import {
  changedFilesText,
  gitAnswer,
  gitDetails,
  type GitOverviewResponse,
  type GitProjectFacts,
} from "@/features/smith/plugins/git-projects-model"
import { GIT_CHANGES_TAB } from "@/features/smith/plugins/git-tabs"

/** The uncommitted changes in the rows of the Projects page. */
export const gitProjects: ProjectsColumn<GitProjectFacts> = {
  feature: "git-overview",
  load: async ({ machineId, viewerContextId, projects, fresh, signal }) =>
    gitAnswer(
      await fetchJson<GitOverviewResponse>(
        buildRequestUrl("/api/git-overview", {
          machineId,
          contextId: viewerContextId,
          searchParams: {
            cwd: [...projects],
            ...(fresh ? { fresh: "1" } : {}),
          },
        }),
        { signal }
      )
    ),
  Cell: GitCell,
  details: gitDetails,
  tab: {
    id: GIT_CHANGES_TAB,
    title: "Open changes",
    shows: (facts) => facts.state === "repository",
  },
}

function GitCell({
  facts,
  openTab,
}: {
  facts: GitProjectFacts
  openTab?: (tab: typeof GIT_CHANGES_TAB) => void
}) {
  const count = facts.state === "repository" ? facts.repository.changedFiles : 0
  if (count === 0) return null
  const text = `${count.toLocaleString()} changed`
  return openTab ? (
    <button
      type="button"
      aria-label={changedFilesText(count)}
      // Over the row, which is a button too. A larger target than the text.
      className="relative z-1 rounded-sm tabular-nums outline-none after:absolute after:-inset-x-1 after:-inset-y-2 hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring"
      onClick={() => openTab(GIT_CHANGES_TAB)}
    >
      {text}
    </button>
  ) : (
    <span className="tabular-nums">{text}</span>
  )
}
