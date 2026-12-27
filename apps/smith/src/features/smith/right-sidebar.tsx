import * as React from "react"
import {
  FileDiff as FileDiffInstance,
  parsePatchFiles,
  type AnnotationSide,
  type DiffLineAnnotation,
  type FileDiffMetadata,
  type FileDiffOptions,
} from "@pierre/diffs"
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
import {
  FilePathBreadcrumb,
  ProjectFileContent,
  ProjectFilesWorkspace,
  ProjectFileTreePane,
  ProjectOpenFileDialog,
  RightSidebarTabStrip,
  projectFileTreeQueryOptions,
  type ProjectFilesPreviewMode,
} from "@/features/smith/right-sidebar-project-files"
import { Spinner } from "@/components/ui/spinner"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { buildRequestUrl, fetchJson } from "@/features/smith/app-shell-utils"
import {
  useMachineFeature,
  useMachineFeatureCheck,
} from "@/features/smith/machine-store"
import { smithQueryKeys } from "@/features/smith/query-keys"
import { GitPanelErrorToasts } from "@/features/smith/right-sidebar-git-toolbar"
import { useSmithDiffThemeOptions } from "@/features/smith/smith-diff-theme"
import { GitCommitsSection } from "@/features/smith/right-sidebar-git-commits"
import { GitChangesTabCount } from "@/features/smith/right-sidebar-git-header-actions"
import { FileReviewContent } from "@/features/smith/right-sidebar-git-review"
import {
  getStuckScrollTriggerValue,
  setDerivedScrollState,
} from "@/features/smith/scroll-shadow-utils"
import {
  ScrollGradientOverlays,
  useScrollGradients,
} from "@/features/smith/scroll-gradient-utils"
import { GitSectionNote } from "@/features/smith/right-sidebar-section-note"
import {
  getErrorMessage,
  normalizeCwd,
} from "@/features/smith/right-sidebar-shared"
import type {
  OpenProjectFileOptions,
  GitCommitDiffTab,
  GitCommitDiffTabRequest,
  RightSidebarPluginTabId,
  RightSidebarProps,
  RightSidebarTabValue,
} from "@/features/smith/right-sidebar-types"
import { isPluginRightSidebarTab } from "@/features/smith/right-sidebar-types"
import { rightSidebarPluginTabs } from "@/features/smith/plugins/registry"
import {
  applyTabRowChange,
  selectedSidebarItem,
  selectedTabRowItem,
  sidebarItemChange,
  tabRowItemChange,
  type TabRowItem,
} from "@/features/smith/tab-row"
import { useIsMobile } from "@/hooks/use-mobile"
import { useElementWidth } from "@/hooks/use-element-width"
import {
  MOBILE_BROWSER_TAB_STORAGE_KEY,
  MOBILE_TERMINAL_TAB_STORAGE_KEY,
  RIGHT_SIDEBAR_CLOSED_PLUGIN_TABS_STORAGE_KEY,
  RIGHT_SIDEBAR_FILES_TAB_STORAGE_KEY,
  RIGHT_SIDEBAR_GITHUB_TAB_STORAGE_KEY,
  RIGHT_SIDEBAR_HISTORY_TAB_STORAGE_KEY,
  RIGHT_SIDEBAR_LINEAR_TAB_STORAGE_KEY,
  safeLocalStorageGetItem,
  safeLocalStorageSetItem,
} from "@/lib/smith"
import type { ComposerDiffLineComment } from "@/features/smith/app-shell-composer-state"
import "@/features/smith/agent/register"
import { useAgentExtensions } from "@/features/smith/agent/agent-extensions"
import { BrowserPanel } from "@/features/smith/agent/browser-panel"
import { useAgentBrowserUse } from "@/features/smith/agent/browser-use"
import { usePreviewAddress } from "@/features/smith/agent/browser-preview"
import { GitHubPanel } from "@/features/smith/right-sidebar-github"
import {
  LinearMarkIcon,
  LinearPanel,
} from "@/features/smith/right-sidebar-linear"
import { useGitHubRepo } from "@/features/smith/right-sidebar-issues-data"
import type { GitCommitDiffMode, GitCommitDiffResponse } from "@/lib/smith/api"
import { cn } from "@/lib/utils"
import { useMachineId } from "@/lib/smith/machine-context"
export { preloadProjectFileEditor } from "@/features/smith/right-sidebar-project-files"

type GitCommitDiffData = Extract<GitCommitDiffResponse, { ok: true }>
type CommitDiffStyle = "unified" | "split"

const EMPTY_RIGHT_SIDEBAR_DIFF_LINE_COMMENTS: Array<ComposerDiffLineComment> =
  []
const EMPTY_RIGHT_SIDEBAR_FILE_TABS: NonNullable<
  RightSidebarProps["fileTabs"]
> = []

type CommitDiffCommentTarget = Omit<
  ComposerDiffLineComment,
  "cwd" | "id" | "kind" | "text"
>

type PendingCommitDiffLineComment = CommitDiffCommentTarget & {
  kind: "pending"
  onCancel: () => void
  onSubmit: (text: string) => void
}

type CommitDiffLineAnnotationMetadata =
  | ComposerDiffLineComment
  | PendingCommitDiffLineComment

// The Files and GitHub tabs are closed until the user adds them with the +
// button. The choice is for the window, not for one agent.
// The narrowest file view next to the narrowest tree (220 px).
const FILE_WITH_TREE_MIN_WIDTH = 280 + 220

function useStoredTabOpen(key: string) {
  const [open, setOpenState] = React.useState(
    () => safeLocalStorageGetItem(key) === "1"
  )
  const setOpen = (next: boolean) => {
    setOpenState(next)
    safeLocalStorageSetItem(key, next ? "1" : "0")
  }
  return [open, setOpen] as const
}

