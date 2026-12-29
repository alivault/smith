import * as React from "react"
import type {
  AnnotationSide,
  DiffLineAnnotation,
  SelectedLineRange,
} from "@pierre/diffs"
import { MultiFileDiff, PatchDiff } from "@pierre/diffs/react"
import { LineCommentForm } from "@/features/smith/line-comment-form"
import {
  DiffStyleToggle,
  ToggleAllDiffsButton,
  useDiffStyle,
  type DiffStyle,
} from "@/features/smith/diff-style"
import {
  ChangesScopeMenu,
  changesHeadingClassName,
  useChangesScope,
} from "@/features/smith/changes-scope"
import {
  DiffFileName,
  DiffFileRows,
  DiffTreeButton,
  diffTreeIndent,
  useClosedDiffFolders,
} from "@/features/smith/diff-tree"
import { NearView, useNearView } from "@/features/smith/near-view"
import { Accordion as AccordionPrimitive } from "@base-ui/react/accordion"
import {
  AlertTriangleIcon,
  ArrowUpRightIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  MinusIcon,
  MoreHorizontalIcon,
  PlusIcon,
  Trash2Icon,
  Undo2Icon,
} from "lucide-react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "@/lib/smith/toast"

import {
  Accordion,
  AccordionContent,
  AccordionItem,
} from "@/components/ui/accordion"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Spinner } from "@/components/ui/spinner"
import { TitleTooltip } from "@/components/ui/tooltip"
import { buildRequestUrl, fetchJson } from "@/features/smith/app-shell-utils"
import {
  useMachineFeature,
  useMachineReadOnly,
} from "@/features/smith/machine-store"
import { useSmithDiffThemeOptions } from "@/features/smith/smith-diff-theme"
import { smithQueryKeys } from "@/features/smith/query-keys"
import {
  ProjectFileIconSprite,
  ProjectFileTypeIcon,
} from "@/features/smith/right-sidebar-file-icons"
import {
  GIT_REVIEW_FULL_CONTEXT_CHANGED_LINE_THRESHOLD,
  GIT_REVIEW_FULL_CONTEXT_SIZE_THRESHOLD_BYTES,
  gitBranchFilesQueryOptions,
  gitChangesQueryOptions,
  gitFileDiffQueryOptions,
  gitFileHasLineChanges,
  gitFileLineChangeValue,
  gitFileReviewQueryOptions,
  gitFileStatusCharacters,
  gitFileStatusTone,
  gitFileStatusToneClass,
  gitFileStatusTooltip,
  invalidateGitQueries,
  selectGitFiles,
} from "@/features/smith/right-sidebar-git-data"
import { ChangesPrCard } from "@/features/smith/changes-pr-card"
import {
  GitChangesErrorToast,
  GitPanelToolbar,
} from "@/features/smith/right-sidebar-git-toolbar"
import { GitSectionNote } from "@/features/smith/right-sidebar-section-note"
import {
  getErrorMessage,
  normalizeCwd,
} from "@/features/smith/right-sidebar-shared"
import type { ComposerDiffLineComment } from "@/features/smith/app-shell-composer-state"
import type { GitScopedProps } from "@/features/smith/right-sidebar-types"
import {
  getStuckScrollTriggerValue,
  setDerivedScrollState,
} from "@/features/smith/scroll-shadow-utils"
import {
  ScrollGradientOverlays,
  useScrollGradients,
} from "@/features/smith/scroll-gradient-utils"
import type {
  GitActionResponse,
  GitBranchBase,
  GitChangeFile,
} from "@/lib/smith/api"
import { useIsMobile } from "@/hooks/use-mobile"
import { cn } from "@/lib/utils"
import { useMachineId } from "@/lib/smith/machine-context"
import { isAltChange } from "@/features/smith/machines"

function GitFileStatus({ status }: { status: string | undefined }) {
  const [indexCharacter, worktreeCharacter] = gitFileStatusCharacters(status)

  return (
    <span className="inline-flex w-[2ch] shrink-0 items-center whitespace-pre text-muted-foreground/70">
      {(
        [
          ["index", indexCharacter],
          ["worktree", worktreeCharacter],
        ] as const
      ).map(([column, character]) => {
        const tooltip = gitFileStatusTooltip({ character, column, status })
        const statusCharacter = (
          <span
            key={column}
            aria-label={tooltip || undefined}
            className={cn(
              "w-[1ch] text-center whitespace-pre",
              tooltip && "cursor-help",
              gitFileStatusToneClass(gitFileStatusTone(column, character))
            )}
          >
            {character}
          </span>
        )

        if (!tooltip) return statusCharacter

        return (
          <TitleTooltip key={column} title={tooltip} side="top">
            {statusCharacter}
          </TitleTooltip>
        )
      })}
    </span>
  )
}

const BRANCH_FILE_STATUS: Record<string, { label: string; className: string }> =
  {
    A: { label: "Added", className: "text-emerald-500" },
    C: { label: "Copied", className: "text-sky-500" },
    D: { label: "Deleted", className: "text-red-500" },
    M: { label: "Modified", className: "text-amber-500" },
    R: { label: "Renamed", className: "text-sky-500" },
    T: { label: "Type changed", className: "text-amber-500" },
    U: { label: "Conflict", className: "text-red-500" },
  }

