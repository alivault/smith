/**
 * The GitHub tab of the right sidebar: issues, pull requests and Actions
 * runs, with a switch at the top. The tab keeps the value "issues" (stored as the
 * active tab), so older stored values still work.
 */
import * as React from "react"
import { InboxIcon, RefreshCwIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { useMachineFeature } from "@/features/smith/machine-store"
import { ActionsPanel } from "@/features/smith/right-sidebar-actions"
import { OpenRunContext } from "@/features/smith/right-sidebar-actions-data"
import { EmptyState, IssuesPanel } from "@/features/smith/right-sidebar-issues"
import { useGitHubRepo } from "@/features/smith/right-sidebar-issues-data"
import { PrsPanel } from "@/features/smith/right-sidebar-prs"
import {
  useGitHubItemRequests,
  type RequestedGitHubItem,
} from "@/features/smith/right-sidebar-prs-data"
import { GitSectionNote } from "@/features/smith/right-sidebar-section-note"
import { getErrorMessage } from "@/features/smith/right-sidebar-shared"
import { useIsMobile } from "@/hooks/use-mobile"
import { safeLocalStorageGetItem, safeLocalStorageSetItem } from "@/lib/smith"

type Segment = "issues" | "prs" | "actions"
const SEGMENT_STORAGE_KEY = "smith.github.segment"

function readSegment(): Segment {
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
  const isMobile = useIsMobile()
  const prsAvailable = useMachineFeature("github-prs")
  const actionsAvailable = useMachineFeature("github-actions")
  const [stored, setStored] = React.useState<Segment>(readSegment)
  const [requested, setRequested] = React.useState<RequestedGitHubItem | null>(
    null
  )
  const [requestedRun, setRequestedRun] = React.useState<{
    id: number
    at: number
  } | null>(null)
  const segment: Segment =
    !prsAvailable || (stored === "actions" && !actionsAvailable)
      ? "issues"
      : stored
  const repoQuery = useGitHubRepo({
    viewerContextId,
    cwd,
    enabled: active && segment !== "issues",
  })
  const repo = repoQuery.data?.available ? repoQuery.data : undefined

  const choose = (value: Segment) => {
    setStored(value)
    safeLocalStorageSetItem(SEGMENT_STORAGE_KEY, value)
    // What a link or a check opened does not open again on a later visit.
    setRequested(null)
    setRequestedRun(null)
  }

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

  let prs: React.ReactNode = null
  if (segment !== "issues") {
    if (!cwd) {
      prs = (
        <GitSectionNote className="px-3 py-2.5">
          No directory selected.
        </GitSectionNote>
      )
    } else if (repoQuery.isPending) {
      prs = (
        <GitSectionNote className="px-3 py-2.5">
          <Spinner /> Looking for the GitHub repository…
        </GitSectionNote>
      )
    } else if (!repo) {
      prs = (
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
      )
    } else if (segment === "actions") {
      prs = (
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
      prs = (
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

  return (
    <div className="flex h-full min-h-0 flex-col">
      {prsAvailable ? (
        <div className="shrink-0 border-b border-border/60 px-2 py-1.5">
          <ToggleGroup
            variant="outline"
            size={isMobile ? "default" : "sm"}
            className="w-full"
            value={[segment]}
            onValueChange={(values) => {
              const value = values[0]
              if (
                value === "issues" ||
                value === "prs" ||
                (value === "actions" && actionsAvailable)
              )
                choose(value)
            }}
          >
            <ToggleGroupItem value="issues" className="flex-1">
              Issues
              <SegmentCount count={repo?.openIssues} />
            </ToggleGroupItem>
            <ToggleGroupItem value="prs" className="flex-1">
              Pull Requests
              <SegmentCount count={repo?.openPullRequests} />
            </ToggleGroupItem>
            {actionsAvailable ? (
              <ToggleGroupItem value="actions" className="flex-1">
                Actions
              </ToggleGroupItem>
            ) : null}
          </ToggleGroup>
        </div>
      ) : null}
      <div className="min-h-0 flex-1">
        {segment === "issues" ? (
          <IssuesPanel
            viewerContextId={viewerContextId}
            cwd={cwd}
            active={active}
            requested={requested?.kind === "issue" ? requested : null}
          />
        ) : (
          <OpenRunContext value={actionsAvailable ? openRun : null}>
            {prs}
          </OpenRunContext>
        )}
      </div>
    </div>
  )
}

/** The number of open items next to a segment's name, as the Changes tab. */
function SegmentCount({ count }: { count: number | undefined }) {
  if (!count) return null
  return (
    <span className="text-xs font-normal text-muted-foreground tabular-nums">
      {count}
    </span>
  )
}
