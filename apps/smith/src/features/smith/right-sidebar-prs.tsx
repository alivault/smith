/**
 * The pull requests of the GitHub tab: a list with a filter, and one pull
 * request in the order of GitHub: what it is, then a tab for the overview
 * (description, reviews, comments), the checks and the files. The
 * layout is that of the issues: a split view when the panel is wide. The
 * data is in `right-sidebar-prs-data.ts`.
 */
import * as React from "react"
import {
  parsePatchFiles,
  type AnnotationSide,
  type DiffLineAnnotation,
  type FileDiffMetadata,
  type SelectedLineRange,
} from "@pierre/diffs"
import { FileDiff } from "@pierre/diffs/react"
import { Tabs as TabsPrimitive } from "@base-ui/react/tabs"
import { DiffWorkers } from "@/features/smith/diff-workers"
import { useQueryClient } from "@tanstack/react-query"
import {
  BotIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CircleCheckIcon,
  CircleDashedIcon,
  CircleMinusIcon,
  CircleXIcon,
  ClockIcon,
  CopyIcon,
  EllipsisIcon,
  ExternalLinkIcon,
  FileDiffIcon,
  GitMergeIcon,
  GitPullRequestClosedIcon,
  GitPullRequestDraftIcon,
  GitPullRequestIcon,
  ListFilterIcon,
  MessageSquareIcon,
  RefreshCwIcon,
  SearchIcon,
  TriangleAlertIcon,
  WorkflowIcon,
  XIcon,
} from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
} from "@/components/ui/context-menu"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Spinner } from "@/components/ui/spinner"
import { TitleTooltip } from "@/components/ui/tooltip"
import { emitSmithEvent } from "@/features/smith/agent/events"
import { LineCommentForm } from "@/features/smith/line-comment-form"
import { useMachineFeature } from "@/features/smith/machine-store"
import { MarkdownBlock } from "@/features/smith/markdown-renderer"
import { useGitHubLive } from "@/features/smith/github-live"
import { useOpenRun } from "@/features/smith/right-sidebar-actions-data"
import {
  useHandOffAgent,
  useReviewDraft,
  type DraftComment,
  type ReviewDraftApi,
} from "@/features/smith/right-sidebar-prs-actions"
import {
  AgentMenu,
  MergeDialog,
  PrFooter,
  ThreadActions,
} from "@/features/smith/right-sidebar-prs-write"
import { copyRightSidebarTextToClipboard } from "@/features/smith/right-sidebar-git-data"
import {
  GitHubBackButton,
  GitHubListHeader,
  type ListSearch,
} from "@/features/smith/right-sidebar-github-header"
import {
  CONTEXT_MENU_PARTS,
  DROPDOWN_MENU_PARTS,
  EmptyState,
  FilterToken,
  LabelDot,
  SPLIT_VIEW_MIN_WIDTH,
  ageText,
  formatAge,
  formatFullDate,
  useToolbarButtonSize,
} from "@/features/smith/right-sidebar-issues"
import { useElementWidth } from "@/hooks/use-element-width"
import type { AvailableRepo } from "@/features/smith/right-sidebar-issues-data"
import {
  checksTitle,
  useCheckLog,
  usePr,
  usePrDiff,
  usePrList,
  type PrFilter,
  type ShownPr,
} from "@/features/smith/right-sidebar-prs-data"
import {
  prKeyAction,
  PrShortcutsDialog,
} from "@/features/smith/right-sidebar-prs-keys"
import {
  PrMenuItems,
  PrQuickDialogs,
  PrRowMenuItems,
  usePrQuickActions,
  useRebaseAllowed,
  type PrQuickActions,
  type QuickDialog,
  type QuickPr,
} from "@/features/smith/right-sidebar-prs-quick"
import { smithQueryKeys } from "@/features/smith/query-keys"
import { GitSectionNote } from "@/features/smith/right-sidebar-section-note"
import { getErrorMessage } from "@/features/smith/right-sidebar-shared"
import {
  useBranchAgents,
  type BranchAgent,
} from "@/features/smith/sidebar-store-context"
import { useSmithDiffThemeOptions } from "@/features/smith/smith-diff-theme"
import type {
  GhCheckLog,
  GhCheckSummary,
  GhPrCheck,
  GhPrReview,
  GhPrSummary,
  GhPrThread,
} from "@/lib/smith/api"
import { safeLocalStorageGetItem, safeLocalStorageSetItem } from "@/lib/smith"
import { toast } from "@/lib/smith/toast"
import { cn } from "@/lib/utils"

const FILTER_STORAGE_KEY = "smith.github.prFilter"
/** Files of a pull request with at most this many open their diff at once. */
const OPEN_FILES_AT_ONCE = 3
/** The font of the diffs in the Changes tab. */
const DIFF_STYLE = {
  "--diffs-font-family":
    'var(--font-mono, ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace)',
} as React.CSSProperties

// ---------------------------------------------------------------------------
// Small parts

export function PrStateIcon({
  pr,
  className,
}: {
  pr: Pick<GhPrSummary, "state" | "isDraft">
  className?: string
}) {
  if (pr.state === "MERGED")
    return (
      <GitMergeIcon
        aria-label="Merged"
        className={cn("size-4 shrink-0 text-violet-500", className)}
      />
    )
  if (pr.state === "CLOSED")
    return (
      <GitPullRequestClosedIcon
        aria-label="Closed"
        className={cn("size-4 shrink-0 text-red-500", className)}
      />
    )
  if (pr.isDraft)
    return (
      <GitPullRequestDraftIcon
        aria-label="Draft"
        className={cn("size-4 shrink-0 text-muted-foreground", className)}
      />
    )
  return (
    <GitPullRequestIcon
      aria-label="Open"
      className={cn("size-4 shrink-0 text-emerald-500", className)}
    />
  )
}

function prStateTitle(pr: Pick<GhPrSummary, "state" | "isDraft">) {
  if (pr.state === "MERGED") return "Merged"
  if (pr.state === "CLOSED") return "Closed"
  return pr.isDraft ? "Draft" : "Open"
}

export function StatePill({
  pr,
}: {
  pr: Pick<GhPrSummary, "state" | "isDraft">
}) {
  const title = prStateTitle(pr)
  return (
    <span
      className={cn(
        "inline-flex h-5 shrink-0 items-center gap-1 rounded-full px-2 text-[11px] font-semibold",
        title === "Merged"
          ? "bg-violet-500/15 text-violet-700 dark:text-violet-300"
          : title === "Closed"
            ? "bg-red-500/15 text-red-700 dark:text-red-300"
            : title === "Draft"
              ? "bg-muted text-muted-foreground"
              : "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
      )}
    >
      <PrStateIcon pr={pr} className="size-3 text-current" />
      {title}
    </span>
  )
}

/** The CI state as one icon: ✓, ✗ or a clock. */
export function ChecksIcon({
  checks,
  className,
}: {
  checks: GhCheckSummary
  className?: string
}) {
  if (checks.state === "failure")
    return <CircleXIcon className={cn("size-3.5 text-red-500", className)} />
  if (checks.state === "pending")
    return <ClockIcon className={cn("size-3.5 text-amber-500", className)} />
  if (checks.state === "success")
    return (
      <CircleCheckIcon className={cn("size-3.5 text-emerald-500", className)} />
    )
  return null
}

export function Chip({
  children,
  title,
  className,
}: {
  children: React.ReactNode
  title: string
  className?: string
}) {
  return (
    <TitleTooltip title={title}>
      <span
        className={cn(
          "inline-flex h-5 shrink-0 items-center gap-1 rounded-full bg-muted px-1.5 text-[11px] leading-none font-medium text-muted-foreground",
          className
        )}
      >
        {children}
      </span>
    </TitleTooltip>
  )
}

