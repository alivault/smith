import * as React from "react"
import { useQueryClient } from "@tanstack/react-query"
import { GaugeIcon } from "lucide-react"

import type { AgentState } from "@/lib/smith"

import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { TitleTooltip } from "@/components/ui/tooltip"
import {
  useSelector,
  type SmithStore,
} from "@/features/smith/tanstack-store-utils"
import { emitSmithEvent } from "@/features/smith/agent/events"
import {
  ContextUsageBars,
  ContextUsageQuotaDetails,
  ContextUsageRings,
  ContextUsageWindowDetails,
  useContextUsageView,
  type ComposerContextUsageStore,
  type ContextUsageView,
} from "@/features/smith/context-usage"
import {
  ContextDot,
  ContextPartsBar,
  type ContextMark,
  useContextReport,
} from "@/features/smith/agent/context-parts"
import {
  CONTEXT_PARTS,
  shortTokens,
} from "@/features/smith/agent/context-report"
import {
  useMachineFeature,
  useMachineReadOnly,
} from "@/features/smith/machine-store"
import { smithQueryKeys } from "@/features/smith/query-keys"
import { cn } from "@/lib/utils"

/**
 * The context ring of the composer, with the 5h and weekly usage rings when
 * the provider tells them. Its menu shows the usage details. It is not shown
 * when the agent has no usage yet.
 */
export const ComposerContextUsage = React.memo(function ComposerContextUsage({
  activeAgentId,
  agentStore,
  contextUsageStore,
  viewerContextId,
}: {
  activeAgentId?: string
  agentStore: SmithStore<AgentState>
  contextUsageStore: ComposerContextUsageStore
  viewerContextId: string
}) {
  const queryClient = useQueryClient()
  const machineReadOnly = useMachineReadOnly()
  const hasReport = useMachineFeature("agent-context")
  const modelProvider = useSelector(
    agentStore,
    (state) => state.model?.provider
  )
  const modelId = useSelector(agentStore, (state) => state.model?.id)
  const modelName = useSelector(agentStore, (state) => state.model?.name)
  const model = React.useMemo(
    () => ({ id: modelId, name: modelName }),
    [modelId, modelName]
  )
  const view = useContextUsageView({
    activeAgentId,
    contextUsageStore,
    disabled: machineReadOnly,
    model,
    modelProvider,
    viewerContextId,
  })
  const triggerRef = React.useRef<HTMLButtonElement>(null)
  const barsRef = React.useRef<HTMLSpanElement>(null)
  const compactRef = React.useRef<HTMLSpanElement>(null)
  const fit = useUsageBarsFit(
    triggerRef,
    barsRef,
    compactRef,
    view?.rings.length ?? 0
  )
  const barsFit = fit !== "merged"
  if (!view) return null

  return (
    <DropdownMenu
      onOpenChange={(open) => {
        // The session and weekly usage change with each request, so the
        // menu gets them again when it opens.
        if (open)
          void queryClient.invalidateQueries({
            queryKey: smithQueryKeys.providerUsageAll(),
          })
      }}
    >
      <TitleTooltip
        title={
          view.percent == null
            ? "Context usage"
            : `${view.displayPercent} of the context used`
        }
        // The labeled bars say the same, so the tooltip shows only for the
        // merged rings and for the bars with one-letter labels.
        openWhen={() => fit !== "labeled"}
      >
        <DropdownMenuTrigger
          render={
            <Button
              type="button"
              variant="ghost"
              size="xs"
              ref={triggerRef}
              // Labeled bars when they fit in the row below the
              // composer (also on a phone), merged rings when they do not.
              className={cn(
                "relative h-7 shrink-0 cursor-pointer",
                barsFit ? "px-2" : "px-0"
              )}
              aria-label={view.ariaLabel}
            />
          }
        >
          {barsFit ? null : (
            <ContextUsageRings view={view} className="size-7" />
          )}
          {/* Both always rendered, so their widths can be measured; out of
              the layout and invisible while not chosen. */}
          <ContextUsageBars
            ref={barsRef}
            view={view}
            className={fit === "labeled" ? "flex" : MEASURE_ONLY}
          />
          <ContextUsageBars
            ref={compactRef}
            view={view}
            labels={false}
            className={fit === "compact" ? "flex" : MEASURE_ONLY}
          />
        </DropdownMenuTrigger>
      </TitleTooltip>
      {hasReport && activeAgentId ? (
        <DropdownMenuContent
          side="top"
          align="start"
          className="w-80 max-w-[calc(100vw-1.5rem)]"
        >
          <ContextReportDetails
            agentId={activeAgentId}
            view={view}
            viewerContextId={viewerContextId}
          />
          <DropdownMenuSeparator />
          <ContextUsageQuotaDetails view={view} />
          <DropdownMenuItem
            className="mt-1"
            onClick={() =>
              emitSmithEvent("smith:open-sidebar-tab", {
                tab: "plugin:context",
              })
            }
          >
            <GaugeIcon />
            Show details
          </DropdownMenuItem>
        </DropdownMenuContent>
      ) : (
        <DropdownMenuContent side="top" align="start" className="w-64">
          <DropdownMenuItem
            className="block"
            onClick={() =>
              emitSmithEvent("smith:open-agent-settings", {
                page: "agent-context",
              })
            }
          >
            <ContextUsageWindowDetails view={view} />
          </DropdownMenuItem>
          <ContextUsageQuotaDetails view={view} />
        </DropdownMenuContent>
      )}
    </DropdownMenu>
  )
})

