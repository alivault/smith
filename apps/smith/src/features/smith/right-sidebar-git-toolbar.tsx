import * as React from "react"
import {
  ArrowDownIcon,
  ArrowUpIcon,
  CheckIcon,
  ChevronsUpDownIcon,
  GitBranchIcon,
  GitCommitIcon,
  RefreshCwIcon,
} from "lucide-react"
import {
  useIsMutating,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query"
import { toast } from "@/lib/smith/toast"

import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { TitleTooltip } from "@/components/ui/tooltip"
import { buildRequestUrl, fetchJson } from "@/features/smith/app-shell-utils"
import { useIsMobile } from "@/hooks/use-mobile"
import { useGitErrorToast } from "./use-git-error-toast"
import { useGitFetch } from "./use-git-fetch"
import { useGitRefreshing } from "./use-git-refreshing"
import { useGitPull } from "./use-git-pull"
import { showGitPushSuccessToast } from "@/features/smith/git-toast-utils"
import {
  appShortcut,
  formatShortcutLabel,
  pullShortcut,
} from "@/features/smith/keyboard-shortcuts"
import { smithQueryKeys } from "@/features/smith/query-keys"
import { GitBranchDialog } from "@/features/smith/right-sidebar-git-branch-dialog"
import { GitCommitDialog } from "@/features/smith/right-sidebar-git-commit-dialog"
import {
  gitChangesQueryOptions,
  gitStatusHasDiverged,
  gitStatusQueryOptions,
  invalidateGitQueries,
  selectGitFiles,
  selectGitStatusSummary,
} from "@/features/smith/right-sidebar-git-data"
import { GitSectionNote } from "@/features/smith/right-sidebar-section-note"
import {
  formatDisplayPath,
  getErrorMessage,
  normalizeCwd,
} from "@/features/smith/right-sidebar-shared"
import type {
  GitRemoteAction,
  GitScopedProps,
} from "@/features/smith/right-sidebar-types"
import type { GitActionResponse } from "@/lib/smith/api"
import { useMachineId } from "@/lib/smith/machine-context"

// Hide a button label when the git toolbar is narrow. The label stays for
// screen readers.
/** Below this width, the action buttons have only icons and numbers. */
const NARROW_TOOLBAR_PX = 320

/**
 * Whether the element is narrower than `px`. A CSS container query did this
 * before, but Chrome kept the container 0 px high (blank) after a switch back
 * to an agent, when React shows its hidden shell again.
 */
function useNarrowerThan(px: number) {
  const ref = React.useRef<HTMLDivElement>(null)
  const [narrow, setNarrow] = React.useState(false)
  React.useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    const observer = new ResizeObserver(([entry]) => {
      const width = entry?.contentRect.width ?? 0
      // A hidden shell measures 0: keep the last value.
      if (width > 0) setNarrow(width < px)
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [px])
  return [ref, narrow] as const
}

/** The Changes tab: tell why its data does not load. */
export function GitChangesErrorToast({
  viewerContextId,
  cwd,
  active,
}: GitScopedProps) {
  const machineId = useMachineId()
  const normalizedCwd = normalizeCwd(cwd)
  const options = { machineId, viewerContextId, cwd: normalizedCwd }
  const enabled = Boolean(active && viewerContextId && normalizedCwd)
  const status = useQuery({
    ...gitStatusQueryOptions(options),
    enabled,
    notifyOnChangeProps: ["error", "errorUpdatedAt"],
  })
  const files = useQuery({
    ...gitChangesQueryOptions({ ...options, scope: "files" }),
    enabled,
    notifyOnChangeProps: ["error", "errorUpdatedAt"],
  })
  const branches = useQuery({
    ...gitChangesQueryOptions({ ...options, scope: "branches" }),
    enabled,
    notifyOnChangeProps: ["error", "errorUpdatedAt"],
  })
  const failed = [files, branches, status].find((query) => query.error)
  useGitErrorToast(active, failed?.error ?? null, failed?.errorUpdatedAt)
  return null
}

function GitRepositorySummary({
  viewerContextId,
  cwd,
  active,
  onBranchClick,
}: GitScopedProps & {
  onBranchClick: () => void
}) {
  const machineId = useMachineId()
  const normalizedCwd = normalizeCwd(cwd)
  const enabled = Boolean(active && viewerContextId && normalizedCwd)
  const isMobile = useIsMobile()
  const statusQuery = useQuery({
    ...gitStatusQueryOptions({
      machineId,
      viewerContextId,
      cwd: normalizedCwd,
    }),
    enabled,
    select: selectGitStatusSummary,
    notifyOnChangeProps: ["data", "isPending", "error"],
  })

  if (!normalizedCwd) {
    return <GitSectionNote>No directory selected.</GitSectionNote>
  }

  if (!viewerContextId) {
    return <GitSectionNote>Waiting for viewer context…</GitSectionNote>
  }

  if (statusQuery.isPending && typeof statusQuery.data === "undefined") {
    return (
      <GitSectionNote>
        <Spinner /> Loading repository status…
      </GitSectionNote>
    )
  }

  if (statusQuery.error) {
    return (
      <GitSectionNote tone="destructive">
        {getErrorMessage(statusQuery.error, "Failed to load repository status")}
      </GitSectionNote>
    )
  }

  const gitStatus = statusQuery.data
  if (!gitStatus) {
    return <GitSectionNote>No git repository detected.</GitSectionNote>
  }

  const branchLabel = gitStatus.detached
    ? `Detached HEAD${gitStatus.revision ? ` (${gitStatus.revision})` : ""}`
    : gitStatus.branch || gitStatus.label

  const title = [formatDisplayPath(normalizedCwd), gitStatus.title]
    .filter(Boolean)
    .join(" · ")

  return (
    <div className="flex min-w-0 items-center gap-1.5 text-sm" title={title}>
      <Button
        type="button"
        variant="ghost"
        size={isMobile ? "default" : "sm"}
        aria-label="Switch branch"
        className="-ml-1 min-w-0 shrink text-sm text-foreground"
        onClick={onBranchClick}
      >
        <GitBranchIcon className="text-muted-foreground" />
        <span className="min-w-0 truncate">{branchLabel}</span>
        <ChevronsUpDownIcon className="size-3.5 text-muted-foreground" />
      </Button>
    </div>
  )
}

const commits = (count: number) =>
  `${count} ${count === 1 ? "commit" : "commits"}`

/** How many commits a button moves; it stays when the label goes. */
function CommitCount({ value }: { value: number }) {
  return <span className="text-muted-foreground tabular-nums">{value}</span>
}

/** The branch and what the user can do with it, for Changes and History. */
export function GitPanelToolbar({
  viewerContextId,
  cwd,
  active,
  canCommit = true,
}: GitScopedProps & {
  /** False where the changes do not show. */
  canCommit?: boolean
}) {
  const machineId = useMachineId()
  const queryClient = useQueryClient()
  const isMobile = useIsMobile()
  const normalizedCwd = normalizeCwd(cwd)
  const [branchDialogOpen, setBranchDialogOpen] = React.useState(false)
  const [commitDialogOpen, setCommitDialogOpen] = React.useState(false)
  const statusQuery = useQuery({
    ...gitStatusQueryOptions({
      machineId,
      viewerContextId,
      cwd: normalizedCwd,
    }),
    enabled: Boolean(active && viewerContextId && normalizedCwd),
    select: selectGitStatusSummary,
    notifyOnChangeProps: ["data"],
  })
  const filesQuery = useQuery({
    ...gitChangesQueryOptions({
      machineId,
      viewerContextId,
      cwd: normalizedCwd,
      scope: "files",
    }),
    enabled: Boolean(active && viewerContextId && normalizedCwd),
    select: selectGitFiles,
    notifyOnChangeProps: ["data"],
  })
  const refreshing = useGitRefreshing(viewerContextId, normalizedCwd)

  const gitStatus = statusQuery.data
  const files = Array.isArray(filesQuery.data) ? filesQuery.data : []
  const hasRepository = Boolean(gitStatus)
  const hasChanges = Boolean(gitStatus?.dirty || files.length > 0)
  const ahead = gitStatus?.detached ? 0 : (gitStatus?.ahead ?? 0)
  const behind = gitStatus?.detached ? 0 : (gitStatus?.behind ?? 0)
  const diverged = gitStatusHasDiverged(gitStatus)

  const gitActionMutation = useMutation({
    mutationFn: async (action: Exclude<GitRemoteAction, "pull">) => {
      return await fetchJson<GitActionResponse>(
        buildRequestUrl("/api/git-push", {
          machineId,
          contextId: viewerContextId,
        }),
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            cwd: normalizedCwd,
            force: action === "force-push",
          }),
        }
      )
    },
    onSuccess: async (response, action) => {
      await queryClient.invalidateQueries({
        queryKey: smithQueryKeys.gitStatus(viewerContextId, normalizedCwd),
        exact: true,
        refetchType: "active",
      })
      await invalidateGitQueries({
        queryClient,
        viewerContextId,
        cwd: normalizedCwd,
      })
      showGitPushSuccessToast({ response, force: action === "force-push" })
    },
    onError: (error, action) => {
      toast.error(
        getErrorMessage(
          error,
          action === "force-push"
            ? "Failed to force push changes"
            : "Failed to push changes"
        )
      )
    },
  })

  const shortcutPushMutatingCount = useIsMutating({
    mutationKey: smithQueryKeys.gitAction(
      viewerContextId,
      normalizedCwd,
      "push"
    ),
  })
  const shortcutForcePushMutatingCount = useIsMutating({
    mutationKey: smithQueryKeys.gitAction(
      viewerContextId,
      normalizedCwd,
      "force-push"
    ),
  })
  const pushing =
    (gitActionMutation.isPending && gitActionMutation.variables === "push") ||
    shortcutPushMutatingCount > 0
  const forcePushing =
    (gitActionMutation.isPending &&
      gitActionMutation.variables === "force-push") ||
    shortcutForcePushMutatingCount > 0
  const { pulling, pullChanges } = useGitPull(viewerContextId, normalizedCwd)
  const { fetching, fetchChanges } = useGitFetch(viewerContextId, normalizedCwd)
  const gitActionBusy =
    fetching ||
    gitActionMutation.isPending ||
    pushing ||
    forcePushing ||
    pulling
  const showCommitAction = Boolean(
    canCommit && viewerContextId && normalizedCwd && hasChanges
  )
  // The buttons have the numbers, so they stay while something runs.
  const ready = Boolean(viewerContextId && normalizedCwd)
  // The remote refuses a normal push of a branch that diverged.
  const showPushAction = ready && ahead > 0 && !diverged
  const showForcePushAction = ready && diverged
  const showPullAction = ready && behind > 0
  const showFetchAction = Boolean(
    viewerContextId && normalizedCwd && hasRepository
  )
  const showActions =
    showCommitAction || showPushAction || showForcePushAction || showPullAction
  const [toolbarRef, narrow] = useNarrowerThan(NARROW_TOOLBAR_PX)
  const narrowLabelClassName = narrow ? "sr-only" : undefined

  return (
    // In a narrow sidebar, the action buttons lose their labels, so they
    // stay on one row with the branch.
    <div
      ref={toolbarRef}
      className="flex flex-wrap items-center justify-between gap-2"
    >
      {/* A long branch name gets shorter before the buttons go below it. */}
      <div className="flex min-w-0 flex-1 basis-32 items-center gap-1">
        <GitRepositorySummary
          viewerContextId={viewerContextId}
          cwd={normalizedCwd}
          active={active}
          onBranchClick={() => {
            setBranchDialogOpen(true)
          }}
        />
        {/* It updates what is known of the branch, so it is next to it. */}
        {showFetchAction ? (
          <TitleTooltip title="Fetch remote changes without merging">
            <Button
              variant="ghost"
              size={isMobile ? "icon" : "icon-sm"}
              aria-label="Fetch"
              className="shrink-0 text-muted-foreground"
              disabled={gitActionBusy}
              onClick={() => fetchChanges(normalizedCwd)}
            >
              {fetching || (active && refreshing) ? (
                <Spinner />
              ) : (
                <RefreshCwIcon />
              )}
            </Button>
          </TitleTooltip>
        ) : null}
        {/* After the button, so the button stays below the pointer. */}
        {gitStatus?.ahead === 0 && gitStatus.behind === 0 ? (
          <CheckIcon
            aria-label="Up to date"
            className="size-3 shrink-0 text-emerald-500"
          />
        ) : null}
      </div>

      {showActions ? (
        <div className="flex flex-wrap items-center justify-end gap-2">
          {showCommitAction ? (
            <TitleTooltip
              title="Commit"
              kbd={formatShortcutLabel(appShortcut("C"))}
            >
              <Button
                variant="outline"
                size={isMobile ? "default" : "sm"}
                onClick={() => {
                  setCommitDialogOpen(true)
                }}
              >
                <GitCommitIcon />
                <span className={narrowLabelClassName}>Commit…</span>
              </Button>
            </TitleTooltip>
          ) : null}
          {showPushAction ? (
            <TitleTooltip
              title={`Push ${commits(ahead)}`}
              kbd={formatShortcutLabel(appShortcut("P"))}
            >
              <Button
                variant="outline"
                size={isMobile ? "default" : "sm"}
                disabled={gitActionBusy}
                onClick={() => {
                  gitActionMutation.mutate("push")
                }}
              >
                {pushing ? <Spinner /> : <ArrowUpIcon />}
                <span className={narrowLabelClassName}>Push</span>{" "}
                <CommitCount value={ahead} />
              </Button>
            </TitleTooltip>
          ) : null}
          {showForcePushAction ? (
            <TitleTooltip
              title={`Force push ${commits(ahead)}`}
              kbd={formatShortcutLabel(appShortcut("Shift+P"))}
            >
              <Button
                variant="outline"
                size={isMobile ? "default" : "sm"}
                disabled={gitActionBusy}
                onClick={() => {
                  gitActionMutation.mutate("force-push")
                }}
              >
                {forcePushing ? <Spinner /> : <ArrowUpIcon />}
                {/* Always with its label: it must not look like Push. */}
                <span>Force Push</span> <CommitCount value={ahead} />
              </Button>
            </TitleTooltip>
          ) : null}
          {showPullAction ? (
            <TitleTooltip
              title={`Pull ${commits(behind)}`}
              kbd={formatShortcutLabel(pullShortcut)}
            >
              <Button
                variant="outline"
                size={isMobile ? "default" : "sm"}
                disabled={gitActionBusy}
                onClick={() => void pullChanges(normalizedCwd)}
              >
                {pulling ? <Spinner /> : <ArrowDownIcon />}
                <span className={narrowLabelClassName}>Pull</span>{" "}
                <CommitCount value={behind} />
              </Button>
            </TitleTooltip>
          ) : null}
        </div>
      ) : null}

      <GitBranchDialog
        viewerContextId={viewerContextId}
        cwd={normalizedCwd}
        active={active}
        gitStatus={gitStatus}
        open={branchDialogOpen}
        onOpenChange={setBranchDialogOpen}
      />
      <GitCommitDialog
        viewerContextId={viewerContextId}
        cwd={normalizedCwd}
        files={files}
        gitStatus={gitStatus}
        open={commitDialogOpen}
        onOpenChange={setCommitDialogOpen}
      />
    </div>
  )
}
