/** The view of the Context tab (see `context.tsx`). */
import * as React from "react"
import { ChevronRightIcon, Settings2Icon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import {
  ContextDot,
  ContextPartsBar,
  useContextHistory,
  useContextReport,
} from "@/features/smith/agent/context-parts"
import {
  CONTEXT_PARTS,
  contextLimit,
  shortTokens,
  type ContextCompaction,
  type ContextDetail,
  type ContextPart,
} from "@/features/smith/agent/context-report"
import { dayTime } from "@/features/smith/agent/day-time"
import { emitSmithEvent } from "@/features/smith/agent/events"
import { errorText, IconAction } from "@/features/smith/agent/shared"
import { ContextChart } from "@/features/smith/plugins/context-chart"
import type { RightSidebarPluginProps } from "@/features/smith/plugins/contract"
import { useMachineId } from "@/lib/smith/machine-context"
import { cn } from "@/lib/utils"

/** The list of compactions starts with this many. */
const COMPACTIONS = 5
const ROW_CLASS =
  "-mx-2 flex h-8 w-[calc(100%+1rem)] min-w-0 items-center gap-2 rounded-md px-2 text-left text-sm outline-none pointer-coarse:h-10"
const BUTTON_CLASS =
  "hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50"

export function ContextTab({
  active,
  agentId,
  onOpenFile,
  viewerContextId,
}: RightSidebarPluginProps) {
  if (!agentId) return null
  return (
    <ContextPanel
      key={agentId}
      active={active}
      agentId={agentId}
      onOpenFile={onOpenFile}
      viewerContextId={viewerContextId}
    />
  )
}

function ContextPanel({
  active,
  agentId,
  onOpenFile,
  viewerContextId,
}: Pick<
  RightSidebarPluginProps,
  "active" | "onOpenFile" | "viewerContextId"
> & {
  agentId: string
}) {
  const machineId = useMachineId()
  const [span, setSpan] = React.useState<"recent" | "all">("recent")
  const scope = { agentId, viewerContextId }
  const reportQuery = useContextReport(scope, active)
  const historyQuery = useContextHistory(scope, span, active)
  const report = reportQuery.data
  const history = historyQuery.data
  const limit = report && contextLimit(report)
  const error = reportQuery.error ?? historyQuery.error
  const showEntry = (entryId: string) =>
    emitSmithEvent("smith:show-message", { machineId, agentId, entryId })
  const hasMore =
    span === "all" ||
    (history !== undefined && history.points.length < history.replies)

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      <header className="flex h-11 shrink-0 items-center gap-2 border-b border-border/60 pr-1.5 pl-3">
        <h2 className="min-w-0 flex-1 truncate text-sm tabular-nums">
          {report ? (
            <>
              <strong className="font-semibold">
                {report.exact ? "" : "About "}
                {shortTokens(report.tokens)}
              </strong>
              {limit ? (
                <span className="text-muted-foreground">
                  {report.compactAt
                    ? ` of ${shortTokens(limit)}, then it compacts`
                    : ` of ${shortTokens(limit)}`}
                </span>
              ) : null}
            </>
          ) : null}
        </h2>
        <IconAction
          label="Context settings"
          icon={<Settings2Icon />}
          onClick={() =>
            emitSmithEvent("smith:open-agent-settings", {
              page: "agent-context",
            })
          }
        />
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {report && history ? (
          <div className="divide-y divide-border/60">
            {history.points.length > 1 ? (
              <Section
                title="Over time"
                aside={
                  hasMore ? (
                    <div className="-my-1 flex gap-0.5">
                      {(["recent", "all"] as const).map((value) => (
                        <Button
                          key={value}
                          size="xs"
                          variant="ghost"
                          aria-pressed={span === value}
                          className="text-muted-foreground aria-pressed:bg-muted aria-pressed:text-foreground"
                          onClick={() => setSpan(value)}
                        >
                          {value === "recent" ? "Recent" : "All"}
                        </Button>
                      ))}
                    </div>
                  ) : null
                }
              >
                <ContextChart history={history} onOpen={showEntry} />
              </Section>
            ) : null}
            <Section title="In the context now" aside="Estimated by length">
              <ContextPartsBar className="mb-2" report={report} />
              {report.parts.map((part) => (
                <PartRow
                  key={part.id}
                  part={part}
                  onOpenFile={onOpenFile}
                  onShowEntry={showEntry}
                />
              ))}
            </Section>
            {history.compactions.length > 0 ? (
              <Compactions
                compactions={history.compactions}
                onShowEntry={showEntry}
              />
            ) : null}
          </div>
        ) : error ? (
          <div className="flex flex-col items-center gap-2 px-4 py-8 text-center text-sm text-muted-foreground">
            {errorText(error)}
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                void reportQuery.refetch()
                void historyQuery.refetch()
              }}
            >
              Try again
            </Button>
          </div>
        ) : (
          <div
            role="status"
            aria-label="Loading the context"
            className="flex animate-in justify-center py-8 delay-200 duration-200 fade-in-0 fill-mode-both"
          >
            <Spinner />
          </div>
        )}
      </div>
    </div>
  )
}

