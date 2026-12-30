import * as React from "react"
import {
  parsePatchFiles,
  type AnnotationSide,
  type FileDiffMetadata,
  type SelectedLineRange,
} from "@pierre/diffs"
import { FileDiff } from "@pierre/diffs/react"
import { Accordion as AccordionPrimitive } from "@base-ui/react/accordion"
import { ChevronDownIcon, ChevronRightIcon } from "lucide-react"
import { useQuery } from "@tanstack/react-query"

import {
  Accordion,
  AccordionContent,
  AccordionItem,
} from "@/components/ui/accordion"
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb"
import { Spinner } from "@/components/ui/spinner"
import { buildRequestUrl, fetchJson } from "@/features/smith/app-shell-utils"
import {
  DiffStyleToggle,
  ToggleAllDiffsButton,
  useDiffStyle,
  type DiffStyle,
} from "@/features/smith/diff-style"
import {
  DiffFileName,
  DiffFileRows,
  DiffTreeButton,
  diffTreeIndent,
  useClosedDiffFolders,
} from "@/features/smith/diff-tree"
import {
  ProjectFileIconSprite,
  ProjectFileTypeIcon,
} from "@/features/smith/right-sidebar-file-icons"
import {
  DiffLineCommentView,
  diffLineCommentAnnotations,
  type DiffLineCommentMetadata,
  type DiffLineCommentTarget,
  type PendingDiffLineComment,
} from "@/features/smith/diff-line-comments"
import { DiffWorkers } from "@/features/smith/diff-workers"
import { useDiffCommentReveal } from "@/features/smith/line-comment-reveal"
import { NearView, useNearView } from "@/features/smith/near-view"
import { isAltChange } from "@/features/smith/alt-change"
import { smithQueryKeys } from "@/features/smith/query-keys"
import { useSmithDiffThemeOptions } from "@/features/smith/smith-diff-theme"
import {
  getStuckScrollTriggerValue,
  setDerivedScrollState,
} from "@/features/smith/scroll-shadow-utils"
import {
  ScrollGradientOverlays,
  useScrollGradients,
} from "@/features/smith/scroll-gradient-utils"
import { GitSectionNote } from "@/features/smith/right-sidebar-section-note"
import { getErrorMessage } from "@/features/smith/right-sidebar-shared"
import type {
  GitCommitDiffTab,
  GitCommitDiffTabRequest,
} from "@/features/smith/right-sidebar-types"
import type { ComposerDiffLineComment } from "@/features/smith/app-shell-composer-state"
import "@/features/smith/agent/register"
import type { GitCommitDiffMode, GitCommitDiffResponse } from "@/lib/smith/api"
import { cn } from "@/lib/utils"
import { useMachineId } from "@/lib/smith/machine-context"
export { preloadProjectFileEditor } from "@/features/smith/right-sidebar-project-files"

const EMPTY_DIFF_LINE_COMMENTS: Array<ComposerDiffLineComment> = []

type GitCommitDiffData = Extract<GitCommitDiffResponse, { ok: true }>

function gitCommitDiffTabKey(
  commit: string,
  mode: GitCommitDiffMode,
  path = ""
) {
  return `commit-diff:${mode}:${commit}:${path}`
}

function pathBaseName(path: string) {
  const parts = path.split("/").filter(Boolean)
  return parts[parts.length - 1] || path
}

function gitCommitDiffTabTitle(request: GitCommitDiffTabRequest) {
  if (request.path) {
    const leftPath = request.previousPath || request.path
    const leftRevisionLabel =
      request.leftRevisionLabel ||
      (request.mode === "head" ? request.shortHash : `${request.shortHash}^`)
    const rightRevisionLabel =
      request.rightRevisionLabel ||
      (request.mode === "head" ? "HEAD" : request.shortHash)
    return `${pathBaseName(leftPath)} (${leftRevisionLabel}) → ${pathBaseName(
      request.path
    )} (${rightRevisionLabel})`
  }
  if (request.mode === "head") return `${request.shortHash}..HEAD`
  if (request.mode === "previous") {
    return `${request.shortHash}^..${request.shortHash}`
  }
  return `Diff ${request.shortHash}`
}