/** One letter: what the branch does to the file, staged or not. */
function BranchFileStatus({ status }: { status: string }) {
  // A new file that git does not track is a new file of the branch too.
  const letter = status === "??" ? "A" : status
  const { label, className } = BRANCH_FILE_STATUS[letter] ?? {
    label: "Changed",
    className: "text-muted-foreground",
  }
  return (
    <TitleTooltip title={label} side="top">
      <span
        aria-label={label}
        className={cn("w-[1ch] shrink-0 cursor-help text-center", className)}
      >
        {letter}
      </span>
    </TitleTooltip>
  )
}

function GitFileDiff({ file }: { file: GitChangeFile }) {
  if (!gitFileHasLineChanges(file)) {
    return null
  }

  const linesAdded = gitFileLineChangeValue(file.linesAdded)
  const linesDeleted = gitFileLineChangeValue(file.linesDeleted)

  return (
    <span className="inline-flex shrink-0 gap-2 whitespace-nowrap tabular-nums">
      {linesAdded > 0 ? (
        <span className="text-emerald-500">+{linesAdded}</span>
      ) : null}
      {linesDeleted > 0 ? (
        <span className="text-red-500">-{linesDeleted}</span>
      ) : null}
    </span>
  )
}

type ReviewBulkGitAction =
  | "discard-all"
  | "nuke-working-tree"
  | "stage-all"
  | "unstage-all"

function gitFileCanStage(file: GitChangeFile) {
  const [indexStatus, worktreeStatus] = gitFileStatusCharacters(file.status)
  return worktreeStatus !== " " || indexStatus === "?"
}

function gitFileCanUnstage(file: GitChangeFile) {
  const [indexStatus] = gitFileStatusCharacters(file.status)
  return indexStatus !== " " && indexStatus !== "?"
}

function reviewBulkGitActionSuccessLabel(action: ReviewBulkGitAction) {
  switch (action) {
    case "discard-all":
      return "Discarded all changes"
    case "nuke-working-tree":
      return "Nuked working tree"
    case "unstage-all":
      return "Unstaged all changes"
    case "stage-all":
      return "Staged all changes"
  }
}

function reviewBulkGitActionErrorFallback(action: ReviewBulkGitAction) {
  switch (action) {
    case "discard-all":
      return "Failed to discard changes"
    case "nuke-working-tree":
      return "Failed to nuke working tree"
    case "unstage-all":
      return "Failed to unstage changes"
    case "stage-all":
      return "Failed to stage changes"
  }
}

type ReviewDiffCommentTarget = Omit<
  ComposerDiffLineComment,
  "cwd" | "id" | "kind" | "text"
>

type PendingReviewDiffLineComment = ReviewDiffCommentTarget & {
  kind: "pending"
  onCancel: () => void
  onSubmit: (text: string) => void
}

type ReviewDiffLineAnnotationMetadata =
  | ComposerDiffLineComment
  | PendingReviewDiffLineComment

function reviewDiffCommentSideLabel(side: AnnotationSide) {
  return side === "deletions" ? "old" : "new"
}

function reviewDiffCommentLineFromRange(range: SelectedLineRange) {
  return Math.min(range.start, range.end)
}

function reviewDiffCommentSideFromRange(range: SelectedLineRange) {
  return (range.side || range.endSide || "additions") as AnnotationSide
}

function reviewDiffCommentPath(file: GitChangeFile, side: AnnotationSide) {
  return side === "deletions" ? file.previousPath || file.path : file.path
}

function reviewDiffCommentTabKey(
  file: GitChangeFile,
  base: GitBranchBase | undefined
) {
  return `${base ? "branch" : "changes"}:${reviewFileValue(file)}`
}

function reviewDiffLineCommentAnnotations({
  comments,
  pendingComment,
}: {
  comments: Array<ComposerDiffLineComment>
  pendingComment?: PendingReviewDiffLineComment | null
}): Array<DiffLineAnnotation<ReviewDiffLineAnnotationMetadata>> {
  const annotations: Array<
    DiffLineAnnotation<ReviewDiffLineAnnotationMetadata>
  > = comments.map((comment) => ({
    lineNumber: comment.lineNumber,
    metadata: comment,
    side: comment.side,
  }))

  if (pendingComment) {
    annotations.push({
      lineNumber: pendingComment.lineNumber,
      metadata: pendingComment,
      side: pendingComment.side,
    })
  }

  return annotations
}

function ReviewDiffPendingLineComment({
  comment,
}: {
  comment: PendingReviewDiffLineComment
}) {
  return (
    <LineCommentForm
      title={`Comment on ${comment.path}:L${comment.lineNumber} (${reviewDiffCommentSideLabel(comment.side)})`}
      onCancel={comment.onCancel}
      onSubmit={comment.onSubmit}
    />
  )
}

