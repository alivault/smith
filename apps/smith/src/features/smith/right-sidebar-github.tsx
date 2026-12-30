/**
 * The GitHub tab of the right sidebar: issues, pull requests and Actions
 * runs, with a menu to switch in the header of each list. The tab keeps the
 * value "issues" (stored as the active tab), so older stored values still work.
 */
import * as React from "react"
import { InboxIcon, RefreshCwIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { useMachineFeature } from "@/features/smith/machine-store"
import { ActionsPanel } from "@/features/smith/right-sidebar-actions"
import { OpenRunContext } from "@/features/smith/right-sidebar-actions-data"
import {
  GitHubListHeader,
  GitHubSectionsContext,
  type GitHubSection,
  type GitHubSections,
} from "@/features/smith/right-sidebar-github-header"
import { EmptyState, IssuesPanel } from "@/features/smith/right-sidebar-issues"
import { useGitHubRepo } from "@/features/smith/right-sidebar-issues-data"
import { PrsPanel } from "@/features/smith/right-sidebar-prs"
import {
  useGitHubItemRequests,
  type RequestedGitHubItem,
} from "@/features/smith/right-sidebar-prs-data"
import { GitSectionNote } from "@/features/smith/right-sidebar-section-note"
import { getErrorMessage } from "@/features/smith/right-sidebar-shared"
import { safeLocalStorageGetItem, safeLocalStorageSetItem } from "@/lib/smith"

const SEGMENT_STORAGE_KEY = "smith.github.segment"

function readSegment(): GitHubSection {
  const stored = safeLocalStorageGetItem(SEGMENT_STORAGE_KEY)
  return stored === "prs" || stored === "actions" ? stored : "issues"
}

export function GitHubPanel({
  viewerContextId,
  cwd,
  active,
}: {
  viewerContextId: string
  cwd: string
  active: boolean
}) {
  const prsAvailable = useMachineFeature("github-prs")
  const actionsAvailable = useMachineFeature("github-actions")
  const [stored, setStored] = React.useState<GitHubSection>(readSegment)
  const [requested, setRequested] = React.useState<RequestedGitHubItem | null>(
    null
  )
  const [requestedRun, setRequestedRun] = React.useState<{
    id: number
    at: number
  } | null>(null)
  const segment: GitHubSection =
    !prsAvailable || (stored === "actions" && !actionsAvailable)
      ? "issues"
      : stored
  const repoQuery = useGitHubRepo({
    viewerContextId,
    cwd,
    enabled: active,
  })
  const repo = repoQuery.data?.available ? repoQuery.data : undefined
  const openIssues = repo?.openIssues
  const openPullRequests = repo?.openPullRequests

  const choose = React.useCallback((value: GitHubSection) => {
    setStored(value)
    safeLocalStorageSetItem(SEGMENT_STORAGE_KEY, value)
    // What a link or a check opened does not open again on a later visit.
    setRequested(null)
    setRequestedRun(null)
  }, [])

  useGitHubItemRequests((item) => {
    choose(item.kind === "pr" ? "prs" : "issues")
    setRequested(item)
  })

  // A check of a pull request opens its run in the Actions segment.
  const openRun = React.useCallback((id: number) => {
    setStored("actions")
    safeLocalStorageSetItem(SEGMENT_STORAGE_KEY, "actions")
    setRequestedRun({ id, at: Date.now() })
  }, [])

  let content: React.ReactNode = null
  if (segment !== "issues") {
    if (!cwd) {
      content = (
        <>
          <GitHubListHeader />
          <GitSectionNote className="px-3 py-2.5">
            No directory selected.
          </GitSectionNote>
        </>
      )
    } else if (repoQuery.isPending) {
      content = (
        <>
          <GitHubListHeader />
          <GitSectionNote className="px-3 py-2.5">
            <Spinner /> Looking for the GitHub repository…
          </GitSectionNote>
        </>
      )
    } else if (!repo) {
      content = (
        <div className="flex h-full min-h-0 flex-col">
          <GitHubListHeader />
          <div className="min-h-0 flex-1">
            <EmptyState
              icon={<InboxIcon />}
              title="GitHub Is Not Available"
              description={
                repoQuery.error
                  ? getErrorMessage(repoQuery.error, "GitHub is not available")
                  : repoQuery.data && !repoQuery.data.available
                    ? repoQuery.data.reason
                    : undefined
              }
              action={
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void repoQuery.refetch()}
                >
                  <RefreshCwIcon data-icon="inline-start" />
                  Try Again
                </Button>
              }
            />
          </div>
        </div>
      )
    } else if (segment === "actions") {
      content = (
        <ActionsPanel
          key={cwd}
          viewerContextId={viewerContextId}
          cwd={cwd}
          repo={repo}
          active={active}
          requested={requestedRun}
        />
      )
    } else {
      content = (
        <PrsPanel
          key={cwd}
          viewerContextId={viewerContextId}
          cwd={cwd}
          repo={repo}
          active={active}
          requested={requested?.kind === "pr" ? requested : null}
        />
      )
    }
  }

  const sections = React.useMemo(
    (): GitHubSections => ({
      current: segment,
      all: [
        { value: "issues", title: "Issues", count: openIssues },
        ...(prsAvailable
          ? [
              {
                value: "prs" as const,
                title: "Pull Requests",
                count: openPullRequests,
              },
            ]
          : []),
        ...(prsAvailable && actionsAvailable
          ? [{ value: "actions" as const, title: "Actions" }]
          : []),
      ],
      choose,
    }),
    [
      segment,
      openIssues,
      openPullRequests,
      prsAvailable,
      actionsAvailable,
      choose,
    ]
  )

  return (
    <GitHubSectionsContext value={sections}>
      {segment === "issues" ? (
        <IssuesPanel
          viewerContextId={viewerContextId}
          cwd={cwd}
          active={active}
          requested={requested?.kind === "issue" ? requested : null}
        />
      ) : (
        <OpenRunContext value={actionsAvailable ? openRun : null}>
          {content}
        </OpenRunContext>
      )}
    </GitHubSectionsContext>
  )
}
