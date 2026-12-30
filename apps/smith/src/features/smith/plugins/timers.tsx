/**
 * Timers (the `schedule` tool) and watches (the `watch` tool): the Agent
 * panel section, the chip above the composer, and the tool renderers. Old
 * transcripts have `schedule` calls with a `watch` action and a `check`
 * object; the renderers read both forms.
 */
import type { TabIndicator } from "@/features/smith/pane-tab"
import * as React from "react"
import { useQueryClient } from "@tanstack/react-query"
import { AlarmClockIcon, ChevronRightIcon, EyeIcon, XIcon } from "lucide-react"

import { Collapsible, CollapsibleTrigger } from "@/components/ui/collapsible"
import { ItemGroup } from "@/components/ui/item"
import { TraceCollapsibleContent } from "@/components/ui/trace"
import { REVEAL_ON_HOVER } from "@/features/smith/agent/shared"
import {
  agentExtensionsQueryKey,
  postAgentJson,
  refreshAgentExtensions,
  useAgentExtensions,
  type AgentExtensionState,
} from "@/features/smith/agent/agent-extensions"
import {
  errorText,
  FinishedGroup,
  IconAction,
  relativeTime,
  useNow,
} from "@/features/smith/agent/shared"
import {
  toolArgs,
  type ToolRendererProps,
} from "@/features/smith/tool-renderers/registry"
import type {
  RightSidebarPluginProps,
  SmithWebPlugin,
} from "@/features/smith/plugins/contract"
import {
  timerFacts,
  timerRowTime,
  watchOutput,
  withCancelled,
  type TimerItem,
} from "@/features/smith/plugins/timers-model"
import { cn } from "@/lib/utils"
import { useMachineId } from "@/lib/smith/machine-context"
import { toast } from "@/lib/smith/toast"

function timersOf(state: Record<string, unknown> | undefined) {
  return Array.isArray(state?.timers) ? (state.timers as Array<TimerItem>) : []
}

function useCancelTimer(viewerContextId: string, agentId: string | undefined) {
  const machineId = useMachineId()
  const queryClient = useQueryClient()
  return async (id: string) => {
    if (!agentId) return
    const queryKey = agentExtensionsQueryKey(viewerContextId, agentId)
    // A read that is on its way still has the item as it was.
    await queryClient.cancelQueries({ queryKey })
    queryClient.setQueryData<AgentExtensionState>(
      queryKey,
      (state) =>
        state && {
          ...state,
          timers: withCancelled(timersOf(state), id, Date.now()),
        }
    )
    try {
      await postAgentJson(
        machineId,
        viewerContextId,
        agentId,
        "/api/agent/timer/cancel",
        { id }
      )
    } catch (error) {
      toast.error(errorText(error))
    }
    // Also after an error: then the item is still there.
    refreshAgentExtensions(queryClient, viewerContextId, agentId)
  }
}

function cancelLabel(item: TimerItem) {
  return item.kind === "watch" ? "Stop watching" : "Cancel the timer"
}

/** One line, as a tool call in the conversation; the rest is in the open row. */
function TimerRow({
  item,
  now,
  onCancel,
}: {
  item: TimerItem
  now: number
  onCancel: () => void
}) {
  const Icon = item.kind === "watch" ? EyeIcon : AlarmClockIcon
  const pending = item.status === "pending"
  const output = watchOutput(item)
  return (
    <Collapsible role="listitem" className="group/row relative">
      <CollapsibleTrigger className="group/timer flex min-h-8 w-full min-w-0 cursor-pointer items-start gap-2 rounded-md px-1.5 py-1.5 text-left text-sm transition-colors outline-none hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50">
        <Icon
          className="mt-0.5 size-4 shrink-0 text-muted-foreground"
          aria-label={item.kind === "watch" ? "Watch" : "Timer"}
        />
        <span className="min-w-0 flex-1 truncate group-data-panel-open/timer:wrap-break-word group-data-panel-open/timer:whitespace-normal">
          {item.label}
        </span>
        <span
          className={cn(
            "shrink-0 text-muted-foreground tabular-nums",
            // The button to cancel takes this place; on a touch screen, it
            // has its own.
            pending &&
              "group-hover/row:opacity-0 group-has-[[data-timer-cancel]_:focus-visible]/row:opacity-0 [@media(hover:none)]:mr-7"
          )}
        >
          {timerRowTime(item, now)}
        </span>
        <ChevronRightIcon
          aria-hidden="true"
          className="mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform group-data-panel-open/timer:rotate-90"
        />
      </CollapsibleTrigger>
      {pending ? (
        <span data-timer-cancel className="absolute top-0.5 right-7 flex">
          <IconAction
            className={REVEAL_ON_HOVER}
            label={cancelLabel(item)}
            icon={<XIcon />}
            tone="destructive"
            onClick={onCancel}
          />
        </span>
      ) : null}
      <TraceCollapsibleContent
        rail={false}
        className="mt-0 space-y-2 pt-0.5 pr-1.5 pb-3 pl-7.5 text-sm"
      >
        {item.message !== item.label ? (
          <p className="wrap-break-word whitespace-pre-wrap text-muted-foreground">
            {item.message}
          </p>
        ) : null}
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5">
          {timerFacts(item, now).map(([name, value]) => (
            <React.Fragment key={name}>
              <dt className="text-muted-foreground">{name}</dt>
              <dd className="tabular-nums">{value}</dd>
            </React.Fragment>
          ))}
          {output && pending ? (
            <>
              <dt className="text-muted-foreground">Last check</dt>
              <dd className="tabular-nums">{relativeTime(item.lastAt, now)}</dd>
            </>
          ) : null}
        </dl>
        {output ? (
          <pre className="max-h-40 overflow-auto rounded-md bg-muted/50 px-2 py-1.5 font-mono text-xs wrap-anywhere whitespace-pre-wrap [tab-size:2] text-muted-foreground">
            {output}
          </pre>
        ) : null}
      </TraceCollapsibleContent>
    </Collapsible>
  )
}