function Section({
  aside,
  children,
  title,
}: {
  aside?: React.ReactNode
  children: React.ReactNode
  title: string
}) {
  return (
    <section aria-label={title} className="px-3 py-3">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{title}</h3>
        <div className="text-xs text-muted-foreground tabular-nums">
          {aside}
        </div>
      </div>
      {children}
    </section>
  )
}

function PartRow({
  onOpenFile,
  onShowEntry,
  part,
}: {
  onOpenFile: (path: string) => void
  onShowEntry: (entryId: string) => void
  part: ContextPart
}) {
  const [open, setOpen] = React.useState(false)
  const { color, label } = CONTEXT_PARTS[part.id]
  // One detail that is the whole part says nothing new: its row opens it.
  const only = part.details.length === 1 ? part.details[0].entryId : undefined
  return (
    <div data-context-part={part.id}>
      <button
        type="button"
        aria-expanded={only ? undefined : open}
        className={cn(ROW_CLASS, BUTTON_CLASS)}
        onClick={() => (only ? onShowEntry(only) : setOpen(!open))}
      >
        <ContextDot className={color} />
        <span className="min-w-0 flex-1 truncate">{label}</span>
        <span className="text-muted-foreground tabular-nums">
          {shortTokens(part.tokens)}
        </span>
        <ChevronRightIcon
          aria-hidden="true"
          className={cn(
            "size-3.5 shrink-0 text-muted-foreground transition-transform",
            open && "rotate-90"
          )}
        />
      </button>
      {open ? (
        <ul className="pb-1.5">
          {part.details.map((detail) => (
            <li key={detail.label}>
              <DetailRow
                detail={detail}
                onOpenFile={onOpenFile}
                onShowEntry={onShowEntry}
              />
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}

function DetailRow({
  detail: { count = 1, entryId, label, tokens },
  onOpenFile,
  onShowEntry,
}: {
  detail: ContextDetail
  onOpenFile: (path: string) => void
  onShowEntry: (entryId: string) => void
}) {
  // A context file, such as AGENTS.md.
  const file = /^(?:\/|[A-Z]:\\)/.test(label) ? label : undefined
  const open = entryId
    ? () => onShowEntry(entryId)
    : file
      ? () => onOpenFile(file)
      : undefined
  const className = cn(
    ROW_CLASS,
    "h-7 pr-7.5 pl-6 text-[13px]",
    // Only a row that opens something needs the height of a finger.
    !open && "pointer-coarse:h-7"
  )
  const content = (
    <>
      <span className="min-w-0 truncate">
        {file ? file.split(/[\\/]/).slice(-2).join("/") : label}
      </span>
      {count > 1 ? (
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
          ×{count}
        </span>
      ) : null}
      <span className="ml-auto shrink-0 text-muted-foreground tabular-nums">
        {shortTokens(tokens)}
      </span>
    </>
  )
  return open ? (
    <button
      type="button"
      className={cn(className, BUTTON_CLASS)}
      onClick={open}
    >
      {content}
    </button>
  ) : (
    <div className={className}>{content}</div>
  )
}

function Compactions({
  compactions,
  onShowEntry,
}: {
  compactions: Array<ContextCompaction>
  onShowEntry: (entryId: string) => void
}) {
  const [all, setAll] = React.useState(false)
  const newest = [...compactions].reverse()
  const shown = all ? newest : newest.slice(0, COMPACTIONS)
  return (
    <Section title="Compactions" aside={compactions.length}>
      {shown.map(({ after, at, before, entryId }) => (
        <button
          key={entryId}
          type="button"
          data-context-compaction-row
          className={cn(ROW_CLASS, BUTTON_CLASS)}
          onClick={() => onShowEntry(entryId)}
        >
          <span className="min-w-0 flex-1 truncate tabular-nums">
            {dayTime(at)}
          </span>
          <span className="text-muted-foreground tabular-nums">
            {before === null ? "" : shortTokens(before)}
            {after === null ? "" : ` → ${shortTokens(after)}`}
          </span>
          <ChevronRightIcon
            aria-hidden="true"
            className="size-3.5 shrink-0 text-muted-foreground"
          />
        </button>
      ))}
      {newest.length > shown.length ? (
        <Button
          size="sm"
          variant="ghost"
          className="mt-1 -ml-2 text-muted-foreground"
          onClick={() => setAll(true)}
        >
          Show all {newest.length}
        </Button>
      ) : null}
    </Section>
  )
}