/** How many checks have the state of the icon. */
function checksCount(checks: GhCheckSummary) {
  if (checks.state === "failure") return checks.failed
  if (checks.state === "pending") return checks.pending
  return checks.passed + checks.skipped
}

const REVIEW_TITLES: Record<string, string> = {
  APPROVED: "Approved",
  CHANGES_REQUESTED: "Changes requested",
  REVIEW_REQUIRED: "Review required",
}

export function ReviewChip({ decision }: { decision: string }) {
  const title = REVIEW_TITLES[decision]
  if (!title) return null
  return (
    <Chip
      title={title}
      className={cn(
        decision === "APPROVED" &&
          "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
        decision === "CHANGES_REQUESTED" &&
          "bg-red-500/15 text-red-700 dark:text-red-300"
      )}
    >
      {decision === "APPROVED" ? (
        <CheckIcon className="size-3" />
      ) : decision === "CHANGES_REQUESTED" ? (
        <FileDiffIcon className="size-3" />
      ) : (
        <CircleDashedIcon className="size-3" />
      )}
      {decision === "REVIEW_REQUIRED" ? "Review" : title}
    </Chip>
  )
}

export function Section({
  title,
  count,
  defaultOpen = true,
  children,
  extra,
}: {
  title: string
  count?: number
  defaultOpen?: boolean
  children: React.ReactNode
  extra?: React.ReactNode
}) {
  const [open, setOpen] = React.useState(defaultOpen)
  return (
    <section className="grid grid-cols-[minmax(0,1fr)] border-t border-border/60">
      <div className="flex items-center gap-1 pt-2.5 pb-1">
        <button
          type="button"
          aria-expanded={open}
          className="-ml-1 inline-flex min-w-0 flex-1 items-center gap-1 rounded-sm px-1 text-left text-xs font-semibold text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
          onClick={() => setOpen(!open)}
        >
          {open ? (
            <ChevronDownIcon className="size-3.5" />
          ) : (
            <ChevronRightIcon className="size-3.5" />
          )}
          {title}
          {count !== undefined ? (
            <span className="font-normal tabular-nums">{count}</span>
          ) : null}
        </button>
        {extra}
      </div>
      {open ? (
        <div className="grid grid-cols-[minmax(0,1fr)] pb-3">{children}</div>
      ) : null}
    </section>
  )
}

async function copyText(text: string, what: string) {
  try {
    await copyRightSidebarTextToClipboard(text)
    toast.success(`Copied the ${what}`)
  } catch (error) {
    toast.error(getErrorMessage(error, `Could not copy the ${what}`))
  }
}

// ---------------------------------------------------------------------------
// The list

const FILTERS: Array<{ value: PrFilter; label: string; empty: string }> = [
  { value: "mine", label: "Mine", empty: "You have no open pull requests." },
  {
    value: "review",
    label: "Needs my review",
    empty: "No pull requests ask for your review.",
  },
  { value: "open", label: "All open", empty: "No open pull requests." },
]

function readFilter(): PrFilter {
  const stored = safeLocalStorageGetItem(FILTER_STORAGE_KEY)
  return stored === "mine" || stored === "review" ? stored : "open"
}

/** What holds a pull request up, or that it is approved. */
function PrNote({ pr }: { pr: GhPrSummary }) {
  const conflicts = pr.mergeable === "CONFLICTING"
  const note = conflicts
    ? "Conflicts"
    : pr.reviewDecision === "REVIEW_REQUIRED"
      ? "Needs review"
      : REVIEW_TITLES[pr.reviewDecision]
  if (!note) return null
  return (
    <>
      <span aria-hidden>·</span>
      <span
        className={cn(
          "shrink-0",
          conflicts && "text-amber-700 dark:text-amber-300",
          !conflicts &&
            pr.reviewDecision === "CHANGES_REQUESTED" &&
            "text-red-700 dark:text-red-300"
        )}
      >
        {note}
      </span>
    </>
  )
}

function PrRow({
  pr,
  selected,
  focused,
  agent,
  menu,
  onOpen,
  onFocusRow,
}: {
  pr: GhPrSummary
  selected: boolean
  /** The row of the keyboard (j and k). */
  focused: boolean
  agent?: BranchAgent
  /** The items of its context menu. */
  menu?: React.ReactNode
  onOpen: () => void
  onFocusRow: () => void
}) {
  const ref = React.useRef<HTMLDivElement>(null)
  React.useEffect(() => {
    if (focused) ref.current?.scrollIntoView({ block: "nearest" })
  }, [focused])
  const row = (
    <div
      ref={ref}
      data-pr-row={pr.number}
      onFocus={onFocusRow}
      // The whole row opens the PR: also the icon, the chips line and the
      // padding. The title button stays the keyboard target; chips with
      // their own action keep it.
      onClick={(event) => {
        const target = event.target as HTMLElement
        if (target.closest("button, a, input, [role='button']")) return
        onOpen()
      }}
      className={cn(
        "flex min-h-11 w-full min-w-0 items-start gap-0.5 rounded-lg pl-1",
        selected ? "bg-muted" : "hover:bg-muted/50",
        focused && !selected && "ring-2 ring-ring/50 ring-inset"
      )}
    >
      <span className="flex size-8 shrink-0 items-center justify-center pt-1">
        <PrStateIcon pr={pr} />
      </span>
      <div
        data-row-separator
        className="grid min-w-0 flex-1 gap-0.5 border-b border-border/60 py-2 pr-2.5 pl-1"
      >
        <button
          type="button"
          aria-current={selected || undefined}
          onClick={onOpen}
          className="min-w-0 rounded-sm text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          <span className="line-clamp-2 text-[13px] leading-5 font-semibold wrap-break-word">
            {pr.title}
          </span>
        </button>
        <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
          <span className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden whitespace-nowrap">
            <span className="shrink-0 tabular-nums">#{pr.number}</span>
            <span aria-hidden>·</span>
            {/* A long name gives its space to what comes after it. */}
            <span className="min-w-0 truncate">{pr.author}</span>
            <span aria-hidden>·</span>
            <span
              className="shrink-0 tabular-nums"
              title={formatFullDate(pr.updatedAt)}
            >
              {formatAge(pr.updatedAt)}
            </span>
            <PrNote pr={pr} />
            {pr.labels.map((label) => (
              <span key={label.name} className="ml-1 inline-flex shrink-0">
                <LabelDot label={label} />
              </span>
            ))}
          </span>
          {agent ? (
            <TitleTooltip title={`Open the agent: ${agent.title}`}>
              <button
                type="button"
                aria-label={`Open the agent: ${agent.title}`}
                className="shrink-0 rounded-sm text-primary outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
                onClick={(event) => {
                  event.stopPropagation()
                  emitSmithEvent("smith:open-agent", { agentId: agent.id })
                }}
              >
                <BotIcon className="size-3.5" />
              </button>
            </TitleTooltip>
          ) : null}
          {pr.checks.state === "none" ? null : (
            <TitleTooltip title={checksTitle(pr.checks)}>
              <span className="shrink-0">
                <ChecksIcon checks={pr.checks} />
              </span>
            </TitleTooltip>
          )}
        </span>
      </div>
    </div>
  )
  if (!menu) return row
  return (
    <ContextMenu>
      <ContextMenuTrigger render={row} />
      <ContextMenuContent className="w-60">{menu}</ContextMenuContent>
    </ContextMenu>
  )
}