export function createGitCommitDiffTab(
  request: GitCommitDiffTabRequest
): GitCommitDiffTab {
  return {
    key: gitCommitDiffTabKey(request.commit, request.mode, request.path),
    commit: request.commit,
    shortHash: request.shortHash,
    title: gitCommitDiffTabTitle(request),
    mode: request.mode,
    ...(request.path ? { path: request.path } : {}),
    ...(request.previousPath ? { previousPath: request.previousPath } : {}),
    ...(request.leftRevisionLabel
      ? { leftRevisionLabel: request.leftRevisionLabel }
      : {}),
    ...(request.rightRevisionLabel
      ? { rightRevisionLabel: request.rightRevisionLabel }
      : {}),
  }
}

function commitFileDiffValue(fileDiff: FileDiffMetadata, index: number) {
  return `${index}:${fileDiff.prevName || ""}:${fileDiff.name}`
}

function commitFileDiffLineCounts(fileDiff: FileDiffMetadata) {
  return fileDiff.hunks.reduce(
    (counts, hunk) => ({
      additions: counts.additions + hunk.additionLines,
      deletions: counts.deletions + hunk.deletionLines,
    }),
    { additions: 0, deletions: 0 }
  )
}

function CommitDiffFileRenderer({
  comments,
  diffStyle,
  disableFileHeader = false,
  fileDiff,
  onStartComment,
  pendingComment,
}: {
  comments: Array<ComposerDiffLineComment>
  diffStyle: DiffStyle
  disableFileHeader?: boolean
  fileDiff: FileDiffMetadata
  onStartComment: (target: {
    lineNumber: number
    path: string
    side: AnnotationSide
  }) => void
  pendingComment?: PendingDiffLineComment | null
}) {
  const themeOptions = useSmithDiffThemeOptions()
  const startComment = (range: SelectedLineRange) =>
    onStartComment({
      lineNumber: Math.min(range.start, range.end),
      path: fileDiff.name,
      side: range.side || range.endSide || "additions",
    })

  return (
    <DiffWorkers>
      <FileDiff<DiffLineCommentMetadata>
        fileDiff={fileDiff}
        lineAnnotations={diffLineCommentAnnotations({
          comments,
          pendingComment,
        })}
        renderAnnotation={(annotation) => (
          <DiffLineCommentView annotation={annotation} />
        )}
        options={{
          ...themeOptions,
          diffStyle,
          disableFileHeader,
          enableGutterUtility: true,
          lineDiffType: "word-alt",
          lineHoverHighlight: "both",
          maxLineDiffLength: 1000,
          onGutterUtilityClick: startComment,
          onLineNumberClick: (line) =>
            startComment({
              start: line.lineNumber,
              end: line.lineNumber,
              side: line.annotationSide,
            }),
          overflow: "wrap",
        }}
      />
    </DiffWorkers>
  )
}

