/** The parts of the context as one bar, for the menu and the Context tab. */
import { useQuery } from "@tanstack/react-query"

import {
  CONTEXT_PARTS,
  contextLimit,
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

/** The whole bar is the limit: the empty part is what is left. */
export function ContextPartsBar({
  className,
  report,
}: {
  className?: string
  report: ContextReport | undefined
}) {
  const limit = Math.max(
    report?.tokens ?? 0,
    (report && contextLimit(report)) ?? 0
  )
  return (
    <div
      aria-hidden="true"
      data-context-bar
      className={cn(
        "flex h-2 gap-px overflow-hidden rounded-full bg-foreground/15",
        className
      )}
    >
      {report?.parts.map((part) => (
        <span
          key={part.id}
          className={CONTEXT_PARTS[part.id].color}
          style={{ width: `${(part.tokens / limit) * 100}%` }}
        />
      ))}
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