function PrList({
  repo,
  prs,
  loading,
  error,
  stale,
  filter,
  search,
  searchField,
  selectedNumber,
  focusedNumber,
  agents,
  renderMenu,
  onFilterChange,
  onRefresh,
  onOpen,
  onFocusRow,
}: {
  repo: AvailableRepo
  prs: Array<GhPrSummary> | undefined
  loading: boolean
  error: unknown
  stale: boolean
  filter: PrFilter
  search: string
  searchField: ListSearch
  selectedNumber: number | null
  focusedNumber: number | null
  agents: Map<string, BranchAgent>
  renderMenu?: (pr: GhPrSummary) => React.ReactNode
  onFilterChange: (filter: PrFilter) => void
  onRefresh: () => void
  onOpen: (number: number) => void
  onFocusRow: (number: number) => void
}) {
  const buttonSize = useToolbarButtonSize()
  const filterTitle = FILTERS.find((item) => item.value === filter)!.label
  return (
    <section className="flex h-full min-h-0 flex-col bg-background">
      <GitHubListHeader
        search={searchField}
        loading={loading && Boolean(prs)}
        filtered={filter !== "open"}
      >
        <DropdownMenu>
          <TitleTooltip title="Filter">
            <DropdownMenuTrigger
              render={
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  aria-label="Filter pull requests"
                  className={cn(
                    buttonSize,
                    filter !== "open" &&
                      "bg-primary/10 text-primary hover:text-primary"
                  )}
                />
              }
            >
              <ListFilterIcon />
            </DropdownMenuTrigger>
          </TitleTooltip>
          <DropdownMenuContent align="end" className="min-w-48">
            <DropdownMenuRadioGroup
              value={filter}
              onValueChange={(value) => onFilterChange(value as PrFilter)}
            >
              {FILTERS.map((item) => (
                <DropdownMenuRadioItem
                  key={item.value}
                  value={item.value}
                  closeOnClick
                >
                  {item.label}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={onRefresh}>
              <RefreshCwIcon />
              Refresh
            </DropdownMenuItem>
            <DropdownMenuItem
              render={
                <a
                  href={`${repo.url}/pulls`}
                  target="_blank"
                  rel="noreferrer"
                />
              }
            >
              <ExternalLinkIcon />
              Open on GitHub
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </GitHubListHeader>
      {filter === "open" ? null : (
        <div className="flex shrink-0 px-2 pt-2">
          <FilterToken
            label={filterTitle}
            onRemove={() => onFilterChange("open")}
          >
            {filterTitle}
          </FilterToken>
        </div>
      )}
      <div
        className={cn(
          "safe-scroll-end min-h-0 flex-1 overflow-y-auto px-1 pb-2 transition-opacity [&>*:last-child_[data-row-separator]]:border-transparent",
          stale && "opacity-50"
        )}
      >
        {loading && !prs ? (
          <GitSectionNote className="px-2 py-2">
            <Spinner /> Loading pull requests…
          </GitSectionNote>
        ) : error && !prs ? (
          <GitSectionNote tone="destructive" className="px-2 py-2">
            {getErrorMessage(error, "Failed to load pull requests")}
          </GitSectionNote>
        ) : prs && prs.length > 0 ? (
          prs.map((pr) => (
            <PrRow
              key={pr.number}
              pr={pr}
              selected={selectedNumber === pr.number}
              focused={focusedNumber === pr.number}
              agent={agents.get(pr.headRefName)}
              menu={renderMenu?.(pr)}
              onOpen={() => onOpen(pr.number)}
              onFocusRow={() => onFocusRow(pr.number)}
            />
          ))
        ) : (
          <EmptyState
            icon={search ? <SearchIcon /> : <GitPullRequestIcon />}
            title={search ? `No Results for “${search}”` : "No Pull Requests"}
            description={
              search
                ? "Check the spelling or try a new search."
                : FILTERS.find((item) => item.value === filter)?.empty
            }
          />
        )}
      </div>
    </section>
  )
}

// ---------------------------------------------------------------------------
// Checks

function CheckIcon_({ check }: { check: GhPrCheck }) {
  return (
    <BucketIcon
      bucket={check.bucket}
      // A cancelled check counts as failed: it holds up the merge as one.
      className={check.bucket === "cancel" ? "text-red-500" : undefined}
    />
  )
}

/** The icon of a check state: fail, cancel, pending, skipping, or pass. */
export function BucketIcon({
  bucket,
  className,
  "aria-label": label,
}: {
  bucket: string
  className?: string
  "aria-label"?: string
}) {
  const props = (color: string) => ({
    "aria-label": label,
    className: cn("size-3.5 shrink-0", color, className),
  })
  switch (bucket) {
    case "fail":
      return <CircleXIcon {...props("text-red-500")} />
    case "cancel":
      return <CircleMinusIcon {...props("text-muted-foreground")} />
    case "pending":
      return <ClockIcon {...props("text-amber-500")} />
    case "skipping":
      return <CircleDashedIcon {...props("text-muted-foreground")} />
    default:
      return <CircleCheckIcon {...props("text-emerald-500")} />
  }
}

function CheckLog({
  viewerContextId,
  cwd,
  number,
  check,
}: {
  viewerContextId: string
  cwd: string
  number: number
  check: GhPrCheck
}) {
  const logQuery = useCheckLog({
    viewerContextId,
    cwd,
    number,
    check: check.jobId ?? check.name,
    enabled: true,
  })
  return <CheckLogView query={logQuery} />
}

/** The failed steps of a check or an Actions job, from its log query. */
export function CheckLogView({
  query: logQuery,
}: {
  query: { isPending: boolean; error: unknown; data?: GhCheckLog }
}) {
  const data = logQuery.data
  // The error is at the end: show the end first.
  const scrollToEnd = React.useCallback((element: HTMLPreElement | null) => {
    if (element) element.scrollTop = element.scrollHeight
  }, [])
  if (logQuery.isPending)
    return (
      <GitSectionNote className="px-1 py-1.5">
        <Spinner /> Loading the log…
      </GitSectionNote>
    )
  if (logQuery.error)
    return (
      <GitSectionNote tone="destructive" className="px-1 py-1.5">
        {getErrorMessage(logQuery.error, "Failed to load the log")}
      </GitSectionNote>
    )
  if (!data || data.kind === "link")
    return (
      <GitSectionNote className="px-1 py-1.5">
        This check does not run on GitHub Actions. Open it for the details.
      </GitSectionNote>
    )
  return (
    <div className="grid gap-1">
      <div className="flex items-center gap-1 text-[11px] text-muted-foreground">
        <span className="flex-1">
          {data.truncated ? "The end of the failed steps" : "The failed steps"}
        </span>
        <Button
          type="button"
          size="xs"
          variant="ghost"
          disabled={!data.log}
          onClick={() => void copyText(data.log, "log")}
        >
          <CopyIcon data-icon="inline-start" />
          Copy
        </Button>
      </div>
      {data.log ? (
        <pre
          ref={scrollToEnd}
          className="max-h-80 overflow-auto rounded-md border bg-muted/40 p-2 font-mono text-[11px] leading-4 whitespace-pre"
        >
          {data.log}
        </pre>
      ) : (
        <GitSectionNote className="px-1 py-1">
          The log has no failed steps.
        </GitSectionNote>
      )}
    </div>
  )
}

function CheckRow({
  viewerContextId,
  cwd,
  number,
  check,
}: {
  viewerContextId: string
  cwd: string
  number: number
  check: GhPrCheck
}) {
  const failed = check.bucket === "fail"
  const [open, setOpen] = React.useState(false)
  const openRun = useOpenRun()
  const name = (
    <span className="flex min-w-0 flex-1 items-baseline gap-1.5">
      <span className="truncate">{check.name}</span>
      {check.workflow ? (
        <span className="truncate text-[11px] text-muted-foreground">
          {check.workflow}
        </span>
      ) : null}
    </span>
  )
  return (
    <div className="grid gap-1 py-0.5">
      <div className="flex min-w-0 items-center gap-1.5 text-xs">
        {failed ? (
          <button
            type="button"
            aria-expanded={open}
            className="flex min-w-0 flex-1 items-center gap-1.5 rounded-sm text-left outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
            onClick={() => setOpen(!open)}
          >
            <CheckIcon_ check={check} />
            {name}
            {open ? (
              <ChevronDownIcon className="size-3 shrink-0" />
            ) : (
              <ChevronRightIcon className="size-3 shrink-0" />
            )}
          </button>
        ) : (
          <>
            <CheckIcon_ check={check} />
            {name}
          </>
        )}
        {openRun && check.runId ? (
          <TitleTooltip title="Show the run in Actions">
            <button
              type="button"
              aria-label={`Show the run of ${check.name} in Actions`}
              className="inline-flex size-5 shrink-0 items-center justify-center rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
              onClick={() => openRun(Number(check.runId))}
            >
              <WorkflowIcon className="size-3" />
            </button>
          </TitleTooltip>
        ) : null}
        {check.link ? (
          <TitleTooltip title="Open the check">
            <a
              href={check.link}
              target="_blank"
              rel="noreferrer"
              aria-label={`Open the check ${check.name}`}
              className="inline-flex size-5 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:text-foreground"
            >
              <ExternalLinkIcon className="size-3" />
            </a>
          </TitleTooltip>
        ) : null}
      </div>
      {failed && open ? (
        <div className="pl-[1.125rem]">
          <CheckLog
            viewerContextId={viewerContextId}
            cwd={cwd}
            number={number}
            check={check}
          />
        </div>
      ) : null}
    </div>
  )
}

function ChecksView({
  viewerContextId,
  cwd,
  pr,
}: {
  viewerContextId: string
  cwd: string
  pr: ShownPr
}) {
  const runs = pr.checkRuns
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] pt-2">
      {runs.length === 0 ? (
        <GitSectionNote className="px-1">No checks.</GitSectionNote>
      ) : (
        runs.map((check) => (
          <CheckRow
            key={`${check.name}:${check.link}`}
            viewerContextId={viewerContextId}
            cwd={cwd}
            number={pr.number}
            check={check}
          />
        ))
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Reviews, threads and comments

const REVIEW_STATE_TITLES: Record<string, string> = {
  APPROVED: "approved",
  CHANGES_REQUESTED: "requested changes",
  COMMENTED: "commented",
  DISMISSED: "review dismissed",
  PENDING: "review pending",
}

function ReviewItem({ review }: { review: GhPrReview }) {
  return (
    <div className="grid gap-1 border-b border-border/60 py-2 last:border-b-0">
      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs">
        {review.state === "APPROVED" ? (
          <CircleCheckIcon className="size-3.5 text-emerald-500" />
        ) : review.state === "CHANGES_REQUESTED" ? (
          <FileDiffIcon className="size-3.5 text-red-500" />
        ) : (
          <MessageSquareIcon className="size-3.5 text-muted-foreground" />
        )}
        <span className="font-semibold">{review.author}</span>
        <span className="text-muted-foreground">
          {REVIEW_STATE_TITLES[review.state] ?? review.state.toLowerCase()}
        </span>
        <span
          className="text-muted-foreground"
          title={formatFullDate(review.submittedAt)}
        >
          {ageText(review.submittedAt)}
        </span>
      </div>
      {review.body.trim() ? (
        <MarkdownBlock
          className="[&>*>:first-child]:mt-0 [&>*>:last-child]:mb-0"
          text={review.body}
        />
      ) : null}
    </div>
  )
}

function Comment({
  author,
  createdAt,
  body,
}: {
  author: string
  createdAt: string
  body: string
}) {
  return (
    <div className="grid gap-1 py-1.5">
      <div className="flex items-baseline gap-2 text-xs">
        <span className="font-semibold">{author}</span>
        <span
          className="text-muted-foreground"
          title={formatFullDate(createdAt)}
        >
          {ageText(createdAt)}
        </span>
      </div>
      <MarkdownBlock
        className="[&>*>:first-child]:mt-0 [&>*>:last-child]:mb-0"
        text={body}
      />
    </div>
  )
}

/** The last lines of the diff hunk of a thread: the lines it is about. */
function HunkTail({ hunk }: { hunk: string }) {
  const lines = hunk.split("\n").filter((line) => !line.startsWith("@@"))
  const tail = lines.slice(-4)
  if (tail.length === 0) return null
  return (
    <pre className="overflow-x-auto rounded-md border bg-muted/40 px-2 py-1 font-mono text-[11px] leading-4">
      {tail.map((line, index) => (
        <div
          key={index}
          className={cn(
            line.startsWith("+") && "text-emerald-700 dark:text-emerald-400",
            line.startsWith("-") && "text-red-700 dark:text-red-400"
          )}
        >
          {line || " "}
        </div>
      ))}
    </pre>
  )
}

function threadPlace(thread: GhPrThread) {
  if (thread.line === null) return thread.path
  return thread.startLine && thread.startLine !== thread.line
    ? `${thread.path}:${thread.startLine}-${thread.line}`
    : `${thread.path}:${thread.line}`
}

function ThreadItem({
  thread,
  scope,
}: {
  thread: GhPrThread
  /** Absent without write access: no reply and no resolve. */
  scope?: { viewerContextId: string; cwd: string }
}) {
  const [open, setOpen] = React.useState(!thread.isResolved)
  const first = thread.comments[0]
  return (
    <div
      className={cn(
        "grid gap-1 rounded-lg border px-2.5 py-2",
        thread.isResolved && "bg-muted/30"
      )}
    >
      <button
        type="button"
        aria-expanded={open}
        className="flex min-w-0 items-center gap-1.5 rounded-sm text-left text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        onClick={() => setOpen(!open)}
      >
        {open ? (
          <ChevronDownIcon className="size-3 shrink-0" />
        ) : (
          <ChevronRightIcon className="size-3 shrink-0" />
        )}
        <span className="min-w-0 truncate font-mono text-[11px]">
          {threadPlace(thread)}
        </span>
        {thread.isOutdated ? (
          <span className="shrink-0 rounded-full bg-muted px-1.5 text-[10px] text-muted-foreground">
            Outdated
          </span>
        ) : null}
        {thread.isResolved ? (
          <span className="shrink-0 rounded-full bg-muted px-1.5 text-[10px] text-muted-foreground">
            Resolved
          </span>
        ) : null}
        <span className="ml-auto shrink-0 text-muted-foreground tabular-nums">
          {thread.comments.length}
        </span>
      </button>
      {open ? (
        <>
          {thread.diffHunk ? <HunkTail hunk={thread.diffHunk} /> : null}
          <div className="grid divide-y divide-border/60">
            {thread.comments.map((comment) => (
              <Comment key={comment.id} {...comment} />
            ))}
          </div>
          {scope ? <ThreadActions {...scope} thread={thread} /> : null}
        </>
      ) : first ? (
        <p className="truncate pl-[1.125rem] text-xs text-muted-foreground">
          {first.author}: {first.body}
        </p>
      ) : null}
    </div>
  )
}

function ThreadsSection({
  threads,
  scope,
}: {
  threads: Array<GhPrThread>
  scope?: { viewerContextId: string; cwd: string }
}) {
  const [showResolved, setShowResolved] = React.useState(false)
  const unresolved = threads.filter((thread) => !thread.isResolved)
  const resolved = threads.filter((thread) => thread.isResolved)
  if (threads.length === 0) return null
  return (
    <Section
      title="Threads"
      count={threads.length}
      extra={
        unresolved.length > 0 ? (
          <span className="text-[11px] text-muted-foreground">
            {unresolved.length} unresolved
          </span>
        ) : null
      }
    >
      <div className="grid gap-2">
        {unresolved.map((thread) => (
          <ThreadItem key={thread.id} thread={thread} scope={scope} />
        ))}
        {resolved.length > 0 ? (
          showResolved ? (
            resolved.map((thread) => (
              <ThreadItem key={thread.id} thread={thread} scope={scope} />
            ))
          ) : (
            <button
              type="button"
              className="justify-self-start rounded-sm px-1 py-0.5 text-xs text-primary hover:underline"
              onClick={() => setShowResolved(true)}
            >
              Show {resolved.length} resolved
            </button>
          )
        ) : null}
      </div>
    </Section>
  )
}

// ---------------------------------------------------------------------------
// Files

function fileDiffsByPath(patch: string) {
  const byPath = new Map<string, FileDiffMetadata>()
  try {
    for (const parsed of parsePatchFiles(patch)) {
      for (const file of parsed.files) byPath.set(file.name, file)
    }
  } catch {
    // Not a patch that the viewer can read: the files show without diffs.
  }
  return byPath
}

type LineTarget = {
  path: string
  line: number
  startLine?: number
  side: AnnotationSide
}

type LineAnnotationData =
  | { kind: "draft"; comment: DraftComment; onRemove: () => void }
  | {
      kind: "pending"
      target: LineTarget
      onCancel: () => void
      onSubmit: (text: string) => void
    }

function LineAnnotation({
  annotation,
}: {
  annotation: DiffLineAnnotation<LineAnnotationData>
}) {
  const data = annotation.metadata
  if (!data) return null
  if (data.kind === "pending") {
    const { target } = data
    return (
      <LineCommentForm
        title={`Comment on ${target.path}:${target.startLine ? `${target.startLine}-` : ""}${target.line} (${target.side === "deletions" ? "old" : "new"})`}
        onCancel={data.onCancel}
        onSubmit={data.onSubmit}
      />
    )
  }
  return (
    <div className="my-1 ml-2 inline-flex max-w-[min(32rem,90%)] items-center gap-1 rounded-full border border-amber-500/20 bg-amber-500/10 py-0.5 pr-0.5 pl-2 font-sans text-[11px] text-amber-800 dark:text-amber-200">
      <MessageSquareIcon className="size-3 shrink-0" />
      <span className="truncate" title={data.comment.body}>
        {data.comment.body}
      </span>
      <button
        type="button"
        aria-label="Remove the draft comment"
        className="inline-flex size-5 shrink-0 items-center justify-center rounded-full hover:bg-amber-500/20"
        onClick={data.onRemove}
      >
        <XIcon className="size-3" />
      </button>
    </div>
  )
}

function FilesView({
  viewerContextId,
  cwd,
  pr,
  active,
  review,
  onStartReview,
}: {
  viewerContextId: string
  cwd: string
  pr: ShownPr
  active: boolean
  /** The draft review; absent when line comments are off. */
  review?: ReviewDraftApi
  /** Shows "Start review"; absent while a review is in progress. */
  onStartReview?: () => void
}) {
  const themeOptions = useSmithDiffThemeOptions()
  const [target, setTarget] = React.useState<LineTarget | null>(null)
  const annotationsFor = (
    path: string
  ): Array<DiffLineAnnotation<LineAnnotationData>> => {
    const result: Array<DiffLineAnnotation<LineAnnotationData>> = (
      review?.draft.comments ?? []
    )
      .filter((comment) => comment.path === path)
      .map((comment) => ({
        lineNumber: comment.line,
        side: comment.side === "LEFT" ? "deletions" : "additions",
        metadata: {
          kind: "draft",
          comment,
          onRemove: () => review?.removeComment(comment.id),
        },
      }))
    if (target && target.path === path && review) {
      result.push({
        lineNumber: target.line,
        side: target.side,
        metadata: {
          kind: "pending",
          target,
          onCancel: () => setTarget(null),
          onSubmit: (text) => {
            review.addComment({
              path: target.path,
              line: target.line,
              side: target.side === "deletions" ? "LEFT" : "RIGHT",
              ...(target.startLine ? { startLine: target.startLine } : {}),
              body: text,
            })
            setTarget(null)
          },
        },
      })
    }
    return result
  }
  const [opened, setOpened] = React.useState<Set<string>>(
    () =>
      new Set(
        pr.files.length <= OPEN_FILES_AT_ONCE
          ? pr.files.map((file) => file.path)
          : []
      )
  )
  const diffQuery = usePrDiff({
    viewerContextId,
    cwd,
    number: pr.number,
    enabled: active && opened.size > 0,
  })
  const patch = diffQuery.data?.patch ?? ""
  const diffs = React.useMemo(() => fileDiffsByPath(patch), [patch])
  const toggle = (path: string) =>
    setOpened((current) => {
      const next = new Set(current)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return next
    })
  const allOpen = pr.files.every((file) => opened.has(file.path))
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] pt-2">
      <div className="flex items-center justify-end gap-1 pb-2 empty:hidden">
        {pr.files.length > 1 ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() =>
              setOpened(
                allOpen ? new Set() : new Set(pr.files.map((file) => file.path))
              )
            }
          >
            {allOpen ? "Collapse all" : "Expand all"}
          </Button>
        ) : null}
        {onStartReview ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={onStartReview}
          >
            Start review
          </Button>
        ) : null}
      </div>
      {diffQuery.data?.truncated ? (
        <GitSectionNote className="px-1 pb-1">
          The diff is larger than{" "}
          {Math.round(diffQuery.data.limit / 1024 / 1024)} MB: the last files
          show no diff. Open the pull request on GitHub for all of it.
        </GitSectionNote>
      ) : null}
      {diffQuery.error ? (
        <GitSectionNote tone="destructive" className="px-1 pb-1">
          {getErrorMessage(diffQuery.error, "Failed to load the diff")}
        </GitSectionNote>
      ) : null}
      <div className="grid gap-1.5">
        {pr.files.map((file) => {
          const open = opened.has(file.path)
          const fileDiff = diffs.get(file.path)
          return (
            <div
              key={file.path}
              className="overflow-hidden rounded-md border bg-background"
            >
              <button
                type="button"
                aria-expanded={open}
                className="flex w-full min-w-0 items-center gap-1.5 px-2 py-1.5 text-left text-xs outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring/50"
                onClick={() => toggle(file.path)}
              >
                {open ? (
                  <ChevronDownIcon className="size-3 shrink-0" />
                ) : (
                  <ChevronRightIcon className="size-3 shrink-0" />
                )}
                <span
                  className="min-w-0 flex-1 truncate font-mono text-[11px]"
                  title={file.path}
                >
                  {file.path}
                </span>
                <span className="shrink-0 text-[11px] text-emerald-600 tabular-nums dark:text-emerald-400">
                  +{file.additions}
                </span>
                <span className="shrink-0 text-[11px] text-red-600 tabular-nums dark:text-red-400">
                  −{file.deletions}
                </span>
              </button>
              {open ? (
                <div className="border-t text-xs" style={DIFF_STYLE}>
                  {fileDiff ? (
                    <DiffWorkers>
                      <FileDiff<LineAnnotationData>
                        fileDiff={fileDiff}
                        lineAnnotations={annotationsFor(file.path)}
                        renderAnnotation={(annotation) => (
                          <LineAnnotation annotation={annotation} />
                        )}
                        options={{
                          ...themeOptions,
                          diffStyle: "unified",
                          disableFileHeader: true,
                          lineDiffType: "word-alt",
                          maxLineDiffLength: 1000,
                          overflow: "wrap",
                          ...(review
                            ? {
                                enableGutterUtility: true,
                                onGutterUtilityClick: (
                                  range: SelectedLineRange
                                ) => {
                                  const start = Math.min(range.start, range.end)
                                  const end = Math.max(range.start, range.end)
                                  setTarget({
                                    path: file.path,
                                    line: end,
                                    ...(start < end
                                      ? { startLine: start }
                                      : {}),
                                    side: (range.endSide ||
                                      range.side ||
                                      "additions") as AnnotationSide,
                                  })
                                },
                                onLineNumberClick: (props: {
                                  lineNumber: number
                                  annotationSide: AnnotationSide
                                }) => {
                                  setTarget({
                                    path: file.path,
                                    line: props.lineNumber,
                                    side: props.annotationSide,
                                  })
                                },
                              }
                            : {}),
                        }}
                      />
                    </DiffWorkers>
                  ) : diffQuery.isPending ? (
                    <GitSectionNote className="px-2 py-1.5">
                      <Spinner /> Loading the diff…
                    </GitSectionNote>
                  ) : (
                    <GitSectionNote className="px-2 py-1.5">
                      No line changes to show.
                    </GitSectionNote>
                  )}
                </div>
              ) : null}
            </div>
          )
        })}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// The pull request

type PrTab = "overview" | "checks" | "files"

function PrTabButton({
  value,
  children,
}: {
  value: PrTab
  children: React.ReactNode
}) {
  return (
    <TabsPrimitive.Tab
      value={value}
      className="relative flex h-10 items-center gap-1.5 text-sm font-medium text-muted-foreground outline-none after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:bg-(--primary-text) after:opacity-0 hover:text-foreground focus-visible:text-foreground focus-visible:underline data-active:text-foreground data-active:after:opacity-100"
    >
      {children}
    </TabsPrimitive.Tab>
  )
}

/** The number of a tab. */
function TabCount({ children }: { children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1 text-xs font-normal text-muted-foreground tabular-nums">
      {children}
    </span>
  )
}

function PrDetail({
  viewerContextId,
  cwd,
  repo,
  number,
  active,
  agents,
  actions,
  command,
  onBack,
}: {
  viewerContextId: string
  cwd: string
  repo: AvailableRepo
  number: number
  active: boolean
  agents: Map<string, BranchAgent>
  /** The quick actions, for the ⋯ menu; absent on an older server. */
  actions?: PrQuickActions
  /** A key of the tab asked for the merge dialog or the comment box. */
  command: { kind: "merge" | "comment"; at: number } | null
  onBack?: () => void
}) {
  const buttonSize = useToolbarButtonSize()
  const rootRef = React.useRef<HTMLDivElement>(null)
  const writesAvailable = useMachineFeature("github-pr-writes")
  const prQuery = usePr({ viewerContextId, cwd, number, enabled: active })
  const pr = prQuery.data
  const review = useReviewDraft(cwd, number)
  const [reviewing, setReviewing] = React.useState(false)
  const handOffAgent = useHandOffAgent({
    viewerContextId,
    cwd,
    pr: pr?.partial ? undefined : pr,
    enabled: active && writesAvailable,
  })
  const [mergeOpen, setMergeOpen] = React.useState(false)
  const [tab, setTab] = React.useState<PrTab>("overview")
  // A tab that was open stays in the page, so what is open in it stays open.
  const [visited, setVisited] = React.useState<ReadonlySet<PrTab>>(
    () => new Set(["overview"])
  )
  const scrollerRef = React.useRef<HTMLDivElement>(null)
  const headerRef = React.useRef<HTMLElement>(null)
  const showTab = (value: PrTab) => {
    setTab(value)
    setVisited((current) => new Set(current).add(value))
  }
  // Another tab starts at its top, with the row of the tabs where it was.
  React.useLayoutEffect(() => {
    const scroller = scrollerRef.current
    const header = headerRef.current
    if (scroller && header)
      scroller.scrollTop = Math.min(scroller.scrollTop, header.offsetHeight)
  }, [tab])
  const scope = { viewerContextId, cwd }
  const canWrite = writesAvailable && repo.viewerCanWrite
  const canReview = writesAvailable && pr?.state === "OPEN"
  const agent = pr ? agents.get(pr.headRefName) : undefined
  const rebaseAllowed = useRebaseAllowed(
    { viewerContextId, cwd },
    number,
    Boolean(actions && pr?.state === "OPEN" && repo.viewerCanWrite && active)
  )
  const loaded = Boolean(pr && !pr.partial)
  // Run a command of the keyboard when the pull request has loaded.
  const doneCommand = React.useRef(0)
  React.useEffect(() => {
    if (!command || !loaded || doneCommand.current === command.at) return
    doneCommand.current = command.at
    if (command.kind === "merge") {
      if (canWrite && pr?.state !== "CLOSED") setMergeOpen(true)
      return
    }
    setTab("overview")
    // The field can be in a hidden part until the next paint.
    window.requestAnimationFrame(() =>
      rootRef.current
        ?.querySelector<HTMLTextAreaElement>("[data-pr-comment-input]")
        ?.focus()
    )
  }, [command, loaded, canWrite, pr?.state])
  const head =
    pr && pr.isCrossRepository && pr.headRepositoryOwner
      ? `${pr.headRepositoryOwner}:${pr.headRefName}`
      : pr?.headRefName
  // The comment field belongs to the overview; the bar of a review to all tabs.
  const footerShows =
    tab === "overview" || reviewing || review.draft.comments.length > 0
  return (
    <div
      ref={rootRef}
      className="@container/pr flex h-full min-h-0 flex-col bg-background"
    >
      <div className="flex h-11 shrink-0 items-center gap-1 border-b border-border/60 px-1.5">
        {onBack ? (
          <GitHubBackButton
            title="Back to the pull requests"
            onClick={onBack}
          />
        ) : null}
        <span
          className={cn(
            "flex shrink-0 items-center gap-2 text-sm text-muted-foreground tabular-nums",
            !onBack && "pl-2.5"
          )}
        >
          {pr ? (
            <span className="hidden @md/pr:inline-flex">
              <StatePill pr={pr} />
            </span>
          ) : null}
          #{number}
        </span>
        {prQuery.isFetching ? <Spinner size="xs" className="ml-1" /> : null}
        <span className="min-w-0 flex-1" />
        {pr && !pr.partial ? (
          <AgentMenu
            {...scope}
            pr={pr}
            agent={handOffAgent ?? agent}
            canHandOff={writesAvailable}
            buttonClassName={cn(buttonSize && "h-8")}
          />
        ) : null}
        {pr && !pr.partial && canWrite && pr.state !== "CLOSED" ? (
          <Button
            type="button"
            size="sm"
            variant={pr.state === "OPEN" ? "default" : "outline"}
            className={cn(buttonSize && "h-8")}
            onClick={() => setMergeOpen(true)}
          >
            <GitMergeIcon data-icon="inline-start" />
            {pr.state === "OPEN" ? "Merge…" : "Clean Up…"}
          </Button>
        ) : null}
        {pr ? (
          <DropdownMenu>
            <TitleTooltip title="More actions">
              <DropdownMenuTrigger
                render={
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost"
                    aria-label="More actions"
                    className={buttonSize}
                  />
                }
              >
                {actions?.pendingKey ? <Spinner size="xs" /> : <EllipsisIcon />}
              </DropdownMenuTrigger>
            </TitleTooltip>
            <DropdownMenuContent align="end" className="w-60">
              <DropdownMenuItem onClick={() => void prQuery.refetch()}>
                <RefreshCwIcon />
                Refresh
              </DropdownMenuItem>
              {actions ? (
                <>
                  <DropdownMenuSeparator />
                  <PrMenuItems
                    parts={DROPDOWN_MENU_PARTS}
                    pr={pr as QuickPr}
                    repo={repo}
                    actions={actions}
                    rebaseAllowed={rebaseAllowed}
                  />
                </>
              ) : (
                <DropdownMenuItem
                  render={<a href={pr.url} target="_blank" rel="noreferrer" />}
                >
                  <ExternalLinkIcon />
                  Open on GitHub
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </div>
      <div
        ref={scrollerRef}
        className={cn(
          "min-h-0 flex-1 overflow-y-auto",
          // Without the review footer, it is at the bottom edge.
          !(pr && canReview && !pr.partial && footerShows) && "safe-scroll-end"
        )}
      >
        {prQuery.isPending && !pr ? (
          <GitSectionNote className="px-4 py-3">
            <Spinner /> Loading the pull request…
          </GitSectionNote>
        ) : prQuery.error && !pr ? (
          <GitSectionNote tone="destructive" className="px-4 py-3">
            {getErrorMessage(prQuery.error, "Failed to load the pull request")}
          </GitSectionNote>
        ) : pr ? (
          <TabsPrimitive.Root
            value={tab}
            onValueChange={(value) => showTab(value as PrTab)}
            render={<article />}
          >
            <header ref={headerRef} className="grid gap-1.5 px-4 pt-3 pb-1">
              <h2 className="text-lg leading-6 font-semibold wrap-break-word">
                {pr.title}
              </h2>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                <span className="inline-flex min-w-0 items-center gap-2">
                  <span className="inline-flex @md/pr:hidden">
                    <StatePill pr={pr} />
                  </span>
                  <TitleTooltip
                    title={
                      pr.createdAt
                        ? `Opened ${ageText(pr.createdAt)}, ${formatFullDate(pr.createdAt)}`
                        : ""
                    }
                  >
                    <span className="truncate">{pr.author}</span>
                  </TitleTooltip>
                </span>
                <TitleTooltip title={`${pr.baseRefName} ← ${head}`}>
                  <span className="order-last max-w-full truncate font-mono text-[11px] leading-5 @md/pr:order-none">
                    {pr.baseRefName} ← {head}
                  </span>
                </TitleTooltip>
                {pr.partial ? null : (
                  <span className="inline-flex gap-1.5 tabular-nums">
                    <span className="text-emerald-600 dark:text-emerald-400">
                      +{pr.additions.toLocaleString()}
                    </span>
                    <span className="text-red-600 dark:text-red-400">
                      −{pr.deletions.toLocaleString()}
                    </span>
                  </span>
                )}
                <ReviewChip decision={pr.reviewDecision} />
                {pr.mergeable === "CONFLICTING" ? (
                  <Chip
                    title="The branch has conflicts with the base branch"
                    className="bg-amber-500/15 text-amber-700 dark:text-amber-300"
                  >
                    <TriangleAlertIcon className="size-3" />
                    Conflicts
                  </Chip>
                ) : null}
                {pr.isCrossRepository ? (
                  <Chip title={`From the fork ${pr.headRepositoryOwner}`}>
                    Fork
                  </Chip>
                ) : null}
                {pr.labels.map((label) => (
                  <LabelDot key={label.name} label={label} />
                ))}
              </div>
            </header>
            <TabsPrimitive.List className="sticky top-0 z-10 flex gap-5 border-b border-border/60 bg-background px-4">
              <PrTabButton value="overview">Overview</PrTabButton>
              <PrTabButton value="checks">
                Checks
                {pr.checks.state === "none" ? null : (
                  <TabCount>
                    <ChecksIcon checks={pr.checks} />
                    {checksCount(pr.checks)}
                  </TabCount>
                )}
              </PrTabButton>
              <PrTabButton value="files">
                Files
                {pr.partial ? null : (
                  <TabCount>{pr.changedFiles || pr.files.length}</TabCount>
                )}
              </PrTabButton>
            </TabsPrimitive.List>
            {pr.partial ? (
              <GitSectionNote className="px-4 py-3">
                <Spinner /> Loading the details…
              </GitSectionNote>
            ) : (
              <>
                <TabsPrimitive.Panel
                  value="overview"
                  keepMounted
                  className="grid grid-cols-[minmax(0,1fr)] gap-3 px-4 pt-3 pb-4 outline-none data-hidden:hidden"
                >
                  {pr.body.trim() ? (
                    <MarkdownBlock
                      className="[&>*>:first-child]:mt-0 [&>*>:last-child]:mb-0"
                      text={pr.body}
                    />
                  ) : (
                    <p className="text-sm text-muted-foreground italic">
                      No description.
                    </p>
                  )}
                  {pr.reviews.length > 0 ? (
                    <Section title="Reviews" count={pr.reviews.length}>
                      {pr.reviews.map((review) => (
                        <ReviewItem key={review.id} review={review} />
                      ))}
                    </Section>
                  ) : null}
                  <ThreadsSection
                    threads={pr.threads}
                    scope={writesAvailable ? scope : undefined}
                  />
                  {pr.comments.length > 0 ? (
                    <Section
                      title="Comments"
                      count={pr.comments.length}
                      defaultOpen={pr.comments.length <= 5}
                    >
                      <div className="grid divide-y divide-border/60">
                        {pr.comments.map((comment) => (
                          <Comment key={comment.id} {...comment} />
                        ))}
                      </div>
                    </Section>
                  ) : null}
                </TabsPrimitive.Panel>
                <TabsPrimitive.Panel
                  value="checks"
                  keepMounted
                  className="px-4 pb-4 outline-none data-hidden:hidden"
                >
                  {visited.has("checks") ? (
                    <ChecksView
                      viewerContextId={viewerContextId}
                      cwd={cwd}
                      pr={pr}
                    />
                  ) : null}
                </TabsPrimitive.Panel>
                <TabsPrimitive.Panel
                  value="files"
                  keepMounted
                  className="px-4 pb-4 outline-none data-hidden:hidden"
                >
                  {visited.has("files") ? (
                    <FilesView
                      viewerContextId={viewerContextId}
                      cwd={cwd}
                      pr={pr}
                      active={active && tab === "files"}
                      review={canReview ? review : undefined}
                      onStartReview={
                        canReview &&
                        !reviewing &&
                        review.draft.comments.length === 0
                          ? () => setReviewing(true)
                          : undefined
                      }
                    />
                  ) : null}
                </TabsPrimitive.Panel>
              </>
            )}
          </TabsPrimitive.Root>
        ) : null}
      </div>
      {pr && canReview ? (
        <div className={cn("shrink-0", !footerShows && "hidden")}>
          <PrFooter
            {...scope}
            pr={pr}
            review={review}
            reviewing={reviewing}
            onReviewingChange={setReviewing}
            isAuthor={Boolean(
              repo.viewerLogin && repo.viewerLogin === pr.author
            )}
            buttonClassName={buttonSize}
          />
        </div>
      ) : null}
      {pr && canWrite ? (
        <MergeDialog
          {...scope}
          pr={pr}
          open={mergeOpen}
          startAt={pr.state === "MERGED" ? "cleanup" : "merge"}
          onOpenChange={setMergeOpen}
        />
      ) : null}
    </div>
  )
}

// ---------------------------------------------------------------------------
// The panel

export function PrsPanel({
  viewerContextId,
  cwd,
  repo,
  active,
  requested,
}: {
  viewerContextId: string
  cwd: string
  repo: AvailableRepo
  active: boolean
  /** A pull request to open, from the agent header or a link. */
  requested: { number: number; at: number } | null
}) {
  const [filter, setFilterState] = React.useState<PrFilter>(readFilter)
  const [searchInput, setSearchInput] = React.useState("")
  const [searchOpen, setSearchOpen] = React.useState(false)
  const [search, setSearch] = React.useState("")
  const [openNumber, setOpenNumber] = React.useState<number | null>(
    requested?.number ?? null
  )
  const { ref: panelRef, width } = useElementWidth()
  const rootRef = React.useRef<HTMLDivElement | null>(null)
  const split = width >= SPLIT_VIEW_MIN_WIDTH
  const agents = useBranchAgents(cwd)
  useGitHubLive({ viewerContextId, cwd, enabled: active })
  const listQuery = usePrList({
    viewerContextId,
    cwd,
    filter,
    search,
    enabled: active,
  })
  const actionsAvailable = useMachineFeature("github-pr-actions")
  const [dialog, setDialog] = React.useState<QuickDialog>(null)
  const [helpOpen, setHelpOpen] = React.useState(false)
  const [focusedNumber, setFocusedNumber] = React.useState<number | null>(null)
  const [command, setCommand] = React.useState<{
    kind: "merge" | "comment"
    at: number
  } | null>(null)
  const actions = usePrQuickActions({
    viewerContextId,
    cwd,
    repo,
    openDialog: setDialog,
  })
  const queryClient = useQueryClient()
  const scope = { viewerContextId, cwd }
  const prs = listQuery.data ?? []

  React.useEffect(() => {
    if (requested) setOpenNumber(requested.number)
  }, [requested])

  React.useEffect(() => {
    const timer = window.setTimeout(() => setSearch(searchInput.trim()), 400)
    return () => window.clearTimeout(timer)
  }, [searchInput])

  const setFilter = (value: PrFilter) => {
    setFilterState(value)
    safeLocalStorageSetItem(FILTER_STORAGE_KEY, value)
  }

  /** The pull request that a key acts on: the open one, or the row. */
  const target = (): QuickPr | undefined => {
    const number = openNumber ?? focusedNumber
    if (number === null) return undefined
    const full = queryClient.getQueryData<ShownPr>(
      smithQueryKeys.ghPr(viewerContextId, cwd, number)
    )
    if (full && !full.partial) return full
    return prs.find((pr) => pr.number === number)
  }

  const showDetail = (kind: "merge" | "comment") => {
    const pr = target()
    if (!pr) return
    if (openNumber !== pr.number) setOpenNumber(pr.number)
    setCommand({ kind, at: Date.now() })
  }

  const onKeyDown = (event: React.KeyboardEvent) => {
    const action = prKeyAction(event, rootRef.current)
    if (!action) return
    const pr = target()
    const write = actionsAvailable && repo.viewerCanWrite
    const move = (step: number) => {
      if (prs.length === 0) return
      const from = prs.findIndex(
        (item) => item.number === (focusedNumber ?? openNumber)
      )
      const index =
        from < 0
          ? step > 0
            ? 0
            : prs.length - 1
          : Math.min(prs.length - 1, Math.max(0, from + step))
      const next = prs[index]!.number
      setFocusedNumber(next)
      // In the split view, the detail follows the row.
      if (split) setOpenNumber(next)
    }
    switch (action) {
      case "next":
        move(1)
        break
      case "previous":
        move(-1)
        break
      case "open":
        if (focusedNumber === null) return
        setOpenNumber(focusedNumber)
        break
      case "back":
        if (openNumber === null) return
        setFocusedNumber(openNumber)
        setOpenNumber(null)
        break
      case "search": {
        setOpenNumber((current) => (split ? current : null))
        setSearchOpen(true)
        window.requestAnimationFrame(() =>
          rootRef.current
            ?.querySelector<HTMLInputElement>("[data-github-search]")
            ?.focus()
        )
        break
      }
      case "refresh":
        void listQuery.refetch()
        if (openNumber !== null)
          void queryClient.invalidateQueries({
            queryKey: smithQueryKeys.ghPr(viewerContextId, cwd, openNumber),
          })
        break
      case "filter-mine":
        setFilter("mine")
        break
      case "filter-review":
        setFilter("review")
        break
      case "filter-open":
        setFilter("open")
        break
      case "help":
        setHelpOpen(true)
        break
      case "browser":
        if (!pr) return
        window.open(pr.url, "_blank", "noopener,noreferrer")
        break
      case "comment":
        if (!pr || pr.state !== "OPEN") return
        showDetail("comment")
        break
      case "merge":
        if (!pr || !write || pr.state === "CLOSED") return
        showDetail("merge")
        break
      case "assign":
        if (!pr || !write || pr.state === "MERGED") return
        actions.toggleAssignMe(pr)
        break
      case "rerun":
        if (!pr || !write || pr.state !== "OPEN") return
        if (pr.checks.failed === 0) {
          toast.info(`#${pr.number} has no failed checks`)
          break
        }
        actions.rerunFailed(pr)
        break
      case "update":
        if (!pr || !write || pr.state !== "OPEN") return
        actions.updateBranch(pr, false)
        break
      case "draft":
        if (!pr || !write || pr.state !== "OPEN") return
        actions.toggleDraft(pr)
        break
      case "close":
        if (!pr || !write || pr.state === "MERGED") return
        actions.toggleOpen(pr)
        break
      case "labels":
        if (!pr || !write || pr.state === "MERGED") return
        setDialog({ kind: "labels", number: pr.number })
        break
      case "reviewers":
        if (!pr || !write || pr.state !== "OPEN") return
        setDialog({ kind: "reviewers", number: pr.number })
        break
    }
    event.preventDefault()
    event.stopPropagation()
  }

  const list = (
    <PrList
      repo={repo}
      prs={listQuery.data}
      loading={listQuery.isFetching}
      error={listQuery.error}
      stale={listQuery.isPlaceholderData}
      filter={filter}
      search={search}
      searchField={{
        what: "pull requests",
        value: searchInput,
        open: searchOpen,
        onChange: setSearchInput,
        onOpenChange: setSearchOpen,
      }}
      selectedNumber={split ? openNumber : null}
      focusedNumber={focusedNumber}
      agents={agents}
      renderMenu={
        actionsAvailable
          ? (pr) => (
              <PrRowMenuItems
                parts={CONTEXT_MENU_PARTS}
                scope={scope}
                number={pr.number}
                summary={pr}
                repo={repo}
                actions={actions}
                onOpen={() => setOpenNumber(pr.number)}
              />
            )
          : undefined
      }
      onFilterChange={setFilter}
      onRefresh={() => void listQuery.refetch()}
      onOpen={(number) => {
        setFocusedNumber(number)
        setOpenNumber(number)
      }}
      onFocusRow={setFocusedNumber}
    />
  )
  const detail =
    openNumber !== null ? (
      <PrDetail
        key={openNumber}
        viewerContextId={viewerContextId}
        cwd={cwd}
        repo={repo}
        number={openNumber}
        active={active}
        agents={agents}
        actions={actionsAvailable ? actions : undefined}
        command={command}
        onBack={split ? undefined : () => setOpenNumber(null)}
      />
    ) : null

  return (
    <div
      ref={(node) => {
        panelRef(node)
        rootRef.current = node
      }}
      // Focusable, so that a click in the tab gives it the keyboard.
      tabIndex={-1}
      className="h-full min-h-0 outline-none"
      onKeyDown={onKeyDown}
    >
      <PrQuickDialogs
        scope={scope}
        dialog={dialog}
        actions={actions}
        onClose={() => {
          setDialog(null)
          rootRef.current?.focus()
        }}
      />
      <PrShortcutsDialog open={helpOpen} onOpenChange={setHelpOpen} />
      {split ? (
        <div className="flex h-full min-h-0">
          <div className="h-full w-[clamp(260px,38%,380px)] shrink-0 border-r border-border/60">
            {list}
          </div>
          <div className="h-full min-w-0 flex-1">
            {detail ?? (
              <EmptyState
                icon={<GitPullRequestIcon />}
                title="No Pull Request Selected"
                description="Choose a pull request in the list."
              />
            )}
          </div>
        </div>
      ) : (
        <>
          <div className={cn("h-full", detail && "hidden")}>{list}</div>
          {detail}
        </>
      )}
    </div>
  )
}