function CommitFileDiffAccordionItem({
  comments,
  depth,
  diffStyle,
  fileDiff,
  index,
  onStartComment,
  pendingComment,
  stuck,
}: {
  comments: Array<ComposerDiffLineComment>
  /** Its depth in the tree of folders; undefined in the list. */
  depth: number | undefined
  diffStyle: DiffStyle
  fileDiff: FileDiffMetadata
  index: number
  onStartComment: (target: {
    lineNumber: number
    path: string
    side: AnnotationSide
  }) => void
  pendingComment?: PendingDiffLineComment | null
  stuck: boolean
}) {
  const value = commitFileDiffValue(fileDiff, index)
  const counts = commitFileDiffLineCounts(fileDiff)
  // With all files open, only the diffs near the view draw.
  const reveal = useDiffCommentReveal()
  const nearView = useNearView({
    lines: counts.additions + counts.deletions,
    hold:
      Boolean(pendingComment) || comments.some(({ id }) => id === reveal?.id),
  })

  return (
    <AccordionItem value={value} className="border-border/70">
      <AccordionPrimitive.Header
        className={cn(
          "sticky top-0 z-20 flex bg-background transition-shadow",
          stuck && "shadow-sm"
        )}
      >
        <AccordionPrimitive.Trigger
          data-commit-file-trigger
          data-commit-file-value={value}
          style={depth === undefined ? undefined : diffTreeIndent(depth)}
          className="group/commit-file-trigger relative flex min-h-10 min-w-0 flex-1 items-center justify-between gap-3 rounded-none border border-transparent bg-background px-3 py-2 text-left text-[13px] font-medium transition outline-none hover:no-underline focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-disabled:pointer-events-none aria-disabled:opacity-50 **:data-[slot=accordion-trigger-icon]:ml-auto **:data-[slot=accordion-trigger-icon]:size-4 **:data-[slot=accordion-trigger-icon]:text-muted-foreground"
        >
          <span className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] items-center gap-3">
            <span className="flex min-w-0 items-center gap-2">
              <ProjectFileTypeIcon path={fileDiff.name} />
              <DiffFileName
                path={fileDiff.name}
                previousPath={fileDiff.prevName}
                inTree={depth !== undefined}
              />
            </span>
            <span className="inline-flex min-w-0 gap-2 justify-self-end whitespace-nowrap tabular-nums">
              {counts.additions > 0 ? (
                <span className="text-emerald-500">+{counts.additions}</span>
              ) : null}
              {counts.deletions > 0 ? (
                <span className="text-red-500">-{counts.deletions}</span>
              ) : null}
            </span>
          </span>
          <ChevronRightIcon
            data-slot="accordion-trigger-icon"
            className="pointer-events-none size-4 shrink-0 group-aria-expanded/commit-file-trigger:hidden"
          />
          <ChevronDownIcon
            data-slot="accordion-trigger-icon"
            className="pointer-events-none hidden size-4 shrink-0 group-aria-expanded/commit-file-trigger:inline"
          />
        </AccordionPrimitive.Trigger>
      </AccordionPrimitive.Header>
      <AccordionContent className="bg-background p-0">
        <NearView view={nearView}>
          <CommitDiffFileRenderer
            comments={comments}
            diffStyle={diffStyle}
            disableFileHeader
            fileDiff={fileDiff}
            onStartComment={onStartComment}
            pendingComment={pendingComment}
          />
        </NearView>
      </AccordionContent>
    </AccordionItem>
  )
}

function CommitSingleFileDiff({
  comments,
  diffStyle,
  onStartComment,
  patch,
  pendingComment,
}: {
  comments: Array<ComposerDiffLineComment>
  diffStyle: DiffStyle
  onStartComment: (target: {
    lineNumber: number
    path: string
    side: AnnotationSide
  }) => void
  patch: string
  pendingComment?: PendingDiffLineComment | null
}) {
  const fileDiff = React.useMemo(
    () => parsePatchFiles(patch).flatMap((parsed) => parsed.files)[0],
    [patch]
  )

  if (!fileDiff) {
    return (
      <div className="p-4">
        <GitSectionNote>No line changes.</GitSectionNote>
      </div>
    )
  }

  return (
    <div
      className="min-h-full text-xs"
      style={
        {
          "--diffs-font-family":
            'var(--font-mono, ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace)',
        } as React.CSSProperties
      }
    >
      <CommitDiffFileRenderer
        comments={comments}
        diffStyle={diffStyle}
        fileDiff={fileDiff}
        onStartComment={onStartComment}
        pendingComment={pendingComment}
      />
    </div>
  )
}

