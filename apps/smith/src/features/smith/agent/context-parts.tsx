import * as React from "react"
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

export type ContextDraft = Record<string, string>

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
    placeholderData: (before) => before,
  })
}

type ContextMark = {
  id: string
  from?: number
  size?: number
}

export type MarkOnHover = (
  mark: ContextMark | undefined
) => (event: React.PointerEvent) => void

export function useContextMark() {
  const [mark, setMark] = React.useState<ContextMark>()
  const markOnHover: MarkOnHover = (next) => (event) => {
    if (event.pointerType !== "touch") setMark(next)
  }
  return [mark, markOnHover] as const
}

export function ContextPartsBar({
  className,
  mark,
  markOnHover,
  report,
}: {
  className?: string
  mark: ContextMark | undefined
  markOnHover: MarkOnHover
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
      onPointerLeave={markOnHover(undefined)}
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
            onPointerEnter={markOnHover(id === "free" ? undefined : { id })}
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