function readStoredHistoryAsTab() {
  return safeLocalStorageGetItem(RIGHT_SIDEBAR_HISTORY_TAB_STORAGE_KEY) === "1"
}

function storeHistoryAsTab(historyAsTab: boolean) {
  safeLocalStorageSetItem(
    RIGHT_SIDEBAR_HISTORY_TAB_STORAGE_KEY,
    historyAsTab ? "1" : "0"
  )
}

function readClosedPluginTabIds(): ReadonlySet<string> {
  const value = safeLocalStorageGetItem(
    RIGHT_SIDEBAR_CLOSED_PLUGIN_TABS_STORAGE_KEY
  )
  if (!value) return new Set()
  try {
    const parsed = JSON.parse(value) as unknown
    return new Set(
      Array.isArray(parsed)
        ? parsed.filter((id): id is string => typeof id === "string")
        : []
    )
  } catch {
    return new Set()
  }
}

function storeClosedPluginTabIds(ids: ReadonlySet<string>) {
  safeLocalStorageSetItem(
    RIGHT_SIDEBAR_CLOSED_PLUGIN_TABS_STORAGE_KEY,
    JSON.stringify([...ids])
  )
}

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

function createGitCommitDiffTab(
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

type RightSidebarLocalState = {
  uncontrolledActiveTab: RightSidebarTabValue
  inlineActiveFilePath: string
  openFileDialogOpen: boolean
  commitDiffTabs: Array<GitCommitDiffTab>
}

type RightSidebarLocalAction =
  | { type: "set-active-tab"; tab: RightSidebarTabValue }
  | { type: "set-inline-active-file"; path: string }
  | { type: "set-open-file-dialog-open"; open: boolean }
  | { type: "upsert-commit-diff-tab"; tab: GitCommitDiffTab }
  | {
      type: "close-commit-diff-keys"
      keys: Array<string>
      /** The shown commit diff closes, and no other tab can show. */
      leaveTab: boolean
    }
  | { type: "close-other-commit-diffs"; key: string }
  | { type: "reorder-commit-diffs"; keys: Array<string> }
  | { type: "reset-navigation"; resetActiveTab: boolean }

const initialRightSidebarLocalState = {
  uncontrolledActiveTab: "review",
  inlineActiveFilePath: "",
  openFileDialogOpen: false,
  commitDiffTabs: [],
} satisfies RightSidebarLocalState

function rightSidebarLocalReducer(
  state: RightSidebarLocalState,
  action: RightSidebarLocalAction
): RightSidebarLocalState {
  switch (action.type) {
    case "set-active-tab":
      return { ...state, uncontrolledActiveTab: action.tab }
    case "set-inline-active-file":
      return { ...state, inlineActiveFilePath: action.path }
    case "set-open-file-dialog-open":
      return { ...state, openFileDialogOpen: action.open }
    case "upsert-commit-diff-tab":
      return {
        ...state,
        commitDiffTabs: state.commitDiffTabs.some(
          (existing) => existing.key === action.tab.key
        )
          ? state.commitDiffTabs.map((existing) =>
              existing.key === action.tab.key ? action.tab : existing
            )
          : [...state.commitDiffTabs, action.tab],
        uncontrolledActiveTab: "commit-diff",
      }
    case "close-commit-diff-keys": {
      const keySet = new Set(action.keys)
      return {
        ...state,
        commitDiffTabs: state.commitDiffTabs.filter(
          (tab) => !keySet.has(tab.key)
        ),
        uncontrolledActiveTab:
          action.leaveTab && state.uncontrolledActiveTab === "commit-diff"
            ? "review"
            : state.uncontrolledActiveTab,
      }
    }
    case "close-other-commit-diffs":
      return {
        ...state,
        commitDiffTabs: state.commitDiffTabs.filter(
          (tab) => tab.key === action.key
        ),
        uncontrolledActiveTab: "commit-diff",
      }
    case "reorder-commit-diffs": {
      const byKey = new Map(state.commitDiffTabs.map((tab) => [tab.key, tab]))
      const ordered = action.keys.flatMap((key) => {
        const tab = byKey.get(key)
        return tab ? [tab] : []
      })
      const keySet = new Set(action.keys)
      const missing = state.commitDiffTabs.filter((tab) => !keySet.has(tab.key))
      return { ...state, commitDiffTabs: [...ordered, ...missing] }
    }
    case "reset-navigation":
      return {
        ...state,
        inlineActiveFilePath: "",
        commitDiffTabs: [],
        uncontrolledActiveTab: action.resetActiveTab
          ? "review"
          : state.uncontrolledActiveTab,
      }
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

function commitDiffCommentSideLabel(side: AnnotationSide) {
  return side === "deletions" ? "old" : "new"
}

function commitDiffLineCommentAnnotations({
  comments,
  pendingComment,
}: {
  comments: Array<ComposerDiffLineComment>
  pendingComment?: PendingCommitDiffLineComment | null
}): Array<DiffLineAnnotation<CommitDiffLineAnnotationMetadata>> {
  const annotations: Array<
    DiffLineAnnotation<CommitDiffLineAnnotationMetadata>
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

function assignClassName(element: HTMLElement, className: string) {
  for (const classItem of className.split(/\s+/)) {
    if (classItem) element.classList.add(classItem)
  }
}

function renderPendingCommitDiffLineComment(
  pendingComment: PendingCommitDiffLineComment
) {
  const form = document.createElement("form")
  assignClassName(
    form,
    "m-2 w-[calc(100%_-_1rem)] max-w-[38rem] rounded-lg border border-border/70 bg-background p-2 shadow-sm"
  )

  const header = document.createElement("div")
  assignClassName(
    header,
    "mb-2 flex min-w-0 items-center justify-between gap-2 text-xs text-muted-foreground"
  )

  const label = document.createElement("span")
  label.textContent = `Comment on ${pendingComment.path}:L${pendingComment.lineNumber} (${commitDiffCommentSideLabel(pendingComment.side)})`
  assignClassName(label, "min-w-0 truncate")

  const cancelButton = document.createElement("button")
  cancelButton.type = "button"
  cancelButton.textContent = "×"
  cancelButton.setAttribute("aria-label", "Cancel line comment")
  assignClassName(
    cancelButton,
    "inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
  )
  cancelButton.addEventListener("click", () => pendingComment.onCancel())

  header.append(label, cancelButton)

  const textarea = document.createElement("textarea")
  textarea.rows = 2
  textarea.placeholder = "Add a note for the prompt…"
  assignClassName(
    textarea,
    "flex min-h-16 w-full resize-none rounded-lg border border-input bg-transparent px-2.5 py-2 text-sm outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
  )
  textarea.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault()
      submit()
    }
    if (event.key === "Escape") {
      event.preventDefault()
      pendingComment.onCancel()
    }
  })

  const footer = document.createElement("div")
  assignClassName(footer, "mt-2 flex flex-wrap justify-end gap-2")

  const secondaryCancelButton = document.createElement("button")
  secondaryCancelButton.type = "button"
  secondaryCancelButton.textContent = "Cancel"
  assignClassName(
    secondaryCancelButton,
    "inline-flex h-8 items-center rounded-md px-3 text-sm hover:bg-muted"
  )
  secondaryCancelButton.addEventListener("click", () =>
    pendingComment.onCancel()
  )

  const submitButton = document.createElement("button")
  submitButton.type = "submit"
  submitButton.textContent = "Add to prompt"
  assignClassName(
    submitButton,
    "inline-flex h-8 items-center rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground disabled:pointer-events-none disabled:opacity-50"
  )

  function syncSubmitDisabled() {
    submitButton.disabled = textarea.value.trim().length === 0
  }

  function submit() {
    const text = textarea.value.trim()
    if (!text) return
    pendingComment.onSubmit(text)
  }

  textarea.addEventListener("input", syncSubmitDisabled)
  form.addEventListener("submit", (event) => {
    event.preventDefault()
    submit()
  })

  footer.append(secondaryCancelButton, submitButton)
  form.append(header, textarea, footer)
  syncSubmitDisabled()
  window.setTimeout(() => textarea.focus(), 0)
  return form
}

function renderCommitDiffLineAnnotation(
  annotation: DiffLineAnnotation<CommitDiffLineAnnotationMetadata>
) {
  const comment = annotation.metadata
  if (!comment) return undefined

  if ((comment as PendingCommitDiffLineComment).kind === "pending") {
    return renderPendingCommitDiffLineComment(
      comment as PendingCommitDiffLineComment
    )
  }

  const savedComment = comment as ComposerDiffLineComment
  const wrapper = document.createElement("div")
  assignClassName(
    wrapper,
    "my-1 ml-2 inline-flex max-w-[min(32rem,calc(100vw_-_5rem),90%)] items-center gap-1 rounded-full border border-amber-500/20 bg-amber-500/10 px-2 py-1 text-[11px] text-amber-800 dark:text-amber-200"
  )

  const icon = document.createElement("span")
  icon.textContent = "💬"
  assignClassName(icon, "shrink-0")

  const text = document.createElement("span")
  text.textContent = savedComment.text
  assignClassName(text, "truncate")

  wrapper.append(icon, text)
  return wrapper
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
  diffStyle: CommitDiffStyle
  disableFileHeader?: boolean
  fileDiff: FileDiffMetadata
  onStartComment: (target: {
    lineNumber: number
    path: string
    side: AnnotationSide
  }) => void
  pendingComment?: PendingCommitDiffLineComment | null
}) {
  const [container, setContainer] = React.useState<HTMLElement | null>(null)
  const instanceRef =
    React.useRef<FileDiffInstance<CommitDiffLineAnnotationMetadata> | null>(
      null
    )
  const lineAnnotations = commitDiffLineCommentAnnotations({
    comments,
    pendingComment,
  })
  const themeOptions = useSmithDiffThemeOptions()
  const options = {
    ...themeOptions,
    diffStyle,
    disableFileHeader,
    enableGutterUtility: true,
    lineDiffType: "word-alt",
    lineHoverHighlight: "both",
    maxLineDiffLength: 1000,
    onGutterUtilityClick: (range) => {
      onStartComment({
        lineNumber: Math.min(range.start, range.end),
        path: fileDiff.name,
        side: (range.side || range.endSide || "additions") as AnnotationSide,
      })
    },
    onLineNumberClick: (props) => {
      onStartComment({
        lineNumber: props.lineNumber,
        path: fileDiff.name,
        side: props.annotationSide,
      })
    },
    overflow: "wrap",
    renderAnnotation: renderCommitDiffLineAnnotation,
  } satisfies FileDiffOptions<CommitDiffLineAnnotationMetadata>

  React.useLayoutEffect(() => {
    if (!container) return

    const existing = instanceRef.current
    if (existing) {
      existing.setOptions(options)
      existing.render({
        containerWrapper: container,
        fileDiff,
        forceRender: true,
        lineAnnotations,
      })
      return
    }

    const instance = new FileDiffInstance<CommitDiffLineAnnotationMetadata>(
      options,
      undefined,
      false
    )
    instanceRef.current = instance
    instance.render({
      containerWrapper: container,
      fileDiff,
      lineAnnotations,
    })
  })

  React.useLayoutEffect(
    () => () => {
      instanceRef.current?.cleanUp()
      instanceRef.current = null
    },
    []
  )

  return React.createElement("div", {
    ref: setContainer,
  })
}