function CommitPatchDiffs({
  comments,
  diffStyle,
  fileDiffs,
  folders,
  onOpenFilesChange,
  onStartComment,
  onToggleAll,
  openFiles,
  pendingComment,
  stuckFileValue,
}: {
  comments: Array<ComposerDiffLineComment>
  diffStyle: DiffStyle
  onStartComment: (target: {
    lineNumber: number
    path: string
    side: AnnotationSide
  }) => void
  fileDiffs: Array<FileDiffMetadata>
  folders: ReturnType<typeof useClosedDiffFolders>
  openFiles: Array<string>
  onOpenFilesChange: (openFiles: Array<string>) => void
  onToggleAll: (open: boolean) => void
  pendingComment?: PendingDiffLineComment | null
  stuckFileValue: string
}) {
  if (fileDiffs.length === 0) {
    return (
      <div className="p-4">
        <GitSectionNote>No line changes.</GitSectionNote>
      </div>
    )
  }

  return (
    <div
      className="min-h-full text-xs"
      style={
        {
          "--diffs-font-family":
            'var(--font-mono, ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace)',
        } as React.CSSProperties
      }
    >
      <Accordion
        multiple
        value={openFiles}
        onValueChange={(nextOpenFiles, details) => {
          // An Option-click opens or closes all files.
          if (isAltChange(details))
            onToggleAll(nextOpenFiles.length > openFiles.length)
          else onOpenFilesChange(nextOpenFiles)
        }}
        className="border-b border-border/80"
      >
        <DiffFileRows
          files={fileDiffs}
          pathOf={(fileDiff) => fileDiff.name}
          folders={folders}
        >
          {(fileDiff, index, depth) => (
            <CommitFileDiffAccordionItem
              key={commitFileDiffValue(fileDiff, index)}
              comments={comments.filter(
                (comment) => comment.path === fileDiff.name
              )}
              depth={depth}
              diffStyle={diffStyle}
              fileDiff={fileDiff}
              index={index}
              onStartComment={onStartComment}
              pendingComment={
                pendingComment?.path === fileDiff.name ? pendingComment : null
              }
              stuck={stuckFileValue === commitFileDiffValue(fileDiff, index)}
            />
          )}
        </DiffFileRows>
      </Accordion>
    </div>
  )
}

function CommitDiffPathBreadcrumb({ path }: { path: string }) {
  const parts = path.split("/").filter(Boolean)

  if (parts.length === 0) return null

  return (
    <Breadcrumb title={path}>
      <BreadcrumbList className="flex-nowrap gap-1 font-mono text-xs whitespace-nowrap">
        {parts.map((part, index) => {
          const isLast = index === parts.length - 1
          const key = `${index}:${part}`

          return (
            <React.Fragment key={key}>
              {index > 0 ? (
                <BreadcrumbSeparator className="text-muted-foreground/60" />
              ) : null}
              <BreadcrumbItem className="min-w-0 shrink-0">
                {isLast ? (
                  <BreadcrumbPage className="max-w-80 truncate font-mono text-xs font-medium">
                    {part}
                  </BreadcrumbPage>
                ) : (
                  <span className="max-w-40 truncate text-muted-foreground">
                    {part}
                  </span>
                )}
              </BreadcrumbItem>
            </React.Fragment>
          )
        })}
      </BreadcrumbList>
    </Breadcrumb>
  )
}

function CommitDiffHeaderTitle({ tab }: { tab: GitCommitDiffTab }) {
  if (!tab.path) {
    return (
      <div className="min-w-0">
        <div className="truncate text-xs font-bold tracking-[0.04em] text-muted-foreground uppercase">
          Commit diff
        </div>
        <div className="mt-0.5 truncate font-mono text-xs text-muted-foreground">
          {tab.title}
        </div>
      </div>
    )
  }

  return (
    <div className="min-w-0 flex-1 overflow-x-auto">
      <CommitDiffPathBreadcrumb path={tab.path} />
    </div>
  )
}