/** What fills the context: the rows of the Context tab, without their lists. */
function ContextReportDetails({
  agentId,
  view,
  viewerContextId,
}: {
  agentId: string
  view: ContextUsageView
  viewerContextId: string
}) {
  const report = useContextReport({ agentId, viewerContextId }, true).data
  const [mark, setMark] = React.useState<ContextMark>()
  return (
    <div data-context-details className="px-1.5 pt-1 pb-0.5">
      <div className="flex items-baseline gap-2 text-sm">
        <span className="font-semibold">Context</span>
        <span className="ml-auto text-xs text-muted-foreground tabular-nums">
          {view.tokens != null
            ? shortTokens(view.tokens)
            : report
              ? shortTokens(report.tokens)
              : "?"}
          {view.compacts
            ? ` · compacts at ${view.compactContextWindow}`
            : ` of ${view.compactContextWindow}`}
        </span>
      </div>
      <ContextPartsBar
        className="mt-2 mb-1.5"
        report={report}
        mark={mark}
        onMark={setMark}
      />
      {report
        ? report.parts.map((part) => (
            <div
              key={part.id}
              className={cn(
                "-mx-1.5 flex h-6 items-center gap-2 rounded-sm px-1.5 text-sm",
                mark?.id === part.id && "bg-hover"
              )}
              onPointerEnter={() => setMark({ id: part.id })}
              onPointerLeave={() => setMark(undefined)}
            >
              <ContextDot className={CONTEXT_PARTS[part.id].color} />
              <span className="min-w-0 flex-1 truncate">
                {CONTEXT_PARTS[part.id].label}
              </span>
              <span className="text-muted-foreground tabular-nums">
                {shortTokens(part.tokens)}
              </span>
            </div>
          ))
        : // The usual number of rows, so the menu keeps its height.
          Array.from({ length: 7 }, (_, index) => (
            <div key={index} className="h-6" />
          ))}
    </div>
  )
}

const MEASURE_ONLY = "invisible absolute top-0 left-0 flex"

/**
 * How the usage fits in the row of the composer controls: bars
 * with word labels, bars with one-letter labels, or merged rings. It compares the
 * row width less the other controls with the natural widths of the two
 * bar forms (plus the trigger padding).
 */
function useUsageBarsFit(
  triggerRef: React.RefObject<HTMLButtonElement | null>,
  labeledRef: React.RefObject<HTMLSpanElement | null>,
  compactRef: React.RefObject<HTMLSpanElement | null>,
  ringCount: number
) {
  const [fit, setFit] = React.useState<"labeled" | "compact" | "merged">(
    "merged"
  )
  React.useLayoutEffect(() => {
    const trigger = triggerRef.current
    const labeled = labeledRef.current
    const compact = compactRef.current
    const row = trigger?.parentElement
    if (!trigger || !labeled || !compact || !row) return
    const measure = () => {
      const style = getComputedStyle(row)
      const gap = parseFloat(style.columnGap) || 0
      let others = 0
      let count = 0
      for (const child of Array.from(row.children)) {
        if (child === trigger || !(child instanceof HTMLElement)) continue
        // The natural width: a control that the bars squeeze is narrower
        // than its text, and its text then runs under the bars.
        others += Math.max(
          child.getBoundingClientRect().width,
          child.scrollWidth
        )
        count += 1
      }
      const available =
        row.clientWidth -
        (parseFloat(style.paddingLeft) || 0) -
        (parseFloat(style.paddingRight) || 0) -
        others -
        gap * count
      // 16 px: the trigger's padding when it shows bars.
      setFit(
        labeled.scrollWidth + 16 <= available
          ? "labeled"
          : compact.scrollWidth + 16 <= available
            ? "compact"
            : "merged"
      )
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(row)
    observer.observe(labeled)
    observer.observe(compact)
    // The other controls change width too: a new model or reasoning label.
    for (const child of Array.from(row.children))
      if (child !== trigger) observer.observe(child)
    // Labels measured before the web font loads are too narrow.
    void document.fonts?.ready.then(measure)
    return () => observer.disconnect()
  }, [triggerRef, labeledRef, compactRef, ringCount])
  return fit
}