function CommitFileDiffAccordionItem({
  comments,
  diffStyle,
  fileDiff,
  index,
  onStartComment,
  pendingComment,
  stuck,
}: {
  comments: Array<ComposerDiffLineComment>
  diffStyle: CommitDiffStyle
  fileDiff: FileDiffMetadata
  index: number
  onStartComment: (target: {
    lineNumber: number
    path: string
    side: AnnotationSide
  }) => void
  pendingComment?: PendingCommitDiffLineComment | null
  stuck: boolean
}) {
  const value = commitFileDiffValue(fileDiff, index)
  const counts = commitFileDiffLineCounts(fileDiff)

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
          className="group/commit-file-trigger relative flex min-h-10 min-w-0 flex-1 items-center justify-between gap-3 rounded-none border border-transparent bg-background px-3 py-2 text-left text-[13px] font-medium transition-all outline-none hover:no-underline focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-disabled:pointer-events-none aria-disabled:opacity-50 **:data-[slot=accordion-trigger-icon]:ml-auto **:data-[slot=accordion-trigger-icon]:size-4 **:data-[slot=accordion-trigger-icon]:text-muted-foreground"
        >
          <span className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] items-baseline gap-3">
            <span className="min-w-0 truncate text-left">
              {fileDiff.prevName ? (
                <>
                  <span className="text-muted-foreground">
                    {fileDiff.prevName}
                  </span>
                  <span className="text-muted-foreground/70"> → </span>
                  <span>{fileDiff.name}</span>
                </>
              ) : (
                fileDiff.name
              )}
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
        <CommitDiffFileRenderer
          comments={comments}
          diffStyle={diffStyle}
          disableFileHeader
          fileDiff={fileDiff}
          onStartComment={onStartComment}
          pendingComment={pendingComment}
        />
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
  diffStyle: CommitDiffStyle
  onStartComment: (target: {
    lineNumber: number
    path: string
    side: AnnotationSide
  }) => void
  patch: string
  pendingComment?: PendingCommitDiffLineComment | null
}) {
  const fileDiff = parsePatchFiles(patch).flatMap((parsed) => parsed.files)[0]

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
  onStartComment,
  patch,
  pendingComment,
  stuckFileValue,
}: {
  comments: Array<ComposerDiffLineComment>
  diffStyle: CommitDiffStyle
  onStartComment: (target: {
    lineNumber: number
    path: string
    side: AnnotationSide
  }) => void
  patch: string
  pendingComment?: PendingCommitDiffLineComment | null
  stuckFileValue: string
}) {
  const fileDiffs = parsePatchFiles(patch).flatMap((parsed) => parsed.files)
  const firstValue = fileDiffs[0]
    ? commitFileDiffValue(fileDiffs[0], 0)
    : undefined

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
        defaultValue={firstValue ? [firstValue] : []}
        className="border-b border-border/80"
      >
        {fileDiffs.map((fileDiff, index) => (
          <CommitFileDiffAccordionItem
            key={commitFileDiffValue(fileDiff, index)}
            comments={comments.filter(
              (comment) => comment.path === fileDiff.name
            )}
            diffStyle={diffStyle}
            fileDiff={fileDiff}
            index={index}
            onStartComment={onStartComment}
            pendingComment={
              pendingComment?.path === fileDiff.name ? pendingComment : null
            }
            stuck={stuckFileValue === commitFileDiffValue(fileDiff, index)}
          />
        ))}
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

function CommitDiffContent({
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
  const [diffStyle, setDiffStyle] = React.useState<CommitDiffStyle>("unified")
  const [stickyCommitFileValue, setStickyCommitFileValue] = React.useState("")
  const isMobile = useIsMobile()
  const [commentTarget, setCommentTarget] =
    React.useState<CommitDiffCommentTarget | null>(null)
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
    : EMPTY_RIGHT_SIDEBAR_DIFF_LINE_COMMENTS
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
    })
  }
  const pendingComment: PendingCommitDiffLineComment | null = commentTarget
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

  if (!tab) {
    return (
      <div className="flex h-full items-center justify-center p-6 text-center text-sm text-muted-foreground">
        Select a commit diff tab.
      </div>
    )
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      <div className="flex min-h-10 shrink-0 items-center justify-between gap-2 border-b border-border/70 bg-background p-2">
        <CommitDiffHeaderTitle tab={tab} />
        <ToggleGroup
          variant="outline"
          size={isMobile ? "default" : "sm"}
          value={[diffStyle]}
          onValueChange={(values) => {
            const value = values[0]
            if (value === "unified" || value === "split") {
              setDiffStyle(value)
            }
          }}
        >
          <ToggleGroupItem value="unified">Unified</ToggleGroupItem>
          <ToggleGroupItem value="split">Split</ToggleGroupItem>
        </ToggleGroup>
      </div>
      <div className="relative min-h-0 flex-1">
        <div
          ref={setDiffScrollElement}
          className="safe-scroll-end h-full overflow-auto"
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
              key={`${diffQuery.data.commit}:${diffQuery.data.mode}`}
              comments={commentsForTab}
              diffStyle={diffStyle}
              onStartComment={startLineComment}
              patch={diffQuery.data.patch}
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

export function RightSidebar({
  viewerContextId,
  cwd,
  agentId,
  draftModel,
  active,
  activeFilePath = "",
  activeTab: controlledActiveTab,
  activeCommitDiffKey = "",
  diffLineComments = EMPTY_RIGHT_SIDEBAR_DIFF_LINE_COMMENTS,
  filePreviewPath = "",
  fileTabs = EMPTY_RIGHT_SIDEBAR_FILE_TABS,
  fileTreeCollapsed = false,
  fileTreeHistory = null,
  fileTreeReveal = 0,
  onActiveFileChange,
  onActiveTabChange,
  onActiveCommitDiffChange,
  onAddDiffLineComment,
  onCloseAllFiles,
  onCloseFile,
  onCloseFilesToRight,
  onCloseOtherFiles,
  onFileTreeCollapsedChange,
  onFileTreeHistoryChange,
  onOpenFile,
  onReorderFiles,
  onRevealFileInTree,
  showToolbar = true,
  tabRow,
}: RightSidebarProps) {
  const machineId = useMachineId()
  const normalizedCwd = normalizeCwd(cwd)
  const isMobile = useIsMobile()
  const featureAvailable = useMachineFeatureCheck()
  const browserAvailable = useMachineFeature("browser")
  const browserUse = useAgentBrowserUse(viewerContextId, agentId)
  const previewAddress = usePreviewAddress(machineId, normalizedCwd)
  // Agents whose Browser tab the user closed. The tab comes back from the
  // + menu, or when the agent needs the user in its browser.
  const [browserClosedFor, setBrowserClosedFor] = React.useState<
    ReadonlySet<string>
  >(() => new Set())
  const browserClosed = browserClosedFor.has(agentId ?? "")
  const [filesTabOpen, setFilesTabOpen] = useStoredTabOpen(
    RIGHT_SIDEBAR_FILES_TAB_STORAGE_KEY
  )
  const [githubTabOpen, setGithubTabOpen] = useStoredTabOpen(
    RIGHT_SIDEBAR_GITHUB_TAB_STORAGE_KEY
  )
  const [linearTabOpen, setLinearTabOpen] = useStoredTabOpen(
    RIGHT_SIDEBAR_LINEAR_TAB_STORAGE_KEY
  )
  const linearAvailable = useMachineFeature("linear")
  // The Terminal and Browser tabs of the mobile row. They show after the
  // user adds them from the + menu.
  const [terminalTabOpen, setTerminalTabOpen] = useStoredTabOpen(
    MOBILE_TERMINAL_TAB_STORAGE_KEY
  )
  const [mobileBrowserTabOpen, setMobileBrowserTabOpen] = useStoredTabOpen(
    MOBILE_BROWSER_TAB_STORAGE_KEY
  )
  const [closedPluginTabIds, setClosedPluginTabIds] = React.useState(
    readClosedPluginTabIds
  )
  const setPluginTabClosed = (id: RightSidebarPluginTabId, closed: boolean) => {
    setClosedPluginTabIds((current) => {
      const next = new Set(current)
      if (closed) next.add(id)
      else next.delete(id)
      return next
    })
  }
  React.useEffect(() => {
    storeClosedPluginTabIds(closedPluginTabIds)
  }, [closedPluginTabIds])
  const issuesAvailable = useMachineFeature("github-issues")
  const githubRepo = useGitHubRepo({
    viewerContextId,
    cwd: normalizeCwd(cwd),
    enabled: active && issuesAvailable,
  })
  const [localState, dispatchLocal] = React.useReducer(
    rightSidebarLocalReducer,
    initialRightSidebarLocalState
  )
  const [historyAsTab, setHistoryAsTabState] = React.useState(
    readStoredHistoryAsTab
  )
  const hasControlledActiveTab = controlledActiveTab !== undefined
  const activeTab = controlledActiveTab ?? localState.uncontrolledActiveTab
  const setActiveTab = (tab: RightSidebarTabValue) => {
    dispatchLocal({ type: "set-active-tab", tab })
    onActiveTabChange?.(tab)
  }
  const availablePluginTabs = rightSidebarPluginTabs().filter(
    (tab) =>
      (!tab.requiresAgent || Boolean(agentId)) &&
      (!tab.preview || Boolean(agentId) || Boolean(cwd)) &&
      (!tab.feature || featureAvailable(tab.feature))
  )
  const pluginTabs = availablePluginTabs.filter(
    (tab) => !closedPluginTabIds.has(tab.id)
  )
  const closedPluginTabs = availablePluginTabs.filter((tab) =>
    closedPluginTabIds.has(tab.id)
  )
  const activePluginTab = isPluginRightSidebarTab(activeTab)
    ? availablePluginTabs.find((tab) => tab.id === activeTab)
    : undefined
  React.useEffect(() => {
    if (!activePluginTab || !closedPluginTabIds.has(activePluginTab.id)) return
    setClosedPluginTabIds((current) => {
      if (!current.has(activePluginTab.id)) return current
      const next = new Set(current)
      next.delete(activePluginTab.id)
      return next
    })
  }, [activePluginTab, closedPluginTabIds])
  const pluginState = useAgentExtensions(
    viewerContextId,
    agentId,
    active && Boolean(agentId)
  ).data
  const pluginTabIndicators = new Map<RightSidebarPluginTabId, string>()
  for (const tab of availablePluginTabs) {
    const indicator = tab.indicator?.(pluginState ?? {})
    if (indicator) pluginTabIndicators.set(tab.id, indicator)
  }
  const setHistoryAsTab = (value: boolean) => {
    setHistoryAsTabState(value)
    storeHistoryAsTab(value)
  }
  const previewMode: ProjectFilesPreviewMode = "external"
  const panelHasCardChrome = showToolbar && !isMobile
  const currentFilePath = activeFilePath
  const hasOpenFileTabs = fileTabs.length > 0
  const activeCommitDiffTab = localState.commitDiffTabs.find(
    (tab) => tab.key === activeCommitDiffKey
  )
  // A commit diff that closed, or that the sidebar does not have (the
  // stored tab of an agent, after a reload or in another folder), cannot
  // stay the shown tab: Changes shows.
  const commitDiffGone = activeTab === "commit-diff" && !activeCommitDiffTab
  const leaveGoneCommitDiffEffectEvent = React.useEffectEvent(() => {
    onActiveTabChange?.("review")
  })
  React.useLayoutEffect(() => {
    if (commitDiffGone) leaveGoneCommitDiffEffectEvent()
  }, [commitDiffGone])
  const pluginTabGone =
    isPluginRightSidebarTab(activeTab) &&
    !availablePluginTabs.some((tab) => tab.id === activeTab)
  const leaveGonePluginTab = React.useEffectEvent(() => {
    if (hasControlledActiveTab) onActiveTabChange?.("review")
    else setActiveTab("review")
  })
  React.useLayoutEffect(() => {
    if (pluginTabGone) leaveGonePluginTab()
  }, [pluginTabGone])
  const fileDialogTreeQuery = useQuery({
    ...projectFileTreeQueryOptions({
      machineId,
      viewerContextId,
      cwd: normalizedCwd,
    }),
    enabled: Boolean(
      ((active && hasOpenFileTabs) || localState.openFileDialogOpen) &&
      viewerContextId &&
      normalizedCwd
    ),
    select: (data) => data.paths,
    notifyOnChangeProps: ["data"],
  })
  const fileDialogPaths = fileDialogTreeQuery.data ?? []

  const openFile = (path: string, options?: OpenProjectFileOptions) => {
    if (!path) return
    setActiveTab("files")
    onOpenFile?.(path, options)
    onActiveFileChange?.(path)
  }

  const openCommitDiff = (request: GitCommitDiffTabRequest) => {
    if (!request.commit) return

    const tab = createGitCommitDiffTab(request)
    dispatchLocal({ type: "upsert-commit-diff-tab", tab })
    onActiveCommitDiffChange?.(tab.key)
    onActiveTabChange?.("commit-diff")
  }

  const closeCommitDiffKeys = (keys: Array<string>) => {
    const keySet = new Set(keys)
    const closingActiveTab = keySet.has(activeCommitDiffKey)
    const firstClosedIndex = localState.commitDiffTabs.findIndex((tab) =>
      keySet.has(tab.key)
    )
    const nextTabs = localState.commitDiffTabs.filter(
      (tab) => !keySet.has(tab.key)
    )
    const nextActive = closingActiveTab
      ? nextTabs[Math.max(0, firstClosedIndex - 1)] || nextTabs[0]
      : undefined
    dispatchLocal({
      type: "close-commit-diff-keys",
      keys,
      leaveTab: closingActiveTab && !nextActive,
    })
    if (!closingActiveTab) return
    onActiveCommitDiffChange?.(nextActive?.key || "")
    if (!nextActive) onActiveTabChange?.("review")
  }

  const closeCommitDiff = (key: string) => {
    closeCommitDiffKeys([key])
  }

  const closeOtherCommitDiffs = (key: string) => {
    dispatchLocal({ type: "close-other-commit-diffs", key })
    onActiveCommitDiffChange?.(key)
    onActiveTabChange?.("commit-diff")
  }

  const closeCommitDiffsToRight = (key: string) => {
    const index = localState.commitDiffTabs.findIndex((tab) => tab.key === key)
    if (index < 0) return
    closeCommitDiffKeys(
      localState.commitDiffTabs.slice(index + 1).map((tab) => tab.key)
    )
  }

  const closeAllCommitDiffs = () => {
    closeCommitDiffKeys(localState.commitDiffTabs.map((tab) => tab.key))
  }

  const reorderCommitDiffs = (keys: Array<string>) => {
    dispatchLocal({ type: "reorder-commit-diffs", keys })
  }

  // The selected tab of the strip, and a tap on one of its tabs. In the
  // mobile row, a tab of the sidebar is selected only while the page shows
  // the sidebar, and a tap also shows the sidebar.
  const sidebarSelection = {
    sidebarTab: activeTab,
    activeFilePath: currentFilePath,
    activeCommitDiffKey: activeCommitDiffTab?.key || "",
  }
  const selectedTab = tabRow
    ? selectedTabRowItem({ view: tabRow.view, ...sidebarSelection })
    : selectedSidebarItem(sidebarSelection)
  const selectTab = (item: TabRowItem) => {
    applyTabRowChange(
      tabRow ? tabRowItemChange(item) : sidebarItemChange(item),
      {
        setView: tabRow?.onViewChange,
        setSidebarTab: setActiveTab,
        setActiveFile: onActiveFileChange,
        setActiveCommitDiff: (key) => onActiveCommitDiffChange?.(key),
      }
    )
  }

  // The tree shows next to an open file only where both fit. A narrow
  // sidebar shows the file alone, and has no tree toggle.
  const { ref: fileRowRef, width: fileRowWidth } = useElementWidth()
  const fileTreeFits = fileRowWidth >= FILE_WITH_TREE_MIN_WIDTH

  // The mobile row draws Conversation and Changes itself: they are fixed
  // there, and must show before this lazy component loads. Browser and
  // Terminal close, so the strip draws them, also in the row.
  // On desktop, the Browser tab comes by itself when the agent uses its
  // browser or the project has a preview. In the mobile row, it comes only
  // from the + menu, or when the agent needs the user in its browser.
  const showBrowser =
    browserAvailable &&
    (selectedTab === "browser" ||
      Boolean(browserUse.handoff) ||
      (tabRow
        ? mobileBrowserTabOpen
        : !browserClosed && (browserUse.used || Boolean(previewAddress))))
  // The terminal is a view of the page in the mobile layout only. Its tab
  // shows also while the view is shown, for example from the header button.
  const showTerminal =
    Boolean(tabRow) && (terminalTabOpen || selectedTab === "terminal")
  // After its tab closes, the page shows the first tab.
  const leaveClosedTab = (item: TabRowItem) => {
    if (selectedTab === item) selectTab(tabRow ? "conversation" : "review")
  }

  // The Files tab (the tree). It shows after the user adds it, or while the
  // tree is the shown pane (for example from its shortcut). On desktop, the
  // tree shows next to an open file, so there is no Files tab then.
  const treeIsPane = isMobile || !hasOpenFileTabs
  const treeShown = activeTab === "files" && !currentFilePath
  const showFilesTab = treeIsPane && (filesTabOpen || treeShown)
  const githubTabAvailable =
    issuesAvailable && githubRepo.data?.available === true
  const showGithubTab =
    activeTab === "issues" || (githubTabAvailable && githubTabOpen)
  const showLinearTab =
    activeTab === "linear" || (linearAvailable && linearTabOpen)

  React.useEffect(() => {
    dispatchLocal({
      type: "reset-navigation",
      resetActiveTab: !hasControlledActiveTab,
    })
  }, [hasControlledActiveTab, isMobile, normalizedCwd])

  return (
    <div className="h-full min-h-[520px] w-full min-w-0">
      <GitPanelErrorToasts
        viewerContextId={viewerContextId}
        cwd={normalizedCwd}
        active={active}
      />
      <div
        className={cn(
          "flex h-full min-h-[520px] min-w-0 flex-col overflow-hidden bg-card/50",
          panelHasCardChrome
            ? "rounded-xl border border-border/80"
            : "rounded-none border-0"
        )}
      >
        <RightSidebarTabStrip
          cwd={normalizedCwd}
          commitDiffTabs={localState.commitDiffTabs}
          filePreviewPath={filePreviewPath}
          fileTabs={fileTabs}
          rowSlot={tabRow?.slot}
          selected={selectedTab}
          onSelect={selectTab}
          onCloseAllCommitDiffs={closeAllCommitDiffs}
          onCloseAllFiles={onCloseAllFiles}
          onCloseCommitDiff={closeCommitDiff}
          onCloseCommitDiffsToRight={closeCommitDiffsToRight}
          onCloseFile={onCloseFile}
          onCloseFilesToRight={onCloseFilesToRight}
          onCloseOtherCommitDiffs={closeOtherCommitDiffs}
          onCloseOtherFiles={onCloseOtherFiles}
          onOpenFileDialog={() => {
            dispatchLocal({ type: "set-open-file-dialog-open", open: true })
          }}
          onPinFile={(path) => openFile(path, { pin: true })}
          onRevealFile={
            !isMobile && onRevealFileInTree
              ? (path) => {
                  setActiveTab("files")
                  onActiveFileChange?.(path)
                  onRevealFileInTree(path)
                }
              : undefined
          }
          onReorderCommitDiffs={reorderCommitDiffs}
          onReorderFiles={onReorderFiles}
          reviewTabExtra={
            <GitChangesTabCount
              viewerContextId={viewerContextId}
              cwd={normalizedCwd}
            />
          }
          showBrowser={showBrowser}
          onCloseBrowser={() => {
            if (tabRow) setMobileBrowserTabOpen(false)
            else {
              setBrowserClosedFor((current) =>
                new Set(current).add(agentId ?? "")
              )
            }
            leaveClosedTab("browser")
          }}
          onOpenBrowser={
            browserAvailable && !showBrowser
              ? () => {
                  if (tabRow) setMobileBrowserTabOpen(true)
                  else {
                    setBrowserClosedFor((current) => {
                      const next = new Set(current)
                      next.delete(agentId ?? "")
                      return next
                    })
                  }
                  selectTab("browser")
                }
              : undefined
          }
          showTerminal={showTerminal}
          onCloseTerminal={() => {
            setTerminalTabOpen(false)
            leaveClosedTab("terminal")
          }}
          onOpenTerminal={
            tabRow && !showTerminal
              ? () => {
                  setTerminalTabOpen(true)
                  selectTab("terminal")
                }
              : undefined
          }
          browserFavicon={browserUse.favicon}
          browserIndicator={
            browserUse.handoff
              ? "The agent needs you in its browser"
              : undefined
          }
          showFiles={showFilesTab}
          onCloseFiles={() => {
            setFilesTabOpen(false)
            if (treeShown) setActiveTab("review")
          }}
          onOpenFiles={
            treeIsPane && !showFilesTab
              ? () => {
                  setFilesTabOpen(true)
                  selectTab("files")
                }
              : undefined
          }
          showHistory={historyAsTab || activeTab === "history"}
          showIssues={showGithubTab}
          onCloseIssues={() => {
            setGithubTabOpen(false)
            if (activeTab === "issues") setActiveTab("review")
          }}
          onOpenIssues={
            githubTabAvailable && !showGithubTab
              ? () => {
                  setGithubTabOpen(true)
                  selectTab("issues")
                }
              : undefined
          }
          showLinear={showLinearTab}
          linearIcon={<LinearMarkIcon />}
          pluginTabs={pluginTabs}
          closedPluginTabs={closedPluginTabs}
          pluginTabIndicators={pluginTabIndicators}
          onClosePluginTab={(id) => {
            setPluginTabClosed(id, true)
            leaveClosedTab(id)
          }}
          onOpenPluginTab={(id) => {
            setPluginTabClosed(id, false)
            selectTab(id)
          }}
          onCloseLinear={() => {
            setLinearTabOpen(false)
            leaveClosedTab("linear")
          }}
          onOpenLinear={
            linearAvailable && !showLinearTab
              ? () => {
                  setLinearTabOpen(true)
                  selectTab("linear")
                }
              : undefined
          }
          showReview={!tabRow}
        />
        {activeTab === "issues" ? (
          <div className="min-h-0 flex-1 overflow-hidden bg-background">
            <GitHubPanel
              viewerContextId={viewerContextId}
              cwd={normalizedCwd}
              active={active}
            />
          </div>
        ) : null}
        {activeTab === "linear" ? (
          <div className="min-h-0 flex-1 overflow-hidden bg-background">
            <LinearPanel viewerContextId={viewerContextId} active={active} />
          </div>
        ) : null}
        {activeTab === "browser" ? (
          <div className="min-h-0 flex-1 overflow-hidden bg-background pb-(--pane-safe-bottom)">
            <BrowserPanel
              active={active}
              agentId={agentId}
              viewerContextId={viewerContextId}
              cwd={normalizedCwd}
              handoff={Boolean(browserUse.handoff)}
            />
          </div>
        ) : null}
        <div
          className={
            activeTab === "review" ? "min-h-0 flex-1 overflow-hidden" : "hidden"
          }
        >
          <FileReviewContent
            viewerContextId={viewerContextId}
            cwd={normalizedCwd}
            active={active && activeTab === "review"}
            diffLineComments={diffLineComments}
            onMaximizeHistory={() => {
              setHistoryAsTab(true)
              setActiveTab("history")
            }}
            onAddDiffLineComment={onAddDiffLineComment}
            onOpenCommitDiff={openCommitDiff}
            onOpenFile={openFile}
            showEmbeddedHistory={!historyAsTab}
          />
        </div>
        <div
          className={
            activeTab === "history"
              ? "min-h-0 flex-1 overflow-hidden"
              : "hidden"
          }
        >
          <GitCommitsSection
            viewerContextId={viewerContextId}
            cwd={normalizedCwd}
            active={active && activeTab === "history"}
            flush
            onOpenCommitDiff={openCommitDiff}
            onRestoreEmbedded={() => {
              setHistoryAsTab(false)
              setActiveTab("review")
            }}
          />
        </div>
        <div
          className={
            activeTab === "commit-diff"
              ? "min-h-0 flex-1 overflow-hidden"
              : "hidden"
          }
        >
          <CommitDiffContent
            viewerContextId={viewerContextId}
            cwd={normalizedCwd}
            active={active && activeTab === "commit-diff"}
            diffLineComments={diffLineComments}
            onAddDiffLineComment={onAddDiffLineComment}
            tab={activeCommitDiffTab}
          />
        </div>
        <div
          className={
            activeTab === "files" ? "min-h-0 flex-1 overflow-hidden" : "hidden"
          }
        >
          {isMobile ? (
            currentFilePath ? (
              <div className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden">
                <FilePathBreadcrumb path={currentFilePath} />
                <div className="min-h-0 min-w-0 flex-1 overflow-hidden">
                  <ProjectFileContent
                    viewerContextId={viewerContextId}
                    cwd={normalizedCwd}
                    active={active && activeTab === "files"}
                    path={currentFilePath}
                  />
                </div>
              </div>
            ) : (
              <ProjectFilesWorkspace
                viewerContextId={viewerContextId}
                cwd={normalizedCwd}
                active={active && activeTab === "files"}
                activeFilePath={currentFilePath}
                onOpenFile={openFile}
                onTreeHistoryChange={onFileTreeHistoryChange}
                previewMode={previewMode}
                revealNonce={fileTreeReveal}
                treeHistory={fileTreeHistory}
              />
            )
          ) : hasOpenFileTabs ? (
            <div className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden">
              {currentFilePath ? (
                <FilePathBreadcrumb
                  path={currentFilePath}
                  fileTreeCollapsed={fileTreeCollapsed}
                  onFileTreeCollapsedChange={
                    fileTreeFits ? onFileTreeCollapsedChange : undefined
                  }
                  onRevealInTree={onRevealFileInTree}
                />
              ) : null}
              <div
                ref={fileRowRef}
                className="flex min-h-0 flex-1 overflow-hidden"
              >
                {currentFilePath ? (
                  <div className="min-h-0 min-w-0 flex-1 overflow-hidden">
                    <ProjectFileContent
                      viewerContextId={viewerContextId}
                      cwd={normalizedCwd}
                      active={active && activeTab === "files"}
                      path={currentFilePath}
                    />
                  </div>
                ) : null}
                {fileTreeCollapsed || !fileTreeFits ? null : (
                  <ProjectFileTreePane
                    viewerContextId={viewerContextId}
                    cwd={normalizedCwd}
                    active={active && activeTab === "files"}
                    activeFilePath={currentFilePath}
                    onOpenFile={openFile}
                    onTreeHistoryChange={onFileTreeHistoryChange}
                    previewMode={previewMode}
                    revealNonce={fileTreeReveal}
                    treeHistory={fileTreeHistory}
                  />
                )}
              </div>
            </div>
          ) : (
            <ProjectFilesWorkspace
              viewerContextId={viewerContextId}
              cwd={normalizedCwd}
              active={active && activeTab === "files"}
              activeFilePath={currentFilePath}
              onOpenFile={openFile}
              onTreeHistoryChange={onFileTreeHistoryChange}
              previewMode={previewMode}
              revealNonce={fileTreeReveal}
              treeHistory={fileTreeHistory}
            />
          )}
        </div>
        {pluginTabs.map((tab) => {
          const Panel = tab.Component
          return (
            <div
              key={tab.id}
              className={
                activeTab === tab.id
                  ? "min-h-0 flex-1 overflow-hidden bg-background"
                  : "hidden"
              }
            >
              <Panel
                active={active && activeTab === tab.id}
                agentId={agentId}
                cwd={normalizedCwd}
                draftModel={draftModel}
                onOpenFile={(path) => openFile(path, { pin: true })}
                viewerContextId={viewerContextId}
              />
            </div>
          )
        })}
        <ProjectOpenFileDialog
          open={localState.openFileDialogOpen}
          onOpenChange={(open) =>
            dispatchLocal({ type: "set-open-file-dialog-open", open })
          }
          paths={fileDialogPaths}
          onOpenFile={(path) => {
            openFile(path, { pin: true })
          }}
        />
      </div>
    </div>
  )
}