export function CommitDiffContent({
  viewerContextId,
  cwd,
  active,
  diffLineComments,
  onAddDiffLineComment,
  tab,
}: {
  viewerContextId: string
  cwd: string
  active: boolean
  diffLineComments: Array<ComposerDiffLineComment>
  onAddDiffLineComment?: (
    comment: Omit<ComposerDiffLineComment, "cwd" | "id">
  ) => void
  tab: GitCommitDiffTab | undefined
}) {
  const machineId = useMachineId()
  const diffStyle = useDiffStyle()
  const [stickyCommitFileValue, setStickyCommitFileValue] = React.useState("")
  const [commentTarget, setCommentTarget] =
    React.useState<DiffLineCommentTarget | null>(null)
  const diffScrollRef = React.useRef<HTMLDivElement>(null)
  const {
    bottomHeight: diffScrollBottomGradientHeight,
    onScroll: onDiffScrollGradientScroll,
    setScrollElement: setDiffScrollGradientElement,
    topHeight: diffScrollTopGradientHeight,
  } = useScrollGradients<HTMLDivElement>()
  const setDiffScrollElement = (element: HTMLDivElement | null) => {
    diffScrollRef.current = element
    setDiffScrollGradientElement(element)
  }
  const updateStickyCommitFileHeader = (
    scrollElement: HTMLDivElement | null
  ) => {
    setDerivedScrollState(
      setStickyCommitFileValue,
      getStuckScrollTriggerValue({
        getValue: (trigger) => trigger.dataset.commitFileValue || "",
        scrollElement,
        selector: "[data-commit-file-trigger]",
      })
    )
  }
  const diffQuery = useQuery({
    queryKey: tab
      ? smithQueryKeys.gitCommitDiff(
          viewerContextId,
          cwd,
          tab.commit,
          tab.mode,
          tab.path,
          tab.previousPath
        )
      : ["smith", "git-commit-diff", viewerContextId, cwd, "", ""],
    queryFn: () =>
      fetchJson<GitCommitDiffData>(
        buildRequestUrl(
          `/api/git-commit-diff?cwd=${encodeURIComponent(cwd)}&commit=${encodeURIComponent(
            tab?.commit || ""
          )}&mode=${encodeURIComponent(tab?.mode || "commit")}${
            tab?.path ? `&path=${encodeURIComponent(tab.path)}` : ""
          }${
            tab?.previousPath
              ? `&previousPath=${encodeURIComponent(tab.previousPath)}`
              : ""
          }`,
          { machineId, contextId: viewerContextId }
        )
      ),
    enabled: Boolean(active && viewerContextId && cwd && tab?.commit),
    notifyOnChangeProps: ["data", "isPending", "error"],
  })

  const commentsForTab = tab
    ? diffLineComments.filter(
        (comment) =>
          comment.tabKey === tab.key &&
          comment.commit === tab.commit &&
          comment.mode === tab.mode
      )
    : EMPTY_DIFF_LINE_COMMENTS
  const startLineComment = (lineTarget: {
    lineNumber: number
    path: string
    side: AnnotationSide
  }) => {
    if (!tab || !onAddDiffLineComment) return
    setCommentTarget({
      commit: tab.commit,
      lineNumber: lineTarget.lineNumber,
      mode: tab.mode,
      path: lineTarget.path,
      shortHash: tab.shortHash,
      side: lineTarget.side,
      tabKey: tab.key,
      tabTitle: tab.title,
      commitTab: tab,
    })
  }
  // The files of a whole commit; the diff of one file has no list.
  const patch = tab?.path ? undefined : diffQuery.data?.patch
  // Parsed once: a new object for a file draws all its lines again, and a
  // scroll renders this component.
  const fileDiffs = React.useMemo(
    () =>
      patch ? parsePatchFiles(patch).flatMap((parsed) => parsed.files) : [],
    [patch]
  )
  // The first file is open until the user changes something.
  const [chosenOpenFiles, setChosenOpenFiles] = React.useState<{
    tabKey: string
    files: Array<string>
  } | null>(null)
  const openFiles =
    chosenOpenFiles && chosenOpenFiles.tabKey === tab?.key
      ? chosenOpenFiles.files
      : fileDiffs.slice(0, 1).map(commitFileDiffValue)
  const setOpenFiles = (files: Array<string>) => {
    if (tab) setChosenOpenFiles({ tabKey: tab.key, files })
  }
  const closedFolders = useClosedDiffFolders(tab?.key ?? "")
  const setAllFilesOpen = (open: boolean) => {
    if (open) closedFolders.setClosed([])
    setOpenFiles(open ? fileDiffs.map(commitFileDiffValue) : [])
  }
  // A click on a comment in the composer: open the file of the comment.
  const reveal = useDiffCommentReveal()
  const openRevealedFile = React.useEffectEvent((path: string) => {
    const index = fileDiffs.findIndex(({ name }) => name === path)
    if (index < 0) return
    closedFolders.setClosed([])
    const value = commitFileDiffValue(fileDiffs[index], index)
    if (!openFiles.includes(value)) setOpenFiles([...openFiles, value])
  })
  React.useEffect(() => {
    if (reveal?.commitTab && reveal.commitTab.key === tab?.key)
      openRevealedFile(reveal.path)
  }, [fileDiffs, reveal, tab?.key])

  const pendingComment: PendingDiffLineComment | null = commentTarget
    ? {
        ...commentTarget,
        kind: "pending",
        onCancel: () => setCommentTarget(null),
        onSubmit: (text) => {
          onAddDiffLineComment?.({ ...commentTarget, text })
          setCommentTarget(null)
        },
      }
    : null

  React.useEffect(() => {
    setCommentTarget(null)
    setDerivedScrollState<string>(setStickyCommitFileValue, "")
    updateStickyCommitFileHeader(diffScrollRef.current)
  }, [tab?.key, diffQuery.data?.patch])

  React.useEffect(() => {
    updateStickyCommitFileHeader(diffScrollRef.current)
  }, [chosenOpenFiles])

  if (!tab) {
    return (
      <div className="flex h-full items-center justify-center p-6 text-center text-sm text-muted-foreground">
        Select a commit diff tab.
      </div>
    )
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      <ProjectFileIconSprite />
      <div className="flex min-h-10 shrink-0 items-center justify-between gap-2 border-b border-border/70 bg-background p-2">
        <CommitDiffHeaderTitle tab={tab} />
        <div className="flex shrink-0 items-center gap-1">
          {fileDiffs.length > 0 ? (
            <ToggleAllDiffsButton
              anyOpen={openFiles.length > 0}
              onToggle={() => setAllFilesOpen(openFiles.length === 0)}
            />
          ) : null}
          {fileDiffs.length > 0 ? <DiffTreeButton /> : null}
          <DiffStyleToggle />
        </div>
      </div>
      <div className="relative min-h-0 flex-1">
        {/* Isolated, so the sticky file headers stay below the shadows. */}
        <div
          ref={setDiffScrollElement}
          data-near-view-root
          className="isolate safe-scroll-end h-full overflow-auto"
          onScroll={(event) => {
            updateStickyCommitFileHeader(event.currentTarget)
            onDiffScrollGradientScroll(event)
          }}
        >
          {diffQuery.isPending && !diffQuery.data ? (
            <div className="p-4">
              <GitSectionNote>
                <Spinner /> Loading commit diff…
              </GitSectionNote>
            </div>
          ) : diffQuery.error ? (
            <div className="p-4">
              <GitSectionNote tone="destructive">
                {getErrorMessage(diffQuery.error, "Failed to load commit diff")}
              </GitSectionNote>
            </div>
          ) : diffQuery.data?.patch && tab.path ? (
            <CommitSingleFileDiff
              comments={commentsForTab.filter((comment) => {
                if (!tab.path) return true
                return (
                  comment.path === tab.path || comment.path === tab.previousPath
                )
              })}
              diffStyle={diffStyle}
              onStartComment={startLineComment}
              patch={diffQuery.data.patch}
              pendingComment={pendingComment}
            />
          ) : diffQuery.data?.patch ? (
            <CommitPatchDiffs
              comments={commentsForTab}
              diffStyle={diffStyle}
              fileDiffs={fileDiffs}
              folders={closedFolders}
              onToggleAll={setAllFilesOpen}
              openFiles={openFiles}
              onOpenFilesChange={setOpenFiles}
              onStartComment={startLineComment}
              pendingComment={pendingComment}
              stuckFileValue={stickyCommitFileValue}
            />
          ) : (
            <div className="p-4">
              <GitSectionNote>No line changes.</GitSectionNote>
            </div>
          )}
        </div>
        <ScrollGradientOverlays
          bottomHeight={diffScrollBottomGradientHeight}
          topHeight={diffScrollTopGradientHeight}
        />
      </div>
    </div>
  )
}