function ReviewDiffLineAnnotation({
  annotation,
}: {
  annotation: DiffLineAnnotation<ReviewDiffLineAnnotationMetadata>
}) {
  const comment = annotation.metadata
  if (!comment) return null

  if ((comment as PendingReviewDiffLineComment).kind === "pending") {
    return (
      <ReviewDiffPendingLineComment
        comment={comment as PendingReviewDiffLineComment}
      />
    )
  }

  const savedComment = comment as ComposerDiffLineComment

  return (
    <div className="my-1 ml-2 inline-flex max-w-[min(32rem,calc(100vw_-_5rem),90%)] items-center gap-1 rounded-full border border-amber-500/20 bg-amber-500/10 px-2 py-1 text-[11px] text-amber-800 dark:text-amber-200">
      <span className="shrink-0">💬</span>
      <span className="truncate">{savedComment.text}</span>
    </div>
  )
}

type FileReviewState = {
  openFiles: Array<string>
  stickyReviewFileValue: string
}

type FileReviewAction =
  | { type: "openFilesChanged"; openFiles: Array<string> }
  | { type: "cwdChanged" }
  | {
      type: "stickyReviewFileValueChanged"
      value: React.SetStateAction<string>
    }

const initialFileReviewState: FileReviewState = {
  openFiles: [],
  stickyReviewFileValue: "",
}

function applyStateAction<T>(current: T, value: React.SetStateAction<T>) {
  return typeof value === "function"
    ? (value as (current: T) => T)(current)
    : value
}

function fileReviewReducer(
  state: FileReviewState,
  action: FileReviewAction
): FileReviewState {
  switch (action.type) {
    case "openFilesChanged":
      return state.openFiles === action.openFiles
        ? state
        : { ...state, openFiles: action.openFiles }
    case "cwdChanged":
      return { ...state, openFiles: [], stickyReviewFileValue: "" }
    case "stickyReviewFileValueChanged": {
      const stickyReviewFileValue = applyStateAction(
        state.stickyReviewFileValue,
        action.value
      )
      return Object.is(state.stickyReviewFileValue, stickyReviewFileValue)
        ? state
        : { ...state, stickyReviewFileValue }
    }
    default:
      return state
  }
}

function reviewFileValue(file: GitChangeFile) {
  return `${file.status}:${file.previousPath || ""}:${file.path}`
}

function gitFileChangedLineCount(file: GitChangeFile) {
  return (
    gitFileLineChangeValue(file.linesAdded) +
    gitFileLineChangeValue(file.linesDeleted)
  )
}

function gitFileShouldPreviewPatch(file: GitChangeFile) {
  return (
    (typeof file.sizeBytes === "number" &&
      file.sizeBytes > GIT_REVIEW_FULL_CONTEXT_SIZE_THRESHOLD_BYTES) ||
    gitFileChangedLineCount(file) >
      GIT_REVIEW_FULL_CONTEXT_CHANGED_LINE_THRESHOLD
  )
}

type ReviewCommentProps = {
  diffLineComments: Array<ComposerDiffLineComment>
  onAddDiffLineComment: (
    comment: Omit<ComposerDiffLineComment, "cwd" | "id">
  ) => void
}

type FileReviewContentProps = GitScopedProps &
  ReviewCommentProps & {
    /** The history below the changes, in a repository. */
    history?: React.ReactNode
  }

export function FileReviewContent(props: FileReviewContentProps) {
  return useFileReviewContentView(props)
}