function TimersSection({
  agentId,
  state,
  viewerContextId,
}: {
  agentId: string
  state: Record<string, unknown>
  viewerContextId: string
}) {
  const items = timersOf(state)
  const now = useNow(5_000)
  const cancel = useCancelTimer(viewerContextId, agentId)
  const row = (item: TimerItem) => (
    <TimerRow
      key={item.id}
      item={item}
      now={now}
      onCancel={() => void cancel(item.id)}
    />
  )
  const active = items.filter((item) => item.status === "pending")
  const finished = items.filter((item) => item.status !== "pending")
  return (
    <div className="space-y-1.5">
      {active.length ? (
        <ItemGroup className="gap-0.5">{active.map(row)}</ItemGroup>
      ) : (
        <p className="px-1 text-xs text-muted-foreground">Nothing waits now.</p>
      )}
      <FinishedGroup count={finished.length}>
        <ItemGroup className="gap-0.5">{finished.map(row)}</ItemGroup>
      </FinishedGroup>
    </div>
  )
}

function watchSummary(block: ToolRendererProps["block"]) {
  const args = toolArgs(block)
  // Old calls: schedule { action: "watch", check: { type, ... } }.
  const check =
    args.check && typeof args.check === "object"
      ? (args.check as Record<string, unknown>)
      : args
  const kind = check.kind ?? check.type
  const target = [check.command, check.url, check.path, check.pr].find(
    (value) => typeof value === "string"
  ) as string | undefined
  return [
    typeof kind === "string" ? kind : "",
    target,
    typeof check.until === "string" ? `until ${check.until}` : "",
  ]
    .filter(Boolean)
    .join(" ")
}

function actionSummary(args: Record<string, unknown>) {
  if (args.action === "list") return "list"
  if (args.action === "cancel")
    return `cancel ${typeof args.id === "string" ? args.id : ""}`.trim()
  return undefined
}

function TimersPanel({
  agentId,
  active,
  viewerContextId,
}: RightSidebarPluginProps) {
  const query = useAgentExtensions(
    viewerContextId,
    agentId,
    active && Boolean(agentId)
  )
  if (!agentId) return null
  const state = query.data ?? {}
  const items = timersOf(state)
  const waiting = items.filter((item) => item.status === "pending").length
  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      <header className="flex shrink-0 items-center gap-2 border-b border-border/60 px-3 py-2">
        <AlarmClockIcon
          aria-hidden="true"
          className="size-4 text-muted-foreground"
        />
        <h2 className="text-sm font-medium">Timers and watches</h2>
        {waiting > 0 ? (
          <span className="text-xs text-muted-foreground">
            {waiting} waiting
          </span>
        ) : null}
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
        {items.length === 0 ? (
          <p className="px-2 py-6 text-center text-sm text-muted-foreground">
            No timers or watches yet. Ask the agent to set a timer or watch a
            condition.
          </p>
        ) : (
          <TimersSection
            agentId={agentId}
            state={state}
            viewerContextId={viewerContextId}
          />
        )}
      </div>
    </div>
  )
}

/** The timers and watches that wait. They do not run, so there is no dot. */
function pendingTimers(
  state: Record<string, unknown>
): TabIndicator | undefined {
  const count = timersOf(state).filter(
    (item) => item.status === "pending"
  ).length
  return count ? { label: `${count} active`, count, dot: false } : undefined
}

export const timersWebPlugin: SmithWebPlugin = {
  id: "timers",
  contribute(contributions) {
    contributions.rightSidebarTab({
      id: "plugin:timers",
      title: "Timers",
      keywords: ["watches", "schedule"],
      icon: <AlarmClockIcon />,
      requiresAgent: true,
      indicator: pendingTimers,
      Component: TimersPanel,
    })

    contributions.toolRenderer("schedule", {
      summary(block) {
        const args = toolArgs(block)
        const action = actionSummary(args)
        if (action) return action
        if (args.action === "watch" || args.check) return watchSummary(block)
        const when =
          typeof args.in === "string"
            ? `in ${args.in}`
            : typeof args.at === "string"
              ? `at ${args.at}`
              : typeof args.every === "string"
                ? `every ${args.every}`
                : typeof args.cron === "string"
                  ? `cron ${args.cron}`
                  : ""
        const label =
          typeof args.label === "string"
            ? args.label
            : typeof args.message === "string"
              ? args.message
              : ""
        return [when, label].filter(Boolean).join(" · ")
      },
    })

    contributions.toolRenderer("watch", {
      summary(block) {
        return actionSummary(toolArgs(block)) ?? watchSummary(block)
      },
    })
  },
}
