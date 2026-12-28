import {
  ArrowDownIcon,
  ArrowUpIcon,
  GitBranchIcon,
  TriangleAlertIcon,
} from "lucide-react"

import { TitleTooltip } from "@/components/ui/tooltip"
import { buildRequestUrl, fetchJson } from "@/features/smith/app-shell-utils"
import type { ProjectsColumn } from "@/features/smith/plugins/contract"
import {
  changedFilesText,
  gitAnswer,
  gitSummary,
  headLabel,
  repositoryOf,
  upstreamText,
  type GitOverviewResponse,
  type GitProjectFacts,
} from "@/features/smith/plugins/git-projects-model"
import { GIT_CHANGES_TAB } from "@/features/smith/plugins/git-tabs"
import {
  ProjectCellButton,
  ProjectCellDetail,
} from "@/features/smith/projects-page-cell"
import { SidebarAgentTime } from "@/features/smith/sidebar"

/** The Git column of the Projects page. */
export const gitProjects: ProjectsColumn<GitProjectFacts> = {
  title: "Git",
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
  searchText: (facts) => {
    const branch = repositoryOf(facts)?.branch
    return branch ? [branch] : []
  },
  summary: gitSummary,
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
  if (facts.state === "none")
    return <span className="text-muted-foreground">No repository</span>
  if (facts.state === "failed")
    return (
      <TitleTooltip title={facts.message}>
        <span className="relative z-1 flex w-fit items-center gap-1 text-muted-foreground">
          <TriangleAlertIcon className="size-3.5" />
          Git does not answer
        </span>
      </TitleTooltip>
    )
  const { repository } = facts
  const { changedFiles, upstream, lastCommit } = repository
  const upstreamLabel = upstreamText(upstream)
  const head = headLabel(repository)
  return (
    <>
      <span className="flex min-w-0 items-center gap-2">
        <span className="flex min-w-0 items-center gap-1" title={head}>
          <GitBranchIcon className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="truncate">{head}</span>
        </span>
        {upstreamLabel ? (
          <TitleTooltip title={upstreamLabel}>
            <span
              role="img"
              aria-label={upstreamLabel}
              className="relative z-1 flex shrink-0 items-center gap-1 tabular-nums"
            >
              {upstream?.ahead ? (
                <span className="flex items-center">
                  <ArrowUpIcon className="size-3" />
                  {upstream.ahead}
                </span>
              ) : null}
              {upstream?.behind ? (
                <span className="flex items-center">
                  <ArrowDownIcon className="size-3" />
                  {upstream.behind}
                </span>
              ) : null}
            </span>
          </TitleTooltip>
        ) : null}
        {changedFiles > 0 ? (
          openTab ? (
            <ProjectCellButton
              aria-label={changedFilesText(changedFiles)}
              onClick={() => openTab(GIT_CHANGES_TAB)}
            >
              {changedFiles} changed
            </ProjectCellButton>
          ) : (
            <span
              title={changedFilesText(changedFiles)}
              className="shrink-0 tabular-nums"
            >
              {changedFiles} changed
            </span>
          )
        ) : null}
      </span>
      {lastCommit ? (
        <ProjectCellDetail>
          <span className="truncate" title={lastCommit.subject}>
            {lastCommit.subject}
          </span>
          <SidebarAgentTime value={lastCommit.time} className="shrink-0" />
        </ProjectCellDetail>
      ) : null}
    </>
  )
}