function useFileReviewContentView({
  viewerContextId,
  cwd,
  active,
  diffLineComments,
  history,
  onAddDiffLineComment,
  onOpenFile,
}: FileReviewContentProps) {
  const machineId = useMachineId()
  const normalizedCwd = normalizeCwd(cwd)
  const queryClient = useQueryClient()
  const isMobile = useIsMobile()
  const [state, dispatch] = React.useReducer(
    fileReviewReducer,
    initialFileReviewState
  )
  const { openFiles, stickyReviewFileValue } = state
  const diffStyle = useDiffStyle()
  const setStickyReviewFileValue: React.Dispatch<
    React.SetStateAction<string>
  > = (value) => {
    dispatch({ type: "stickyReviewFileValueChanged", value })
  }
  const changesScrollRef = React.useRef<HTMLDivElement>(null)
  const {
    bottomHeight: changesScrollBottomGradientHeight,
    onScroll: onChangesScrollGradientScroll,
    setScrollElement: setChangesScrollGradientElement,
    topHeight: changesScrollTopGradientHeight,
  } = useScrollGradients<HTMLDivElement>()
  const setChangesScrollElement = (element: HTMLDivElement | null) => {
    changesScrollRef.current = element
    setChangesScrollGradientElement(element)
  }
  const machineReadOnly = useMachineReadOnly()
  const previousNormalizedCwdRef = React.useRef(normalizedCwd)
  const filesQuery = useQuery({
    ...gitChangesQueryOptions({
      machineId,
      viewerContextId,
      cwd: normalizedCwd,
      scope: "files",
    }),
    enabled: Boolean(active && viewerContextId && normalizedCwd),
    select: selectGitFiles,
    notifyOnChangeProps: ["data", "isPending", "error"],
  })
  const branchAvailable = useMachineFeature("git-branch-files")
  const showsBranch = useChangesScope() === "branch" && branchAvailable
  const branchQuery = useQuery({
    ...gitBranchFilesQueryOptions({
      machineId,
      viewerContextId,
      cwd: normalizedCwd,
    }),
    enabled: Boolean(showsBranch && active && viewerContextId && normalizedCwd),
    notifyOnChangeProps: ["data", "isPending", "error"],
  })
  const base = showsBranch ? branchQuery.data?.base : undefined
  const files = filesQuery.data
  // The list on the screen: not committed, or all of the branch.
  const shownQuery = showsBranch ? branchQuery : filesQuery
  const listedFiles = showsBranch ? branchQuery.data?.files : files
  const shownFiles = listedFiles ?? []
  const changedFiles = Array.isArray(files) ? files : []
  const canStageAll = changedFiles.some(gitFileCanStage)
  const canUnstageAll = changedFiles.some(gitFileCanUnstage)
  const canDiscardAll = changedFiles.length > 0
  const [confirmNukeWorkingTreeOpen, setConfirmNukeWorkingTreeOpen] =
    React.useState(false)
  const bulkGitActionMutation = useMutation({
    mutationFn: async (action: ReviewBulkGitAction) => {
      const endpoint =
        action === "discard-all" || action === "nuke-working-tree"
          ? "/api/git-discard"
          : "/api/git-stage"
      return await fetchJson<GitActionResponse>(
        buildRequestUrl(endpoint, { machineId, contextId: viewerContextId }),
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            action,
            cwd: normalizedCwd,
          }),
        }
      )
    },
    onSuccess: async (_response, action) => {
      await invalidateGitQueries({
        queryClient,
        viewerContextId,
        cwd: normalizedCwd,
      })
      toast.success(reviewBulkGitActionSuccessLabel(action))
    },
    onError: (error, action) => {
      toast.error(
        getErrorMessage(error, reviewBulkGitActionErrorFallback(action))
      )
    },
  })

  React.useEffect(() => {
    if (previousNormalizedCwdRef.current === normalizedCwd) return
    previousNormalizedCwdRef.current = normalizedCwd

    dispatch({ type: "cwdChanged" })
  }, [normalizedCwd])

  const updateStickyReviewFileHeader = (
    scrollElement: HTMLDivElement | null
  ) => {
    setDerivedScrollState(
      setStickyReviewFileValue,
      getStuckScrollTriggerValue({
        getValue: (trigger) => trigger.dataset.reviewFileValue || "",
        scrollElement,
        selector: "[data-review-file-trigger]",
      })
    )
  }

  React.useEffect(() => {
    updateStickyReviewFileHeader(changesScrollRef.current)
  }, [openFiles])

  // `openFiles` can still name files that have no changes now.
  const anyFileOpen = shownFiles.some((file) =>
    openFiles.includes(reviewFileValue(file))
  )
  const closedFolders = useClosedDiffFolders(normalizedCwd)
  const setAllFilesOpen = (open: boolean) => {
    if (open) closedFolders.setClosed([])
    dispatch({
      type: "openFilesChanged",
      openFiles: open ? shownFiles.map(reviewFileValue) : [],
    })
  }

  const bulkActionPending = bulkGitActionMutation.isPending
  const bulkActionDisabled =
    bulkActionPending ||
    !viewerContextId ||
    !normalizedCwd ||
    typeof files === "undefined" ||
    files === null ||
    Boolean(filesQuery.error)
  const discardAllPending =
    bulkGitActionMutation.isPending &&
    bulkGitActionMutation.variables === "discard-all"
  const nukeWorkingTreePending =
    bulkGitActionMutation.isPending &&
    bulkGitActionMutation.variables === "nuke-working-tree"
  const stageAllPending =
    bulkGitActionMutation.isPending &&
    bulkGitActionMutation.variables === "stage-all"
  const unstageAllPending =
    bulkGitActionMutation.isPending &&
    bulkGitActionMutation.variables === "unstage-all"
  const runBulkGitAction = (action: ReviewBulkGitAction) => {
    bulkGitActionMutation.mutate(action)
  }
  const requestNukeWorkingTree = () => {
    setConfirmNukeWorkingTreeOpen(true)
  }
  const runConfirmedNukeWorkingTree = () => {
    bulkGitActionMutation.mutate("nuke-working-tree")
    setConfirmNukeWorkingTreeOpen(false)
  }

  const shownHistory =
    normalizedCwd && viewerContextId && files !== null && !filesQuery.error
      ? history
      : null

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      <GitChangesErrorToast
        viewerContextId={viewerContextId}
        cwd={normalizedCwd}
        active={active}
      />
      <ProjectFileIconSprite />
      <div
        className={cn(
          "flex shrink-0 flex-col justify-center gap-2 border-b border-border/70 bg-background p-2",
          // As high as with its buttons, also before they load.
          isMobile ? "min-h-[49px]" : "min-h-[45px]"
        )}
      >
        <fieldset disabled={machineReadOnly} className="contents">
          <GitPanelToolbar
            viewerContextId={viewerContextId}
            cwd={normalizedCwd}
            active={active}
          />
          <ChangesPrCard
            viewerContextId={viewerContextId}
            cwd={normalizedCwd}
            active={active}
          />
        </fieldset>
      </div>
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border/70 bg-background p-2">
        {branchAvailable ? (
          <ChangesScopeMenu base={base} />
        ) : (
          <span className={changesHeadingClassName}>Diffs</span>
        )}
        <div className="flex shrink-0 items-center justify-end gap-1">
          {shownFiles.length > 0 ? (
            <ToggleAllDiffsButton
              anyOpen={anyFileOpen}
              onToggle={() => setAllFilesOpen(!anyFileOpen)}
            />
          ) : null}
          {shownFiles.length > 0 ? <DiffTreeButton /> : null}
          {showsBranch ? null : (
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    variant="ghost"
                    size={isMobile ? "icon" : "icon-sm"}
                    aria-label="Diff actions"
                    disabled={bulkActionDisabled}
                  />
                }
              >
                {bulkActionPending ? (
                  <Spinner size="xs" />
                ) : (
                  <MoreHorizontalIcon className="size-4" />
                )}
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-52">
                <DropdownMenuGroup>
                  <DropdownMenuItem
                    disabled={bulkActionDisabled || !canStageAll}
                    onClick={() => runBulkGitAction("stage-all")}
                  >
                    {stageAllPending ? <Spinner size="xs" /> : <PlusIcon />}
                    Stage all
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    disabled={bulkActionDisabled || !canUnstageAll}
                    onClick={() => runBulkGitAction("unstage-all")}
                  >
                    {unstageAllPending ? <Spinner size="xs" /> : <MinusIcon />}
                    Unstage all
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    variant="destructive"
                    disabled={bulkActionDisabled || !canDiscardAll}
                    onClick={() => runBulkGitAction("discard-all")}
                  >
                    {discardAllPending ? <Spinner size="xs" /> : <Undo2Icon />}
                    Discard all
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    variant="destructive"
                    disabled={bulkActionDisabled}
                    onClick={requestNukeWorkingTree}
                  >
                    {nukeWorkingTreePending ? (
                      <Spinner size="xs" />
                    ) : (
                      <Trash2Icon />
                    )}
                    Nuke working tree
                  </DropdownMenuItem>
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          <DiffStyleToggle />
        </div>
      </div>
      <div
        className={cn(
          "relative min-h-0 flex-1",
          // The history is below it, at the bottom edge.
          shownHistory && "safe-bottom-none"
        )}
      >
        {/* Isolated, so the sticky file headers stay below the shadows. */}
        <div
          ref={setChangesScrollElement}
          data-near-view-root
          className="isolate safe-scroll-end h-full overflow-auto"
          onScroll={(event) => {
            updateStickyReviewFileHeader(event.currentTarget)
            onChangesScrollGradientScroll(event)
          }}
        >
          {!normalizedCwd ? (
            <GitSectionNote className="px-3 py-2.5">
              No directory selected.
            </GitSectionNote>
          ) : !viewerContextId ? (
            <GitSectionNote className="px-3 py-2.5">
              Waiting for viewer context…
            </GitSectionNote>
          ) : shownQuery.isPending && typeof listedFiles === "undefined" ? (
            <GitSectionNote className="px-3 py-2.5">
              <Spinner /> Loading changes…
            </GitSectionNote>
          ) : shownQuery.error ? (
            <GitSectionNote tone="destructive" className="px-3 py-2.5">
              {getErrorMessage(shownQuery.error, "Failed to load changes")}
            </GitSectionNote>
          ) : listedFiles === null ? (
            <GitSectionNote className="px-3 py-2.5">
              No git repository detected.
            </GitSectionNote>
          ) : showsBranch && !base ? (
            <GitSectionNote className="px-3 py-2.5">
              No main or master branch to compare with.
            </GitSectionNote>
          ) : shownFiles.length > 0 ? (
            <Accordion
              multiple
              value={openFiles}
              onValueChange={(nextOpenFiles, details) => {
                // An Option-click opens or closes all files.
                if (isAltChange(details)) {
                  setAllFilesOpen(nextOpenFiles.length > openFiles.length)
                } else {
                  dispatch({
                    type: "openFilesChanged",
                    openFiles: nextOpenFiles,
                  })
                }
              }}
              className="border-b border-border/80"
            >
              <DiffFileRows
                files={shownFiles}
                pathOf={(file) => file.path}
                folders={closedFolders}
              >
                {(file, _index, depth) => (
                  <ReviewFileAccordionItem
                    key={reviewFileValue(file)}
                    viewerContextId={viewerContextId}
                    cwd={normalizedCwd}
                    active={active}
                    base={base ?? undefined}
                    diffLineComments={diffLineComments}
                    diffStyle={diffStyle}
                    file={file}
                    depth={depth}
                    open={openFiles.includes(reviewFileValue(file))}
                    stuck={stickyReviewFileValue === reviewFileValue(file)}
                    onAddDiffLineComment={onAddDiffLineComment}
                    onOpenFile={onOpenFile}
                  />
                )}
              </DiffFileRows>
            </Accordion>
          ) : (
            <GitSectionNote className="px-3 py-2.5">
              {base ? `No changes since ${base.name}.` : "No changes."}
            </GitSectionNote>
          )}
        </div>
        <ScrollGradientOverlays
          bottomHeight={changesScrollBottomGradientHeight}
          topHeight={changesScrollTopGradientHeight}
        />
      </div>
      {shownHistory}
      <AlertDialog
        open={confirmNukeWorkingTreeOpen}
        onOpenChange={setConfirmNukeWorkingTreeOpen}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogMedia>
              <AlertTriangleIcon />
            </AlertDialogMedia>
            <AlertDialogTitle>Nuke working tree?</AlertDialogTitle>
            <AlertDialogDescription>
              This restores tracked files to HEAD and deletes untracked and
              ignored files in this repository. This cannot be undone from
              Smith.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={bulkActionDisabled}
              onClick={runConfirmedNukeWorkingTree}
            >
              Nuke working tree
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

function ReviewFileAccordionItem({
  viewerContextId,
  cwd,
  active,
  base,
  depth,
  diffLineComments,
  diffStyle,
  file,
  open,
  stuck,
  onAddDiffLineComment,
  onOpenFile,
}: GitScopedProps &
  ReviewCommentProps & {
    /** Show all changes since this base, not only what is not committed. */
    base: GitBranchBase | undefined
    /** Its depth in the tree of folders; undefined in the list. */
    depth: number | undefined
    diffStyle: DiffStyle
    file: GitChangeFile
    open: boolean
    stuck: boolean
  }) {
  const machineId = useMachineId()
  const normalizedCwd = normalizeCwd(cwd)
  const queryClient = useQueryClient()
  const value = reviewFileValue(file)
  const commentTabKey = reviewDiffCommentTabKey(file, base)
  const [commentTarget, setCommentTarget] =
    React.useState<ReviewDiffCommentTarget | null>(null)
  const [fullContextRequested, setFullContextRequested] = React.useState(false)
  const previewPatch = gitFileShouldPreviewPatch(file) && !fullContextRequested
  // With all files open, only the diffs near the view load and draw.
  const nearView = useNearView({
    lines: gitFileChangedLineCount(file),
    hold: Boolean(commentTarget),
  })
  const loadsDiff = Boolean(
    nearView.near && open && active && viewerContextId && normalizedCwd
  )
  const diffQuery = useQuery({
    ...gitFileDiffQueryOptions({
      machineId,
      viewerContextId,
      cwd: normalizedCwd,
      path: file.path,
      ...(base ? { base: base.commit, previousPath: file.previousPath } : {}),
    }),
    enabled: previewPatch && loadsDiff,
    notifyOnChangeProps: ["data", "isPending", "error"],
  })
  const reviewQuery = useQuery({
    ...gitFileReviewQueryOptions({
      machineId,
      viewerContextId,
      cwd: normalizedCwd,
      path: file.path,
      previousPath: file.previousPath,
      base: base?.commit,
    }),
    enabled: !previewPatch && loadsDiff,
    notifyOnChangeProps: ["data", "isPending", "error"],
  })
  const oldContent = reviewQuery.data?.oldContent ?? ""
  const newContent = reviewQuery.data?.newContent ?? ""
  const patch = diffQuery.data?.patch ?? ""
  const commentsForFile = diffLineComments.filter(
    (comment) =>
      comment.cwd === normalizedCwd && comment.tabKey === commentTabKey
  )
  const startLineComment = (range: SelectedLineRange) => {
    if (!onAddDiffLineComment) return
    const side = reviewDiffCommentSideFromRange(range)
    setCommentTarget({
      commit: base?.commit ?? "working-tree",
      lineNumber: reviewDiffCommentLineFromRange(range),
      mode: "head",
      path: reviewDiffCommentPath(file, side),
      shortHash: base ? `branch changes since ${base.name}` : "working tree",
      side,
      tabKey: commentTabKey,
      tabTitle: base ? "Branch changes" : "Working tree changes",
    })
  }
  const pendingComment: PendingReviewDiffLineComment | null = commentTarget
    ? {
        ...commentTarget,
        kind: "pending",
        onCancel: () => setCommentTarget(null),
        onSubmit: (text) => {
          onAddDiffLineComment({ ...commentTarget, text })
          setCommentTarget(null)
        },
      }
    : null
  const lineAnnotations = reviewDiffLineCommentAnnotations({
    comments: commentsForFile,
    pendingComment,
  })
  const commentableOptions = {
    enableGutterUtility: true,
    onGutterUtilityClick: startLineComment,
  }
  const themeOptions = useSmithDiffThemeOptions()
  const canStage = gitFileCanStage(file)
  const canUnstage = gitFileCanUnstage(file)

  const invalidateChangedFileQueries = async () => {
    await invalidateGitQueries({
      queryClient,
      viewerContextId,
      cwd: normalizedCwd,
    })
  }

  const stageMutation = useMutation({
    mutationFn: async (action: "stage" | "unstage") =>
      await fetchJson<GitActionResponse>(
        buildRequestUrl("/api/git-stage", {
          machineId,
          contextId: viewerContextId,
        }),
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            action,
            cwd: normalizedCwd,
            path: file.path,
            previousPath: file.previousPath,
          }),
        }
      ),
    onSuccess: async (_response, action) => {
      await queryClient.invalidateQueries({
        queryKey: smithQueryKeys.gitStatus(viewerContextId, normalizedCwd),
        exact: true,
        refetchType: "active",
      })
      await invalidateChangedFileQueries()
      toast.success(
        action === "unstage" ? "Unstaged changes" : "Staged changes",
        { description: file.path }
      )
    },
    onError: (error, action) => {
      toast.error(
        getErrorMessage(
          error,
          action === "unstage"
            ? "Failed to unstage changes"
            : "Failed to stage changes"
        )
      )
    },
  })

  const discardMutation = useMutation({
    mutationFn: async () =>
      await fetchJson<GitActionResponse>(
        buildRequestUrl("/api/git-discard", {
          machineId,
          contextId: viewerContextId,
        }),
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            cwd: normalizedCwd,
            path: file.path,
            previousPath: file.previousPath,
            status: file.status,
          }),
        }
      ),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: smithQueryKeys.gitStatus(viewerContextId, normalizedCwd),
        exact: true,
        refetchType: "active",
      })
      await invalidateChangedFileQueries()
      toast.success("Discarded changes", { description: file.path })
    },
    onError: (error) => {
      toast.error(getErrorMessage(error, "Failed to discard changes"))
    },
  })
  const actionPending = stageMutation.isPending || discardMutation.isPending

  React.useEffect(() => {
    setCommentTarget(null)
  }, [value, previewPatch, patch, oldContent, newContent])

  const gitActionDisabled = actionPending || !viewerContextId || !normalizedCwd
  const stagePending =
    stageMutation.isPending && stageMutation.variables === "stage"
  const unstagePending =
    stageMutation.isPending && stageMutation.variables === "unstage"

  const openFile = (event?: React.MouseEvent) => {
    event?.stopPropagation()
    onOpenFile?.(file.path, { pin: true })
  }

  const discardFileChanges = (event?: React.MouseEvent) => {
    event?.stopPropagation()
    discardMutation.mutate()
  }

  const stageFileChanges = (event?: React.MouseEvent) => {
    event?.stopPropagation()
    stageMutation.mutate("stage")
  }

  const unstageFileChanges = (event?: React.MouseEvent) => {
    event?.stopPropagation()
    stageMutation.mutate("unstage")
  }

  const trigger = (
    <AccordionPrimitive.Trigger
      data-review-file-trigger
      data-review-file-value={value}
      style={depth === undefined ? undefined : diffTreeIndent(depth)}
      className="group/review-file-trigger relative flex min-h-10 min-w-0 flex-1 items-center justify-between gap-3 rounded-none border border-transparent bg-background px-3 py-2 text-left text-[13px] font-medium transition-all outline-none hover:no-underline focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-disabled:pointer-events-none aria-disabled:opacity-50 **:data-[slot=accordion-trigger-icon]:ml-auto **:data-[slot=accordion-trigger-icon]:size-4 **:data-[slot=accordion-trigger-icon]:text-muted-foreground"
    >
      <span className="flex min-w-0 flex-1 items-center gap-2">
        {base ? (
          <BranchFileStatus status={file.status} />
        ) : (
          <GitFileStatus status={file.status} />
        )}
        <ProjectFileTypeIcon path={file.path} />
        <DiffFileName
          path={file.path}
          previousPath={file.previousPath}
          inTree={depth !== undefined}
        />
        <GitFileDiff file={file} />
      </span>
      <ChevronRightIcon
        data-slot="accordion-trigger-icon"
        className="pointer-events-none size-4 shrink-0 group-aria-expanded/review-file-trigger:hidden"
      />
      <ChevronDownIcon
        data-slot="accordion-trigger-icon"
        className="pointer-events-none hidden size-4 shrink-0 group-aria-expanded/review-file-trigger:inline"
      />
    </AccordionPrimitive.Trigger>
  )

  return (
    <AccordionItem value={value} className="border-border/70">
      <AccordionPrimitive.Header
        className={cn(
          "group/review-file-header sticky top-0 z-20 flex bg-background transition-shadow",
          stuck && "shadow-sm"
        )}
      >
        <ContextMenu>
          <ContextMenuTrigger render={trigger} />
          <ContextMenuContent className="w-48">
            <ContextMenuItem disabled={!onOpenFile} onClick={openFile}>
              <ArrowUpRightIcon />
              Open file
            </ContextMenuItem>
            {/* The branch is for review: a file can be committed. */}
            {base ? null : (
              <>
                <ContextMenuSeparator />
                <ContextMenuItem
                  disabled={gitActionDisabled || !canStage}
                  onClick={stageFileChanges}
                >
                  {stagePending ? <Spinner size="xs" /> : <PlusIcon />}
                  Stage changes
                </ContextMenuItem>
                <ContextMenuItem
                  disabled={gitActionDisabled || !canUnstage}
                  onClick={unstageFileChanges}
                >
                  {unstagePending ? <Spinner size="xs" /> : <MinusIcon />}
                  Unstage changes
                </ContextMenuItem>
                <ContextMenuItem
                  variant="destructive"
                  disabled={gitActionDisabled}
                  onClick={discardFileChanges}
                >
                  {discardMutation.isPending ? (
                    <Spinner size="xs" />
                  ) : (
                    <Undo2Icon />
                  )}
                  Discard changes
                </ContextMenuItem>
              </>
            )}
          </ContextMenuContent>
        </ContextMenu>
      </AccordionPrimitive.Header>
      <AccordionContent className="bg-background p-0">
        <div className="flex gap-2 border-b border-border/70 bg-card/40 p-2">
          {onOpenFile ? (
            <Button
              type="button"
              variant="outline"
              aria-label={`Open ${file.path}`}
              className="min-w-0 flex-1"
              onClick={openFile}
            >
              <ArrowUpRightIcon className="size-3.5" />
              <span>Open file</span>
            </Button>
          ) : null}
          {base ? null : (
            <>
              <Button
                type="button"
                variant="outline"
                aria-label={`Discard changes to ${file.path}`}
                className="min-w-0 flex-1 text-muted-foreground hover:text-destructive"
                disabled={actionPending || !viewerContextId || !normalizedCwd}
                onClick={discardFileChanges}
              >
                <Undo2Icon className="size-3.5" />
                <span>Discard</span>
              </Button>
              <Button
                type="button"
                variant="outline"
                aria-label={`Stage changes to ${file.path}`}
                className="min-w-0 flex-1 text-muted-foreground hover:text-emerald-500"
                disabled={
                  actionPending ||
                  !canStage ||
                  !viewerContextId ||
                  !normalizedCwd
                }
                onClick={stageFileChanges}
              >
                <PlusIcon className="size-3.5" />
                <span>Stage</span>
              </Button>
            </>
          )}
        </div>
        <NearView
          view={nearView}
          pending={previewPatch ? diffQuery.isPending : reviewQuery.isPending}
        >
          {previewPatch ? (
            diffQuery.isPending && !diffQuery.data ? (
              <div className="p-3">
                <GitSectionNote>
                  <Spinner /> Loading hunk…
                </GitSectionNote>
              </div>
            ) : diffQuery.error ? (
              <div className="p-3">
                <GitSectionNote tone="destructive">
                  {getErrorMessage(diffQuery.error, "Failed to load hunk")}
                </GitSectionNote>
              </div>
            ) : patch ? (
              <div>
                <div className="flex items-center justify-between gap-3 border-b border-border/70 bg-background px-3 py-2 text-xs text-muted-foreground">
                  <span>Showing changed hunks only for this large change.</span>
                  <Button
                    variant="outline"
                    className="shrink-0"
                    onClick={() => {
                      setFullContextRequested(true)
                    }}
                  >
                    Load full context
                  </Button>
                </div>
                <PatchDiff<ReviewDiffLineAnnotationMetadata>
                  patch={patch}
                  disableWorkerPool
                  lineAnnotations={lineAnnotations}
                  renderAnnotation={(annotation) => (
                    <ReviewDiffLineAnnotation annotation={annotation} />
                  )}
                  options={{
                    ...themeOptions,
                    diffStyle,
                    disableFileHeader: true,
                    ...commentableOptions,
                    overflow: "wrap",
                  }}
                />
              </div>
            ) : (
              <div className="p-3">
                <GitSectionNote>No line changes.</GitSectionNote>
              </div>
            )
          ) : reviewQuery.isPending && !reviewQuery.data ? (
            <div className="p-3">
              <GitSectionNote>
                <Spinner /> Loading hunk…
              </GitSectionNote>
            </div>
          ) : reviewQuery.error ? (
            <div className="p-3">
              <GitSectionNote tone="destructive">
                {getErrorMessage(reviewQuery.error, "Failed to load hunk")}
              </GitSectionNote>
            </div>
          ) : reviewQuery.data?.binary ? (
            <div className="p-3">
              <GitSectionNote>
                Binary file. Open the file to view it.
              </GitSectionNote>
            </div>
          ) : oldContent !== newContent ? (
            <MultiFileDiff<ReviewDiffLineAnnotationMetadata>
              oldFile={{
                name: file.previousPath || file.path,
                contents: oldContent,
              }}
              newFile={{
                name: file.path,
                contents: newContent,
              }}
              disableWorkerPool
              lineAnnotations={lineAnnotations}
              renderAnnotation={(annotation) => (
                <ReviewDiffLineAnnotation annotation={annotation} />
              )}
              options={{
                ...themeOptions,
                diffStyle,
                disableFileHeader: true,
                ...commentableOptions,
                overflow: "wrap",
              }}
            />
          ) : (
            <div className="p-3">
              <GitSectionNote>No line changes.</GitSectionNote>
            </div>
          )}
        </NearView>
      </AccordionContent>
    </AccordionItem>
  )
}
