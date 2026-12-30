/** The parts of the context as one bar, for the menu and the Context tab. */
import { useQuery } from "@tanstack/react-query"

import { TitleTooltip } from "@/components/ui/tooltip"
import {
  CONTEXT_PARTS,
  contextLimit,
  shortTokens,
  type ContextHistory,
  type ContextReport,
} from "@/features/smith/agent/context-report"
import { buildRequestUrl, fetchJson } from "@/features/smith/app-shell-utils"
import { smithQueryKeys } from "@/features/smith/query-keys"
import { useMachineId } from "@/lib/smith/machine-context"
import { cn } from "@/lib/utils"

type ContextScope = { agentId: string; viewerContextId: string }

/** A new agent before its first prompt: its folder, profile and model. */
export type ContextDraft = Record<string, string>

/** A new reply marks both reads as old (`use-app-shell-agent-sync.ts`). */
export function useContextReport(
  { agentId, viewerContextId }: ContextScope,
  enabled: boolean
) {
  const machineId = useMachineId()
  return useQuery({
    queryKey: [...smithQueryKeys.agentContext(viewerContextId, agentId), "now"],
    queryFn: () =>
      fetchJson<ContextReport>(
        buildRequestUrl("/api/agent/context", {
          machineId,
          contextId: viewerContextId,
          agentId,
        })
      ),
    enabled,
    staleTime: Infinity,
  })
}

/** What a new agent starts with. */
export function useContextPreview(
  draft: ContextDraft | undefined,
  viewerContextId: string,
  enabled: boolean
) {
  const machineId = useMachineId()
  return useQuery({
    queryKey: [
      ...smithQueryKeys.agentContext(viewerContextId, "draft"),
      machineId,
      draft,
    ],
    queryFn: () =>
      fetchJson<ContextReport>(
        buildRequestUrl("/api/agent/context/preview", {
          machineId,
          contextId: viewerContextId,
          searchParams: draft,
        })
      ),
    enabled: enabled && draft !== undefined,
  })
}

export function useContextHistory(
  { agentId, viewerContextId }: ContextScope,
  span: "recent" | "all",
  enabled: boolean
) {
  const machineId = useMachineId()
  return useQuery({
    queryKey: [...smithQueryKeys.agentContext(viewerContextId, agentId), span],
    queryFn: () =>
      fetchJson<ContextHistory>(
        buildRequestUrl("/api/agent/context/history", {
          machineId,
          contextId: viewerContextId,
          agentId,
          searchParams: { span },
        })
      ),
    enabled,
    staleTime: Infinity,
    // The other span stays until this one comes.
    placeholderData: (before) => before,
  })
}

/** What the pointer is on in the list: a part, or one line of it. */
export type ContextMark = {
  id: string
  /** Where the line is in its part, from 0 to 1. */
  from?: number
  size?: number
}

/**
 * The whole bar is the limit: the empty part is what is left. Each part names
 * itself in a tooltip; it takes the pointer also just above and below the bar. With `mark`, only that part has its full
 * color; `onMark` tells which part the pointer is on.
 */
export function ContextPartsBar({
  className,
  mark,
  onMark,
  report,
}: {
  className?: string
  mark?: ContextMark
  onMark?: (mark: ContextMark | undefined) => void
  report: ContextReport | undefined
}) {
  const used = report?.tokens ?? 0
  const limit = Math.max(used, (report && contextLimit(report)) ?? 0)
  const segments = (report?.parts ?? []).map(({ id, tokens }) => ({
    id: id as string,
    tokens,
    ...CONTEXT_PARTS[id],
  }))
  if (!report || limit > used)
    segments.push({
      id: "free",
      tokens: limit - used,
      label: "Free",
      color: "bg-foreground/15",
    })
  return (
    <div
      aria-hidden="true"
      data-context-bar
      className={cn("flex h-2 items-center gap-px", className)}
      onPointerLeave={() => onMark?.(undefined)}
    >
      {segments.map(({ color, id, label, tokens }) => {
        const share = limit > 0 ? tokens / limit : 1
        const line = mark?.id === id && mark.size !== undefined ? mark : null
        const quiet = mark && id !== "free" && (mark.id !== id || line)
        const segment = (
          <span
            key={id}
            className="group/segment min-w-[3px] py-1.5"
            style={{ width: `${share * 100}%` }}
            onPointerEnter={() => onMark?.(id === "free" ? undefined : { id })}
          >
            <span className="relative block h-2 overflow-hidden group-first/segment:rounded-l-full group-last/segment:rounded-r-full">
              <span
                className={cn(
                  "absolute inset-0 transition-opacity",
                  color,
                  quiet && "opacity-30"
                )}
              />
              {line ? (
                <span
                  data-context-mark
                  className={cn("absolute inset-y-0 min-w-[3px]", color)}
                  // From the right at the end, so a thin line stays inside.
                  style={{
                    width: `${(line.size ?? 0) * 100}%`,
                    ...((line.from ?? 0) > 0.5
                      ? {
                          right: `${Math.max(0, 1 - (line.from ?? 0) - (line.size ?? 0)) * 100}%`,
                        }
                      : { left: `${(line.from ?? 0) * 100}%` }),
                  }}
                />
              ) : null}
            </span>
          </span>
        )
        return report ? (
          <TitleTooltip
            key={id}
            title={`${label} · ${shortTokens(tokens)} · ${share < 0.01 ? "<1" : Math.round(share * 100)}%`}
          >
            {segment}
          </TitleTooltip>
        ) : (
          segment
        )
      })}
    </div>
  )
}

export function ContextDot({ className }: { className: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn("size-2 shrink-0 rounded-[3px]", className)}
    />
  )
}
