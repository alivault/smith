import * as React from "react"
import { useQueryClient } from "@tanstack/react-query"
import { GaugeIcon } from "lucide-react"

import type { AgentState } from "@/lib/smith"

import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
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
  useContextMark,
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
import { useIsMobile } from "@/hooks/use-mobile"
import { cn } from "@/lib/utils"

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
  const isMobile = useIsMobile()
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
    view?.rings.length ?? 0,
    isMobile
  )
  const barsFit = fit !== "merged"
  if (!view) return null

  const refreshUsage = (open: boolean) => {
    if (open)
      void queryClient.invalidateQueries({
        queryKey: smithQueryKeys.providerUsageAll(),
      })
  }
  const showDetails = () =>
    emitSmithEvent("smith:open-sidebar-tab", { tab: "plugin:context" })
  const showSettings = () =>
    emitSmithEvent("smith:open-agent-settings", { page: "agent-context" })
  const button = (
    <Button
      type="button"
      variant="ghost"
      size="xs"
      ref={triggerRef}
      className={cn(
        "relative h-7 shrink-0 cursor-pointer",
        barsFit ? "px-2" : "px-0"
      )}
      aria-label={view.ariaLabel}
    />
  )
  const bars = (
    <>
      {barsFit ? null : <ContextUsageRings view={view} className="size-7" />}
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
    </>
  )
  const report =
    hasReport && activeAgentId ? (
      <ContextReportDetails
        agentId={activeAgentId}
        view={view}
        viewerContextId={viewerContextId}
      />
    ) : null

  if (isMobile)
    return (
      <Dialog onOpenChange={refreshUsage}>
        <DialogTrigger render={button}>{bars}</DialogTrigger>
        <DialogContent className="gap-0">
          <DialogHeader className="sr-only">
            <DialogTitle>Context</DialogTitle>
            <DialogDescription>
              What fills the context, and the usage limits.
            </DialogDescription>
          </DialogHeader>
          <div className="-mx-1.5">
            {report ?? <ContextUsageWindowDetails view={view} />}
            <div className="mx-1.5 my-2 h-(--line-width) bg-border/60" />
            <ContextUsageQuotaDetails view={view} />
          </div>
          <DialogClose
            render={<Button type="button" variant="outline" className="mt-3" />}
            onClick={report ? showDetails : showSettings}
          >
            {report ? <GaugeIcon data-icon="inline-start" /> : null}
            {report ? "Show details" : "Context settings"}
          </DialogClose>
        </DialogContent>
      </Dialog>
    )

  return (
    <DropdownMenu onOpenChange={refreshUsage}>
      <TitleTooltip
        title={
          view.percent == null
            ? "Context usage"
            : `${view.displayPercent} of the context used`
        }
        openWhen={() => fit !== "labeled"}
      >
        <DropdownMenuTrigger render={button}>{bars}</DropdownMenuTrigger>
      </TitleTooltip>
      {report ? (
        <DropdownMenuContent
          side="top"
          align="start"
          className="w-80 max-w-[calc(100vw-1.5rem)]"
        >
          {report}
          <DropdownMenuSeparator />
          <ContextUsageQuotaDetails view={view} />
          <DropdownMenuItem className="mt-1" onClick={showDetails}>
            <GaugeIcon />
            Show details
          </DropdownMenuItem>
        </DropdownMenuContent>
      ) : (
        <DropdownMenuContent side="top" align="start" className="w-64">
          <DropdownMenuItem className="block" onClick={showSettings}>
            <ContextUsageWindowDetails view={view} />
          </DropdownMenuItem>
          <ContextUsageQuotaDetails view={view} />
        </DropdownMenuContent>
      )}
    </DropdownMenu>
  )
})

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
  const [mark, markOnHover] = useContextMark()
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
        markOnHover={markOnHover}
      />
      {report
        ? report.parts.map((part) => (
            <div
              key={part.id}
              className={cn(
                "-mx-1.5 flex h-6 items-center gap-2 rounded-sm px-1.5 text-sm",
                mark?.id === part.id && "bg-hover"
              )}
              onPointerEnter={markOnHover({ id: part.id })}
              onPointerLeave={markOnHover(undefined)}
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
        : Array.from({ length: 7 }, (_, index) => (
            <div key={index} className="h-6" />
          ))}
    </div>
  )
}

const MEASURE_ONLY = "invisible absolute top-0 left-0 flex"

function useUsageBarsFit(
  triggerRef: React.RefObject<HTMLButtonElement | null>,
  labeledRef: React.RefObject<HTMLSpanElement | null>,
  compactRef: React.RefObject<HTMLSpanElement | null>,
  ringCount: number,
  isMobile: boolean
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
    for (const child of Array.from(row.children))
      if (child !== trigger) observer.observe(child)
    void document.fonts?.ready.then(measure)
    return () => observer.disconnect()
  }, [triggerRef, labeledRef, compactRef, ringCount, isMobile])
  return fit
}
