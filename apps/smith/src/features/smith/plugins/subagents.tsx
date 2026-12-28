import * as React from "react"
import {
  DiagramFlowVerticalIcon,
  GitForkIcon,
  HourglassIcon,
  MessageCircleQuestionIcon,
  SquareIcon,
} from "lucide-react"
import { toast } from "@/lib/smith/toast"

import { Button } from "@/components/ui/button"
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
} from "@/components/ui/item"
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover"
import { Spinner } from "@/components/ui/spinner"
import {
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceLine,
  TraceSummary,
  TraceTitle,
} from "@/components/ui/trace"
import { TitleTooltip } from "@/components/ui/tooltip"
import { agentWaitingLabel } from "@/features/smith/agent-waiting"
import { emitSmithEvent } from "@/features/smith/agent/events"
import {
  FADE_UNDER_ACTIONS,
  REVEAL_ON_HOVER,
} from "@/features/smith/agent/shared"
import {
  postAgentJson,
  useAgentExtensions,
  type AgentExtensionState,
} from "@/features/smith/agent/agent-extensions"
import { SubagentQuestion } from "@/features/smith/agent/subagent-question-card"
import {
  errorText,
  IconAction,
  relativeTime,
  useNow,
} from "@/features/smith/agent/shared"
import {
  registerToolRenderer,
  toolArgs,
  toolDetails,
  useToolRenderContext,
  type ToolRendererProps,
} from "@/features/smith/tool-renderers/registry"
import { traceStatus } from "@/components/ai-elements/status-icon"
import { plainPreview } from "@/features/smith/plain-preview"
import { cn } from "@/lib/utils"
import { useMachineId } from "@/lib/smith/machine-context"
import type { RightSidebarPluginProps, SmithWebPlugin } from "./contract"

export type Subagent = {
  id: string
  title: string
  cwd: string
  busy: boolean
  needsInput: boolean
  /** It is done and the user has not opened it since. */
  unread?: boolean
  /** What the idle subagent waits for before it continues. */
  waiting?: string
  worktreeBranch?: string
  messageCount: number
  lastMessagePreview?: string
  lastMessageAt?: number
}

function stopAgent(
  machineId: string,
  viewerContextId: string,
  agentId: string
) {
  void postAgentJson(
    machineId,
    viewerContextId,
    agentId,
    "/api/abort",
    {}
  ).catch((error: unknown) => toast.error(errorText(error)))
}

function SubagentStatus({ subagent }: { subagent: Subagent }) {
  if (subagent.needsInput)
    return (
      <MessageCircleQuestionIcon
        className="size-4 shrink-0 text-amber-500"
        aria-label="Waiting for you"
      />
    )
  if (subagent.busy) return <Spinner size="xs" aria-label="Working" />
  // The same hourglass as the agent's row in the left sidebar.
  if (subagent.waiting)
    return (
      <HourglassIcon
        className="size-3.5 shrink-0 text-muted-foreground"
        aria-label={agentWaitingLabel(subagent.waiting)}
      />
    )
  // Done uses the blue dot of the left sidebar. Green is for jobs.
  const done = Boolean(subagent.lastMessageAt)
  return (
    <span
      className={cn(
        "size-2 shrink-0 rounded-full",
        done ? "bg-primary" : "bg-muted-foreground/40"
      )}
      aria-label={done ? "Done" : "Idle"}
    />
  )
}

function subagentStatusText(subagent: Subagent, now: number) {
  if (subagent.needsInput) return "Waiting for your answer"
  if (subagent.busy) return "Working"
  if (subagent.waiting) return agentWaitingLabel(subagent.waiting)
  return subagent.lastMessageAt
    ? `Done ${relativeTime(subagent.lastMessageAt, now)}`
    : "Idle"
}

function SubagentRow({
  subagent,
  now,
  viewerContextId,
}: {
  subagent: Subagent
  now: number
  viewerContextId: string
}) {
  const machineId = useMachineId()
  return (
    <Item
      size="sm"
      className="group/row relative items-start p-0 hover:bg-muted/50"
    >
      <button
        type="button"
        aria-label={`Open ${subagent.title}`}
        className="flex min-w-0 flex-1 items-start gap-2 rounded-md px-1.5 py-1.5 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        onClick={() =>
          emitSmithEvent("smith:open-agent", { agentId: subagent.id })
        }
      >
        <span className="mt-1 flex size-4 shrink-0 items-center justify-center">
          <SubagentStatus subagent={subagent} />
        </span>
        <ItemContent
          className={cn("min-w-0", subagent.busy && FADE_UNDER_ACTIONS)}
          style={
            subagent.busy
              ? ({ "--actions-width": "1.75rem" } as React.CSSProperties)
              : undefined
          }
        >
          <ItemTitle className="block max-w-full truncate">
            {subagent.title}
          </ItemTitle>
          <ItemDescription className="line-clamp-1 break-all">
            {[
              subagentStatusText(subagent, now),
              plainPreview(subagent.lastMessagePreview ?? ""),
            ]
              .filter(Boolean)
              .join(" · ")}
          </ItemDescription>
          {subagent.worktreeBranch ? (
            <span className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
              <GitForkIcon
                className="size-3 shrink-0"
                aria-label="Worktree branch"
              />
              <span className="truncate">{subagent.worktreeBranch}</span>
            </span>
          ) : null}
        </ItemContent>
      </button>
      {subagent.busy ? (
        <ItemActions
          className={cn(
            "absolute top-0.5 right-1 group-focus-within/row:opacity-100",
            REVEAL_ON_HOVER
          )}
        >
          <IconAction
            label="Stop the subagent"
            icon={<SquareIcon />}
            tone="destructive"
            onClick={() => stopAgent(machineId, viewerContextId, subagent.id)}
          />
        </ItemActions>
      ) : null}
    </Item>
  )
}

function subagentsFrom(state: Record<string, unknown>) {
  return (state.subagents as Array<Subagent> | undefined) ?? []
}

type SubagentsListProps = {
  state: AgentExtensionState
  viewerContextId: string
}

function subagentsSummary(state: AgentExtensionState) {
  const subagents = subagentsFrom(state)
  // One state for each subagent, as in its row.
  const asking = subagents.filter((subagent) => subagent.needsInput)
  const rest = subagents.filter((subagent) => !subagent.needsInput)
  const working = rest.filter((subagent) => subagent.busy)
  const idle = rest.filter((subagent) => !subagent.busy)
  const waiting = idle.filter((subagent) => subagent.waiting)
  // Only what the user has not seen: the others can be old.
  const done = idle.filter((subagent) => !subagent.waiting && subagent.unread)
  return (
    [
      asking.length && `${asking.length} waiting for you`,
      working.length && `${working.length} working`,
      waiting.length && `${waiting.length} waiting`,
      done.length && `${done.length} done`,
    ]
      .filter(Boolean)
      .join(", ") || undefined
  )
}

function subagentsBusy(state: AgentExtensionState) {
  return subagentsFrom(state).some(
    (subagent) =>
      subagent.busy || subagent.needsInput || Boolean(subagent.waiting)
  )
}

function SubagentsSection({ state, viewerContextId }: SubagentsListProps) {
  const now = useNow()
  return (
    <ItemGroup className="gap-0.5">
      {subagentsFrom(state).map((subagent) => (
        <SubagentRow
          key={subagent.id}
          subagent={subagent}
          now={now}
          viewerContextId={viewerContextId}
        />
      ))}
    </ItemGroup>
  )
}

function SubagentsActions({ state, viewerContextId }: SubagentsListProps) {
  const machineId = useMachineId()
  const busy = subagentsFrom(state).filter((subagent) => subagent.busy)
  if (busy.length < 2) return null
  return (
    <IconAction
      label={`Stop all ${busy.length} subagents`}
      icon={<SquareIcon />}
      tone="destructive"
      onClick={() => {
        for (const subagent of busy)
          stopAgent(machineId, viewerContextId, subagent.id)
      }}
    />
  )
}

/** A subagent works, waits, needs the user, or is done and unread. */
const subagentsNeedNotice = (state: AgentExtensionState) =>
  subagentsBusy(state) ||
  subagentsFrom(state).some((subagent) => subagent.unread)

/** Whether the chip shows, so that the conversation leaves space for it. */
export function useShowsSubagents(viewerContextId: string, agentId?: string) {
  return (
    useAgentExtensions(viewerContextId, agentId, true, subagentsNeedNotice)
      .data === true
  )
}

/** The most important state of the subagents, as the icon of the button. */
function SubagentsIcon({ subagents }: { subagents: Array<Subagent> }) {
  const live =
    subagents.find((subagent) => subagent.needsInput) ??
    subagents.find((subagent) => subagent.busy) ??
    subagents.find((subagent) => subagent.waiting) ??
    subagents.find((subagent) => subagent.unread)
  return live ? (
    <SubagentStatus subagent={live} />
  ) : (
    <DiagramFlowVerticalIcon
      aria-hidden="true"
      className="text-muted-foreground"
    />
  )
}

/**
 * What each subagent does, behind a button that shows only while one of them
 * is of interest: a button in the header on the desktop, and a chip that floats
 * at the top of the conversation on the phone.
 */
export function SubagentsButton({
  agentId,
  variant,
  viewerContextId,
}: {
  agentId: string
  variant: "header" | "chip"
  viewerContextId: string
}) {
  const [open, setOpen] = React.useState(false)
  const state = useAgentExtensions(viewerContextId, agentId).data ?? {}
  // The popup stays while the user reads it.
  if (!open && !subagentsNeedNotice(state)) return null
  const subagents = subagentsFrom(state)
  const summary = subagentsSummary(state)
  const count =
    subagents.length === 1 ? "1 subagent" : `${subagents.length} subagents`
  const label = summary ? `${count}: ${summary}` : count
  return (
    <Popover open={open} onOpenChange={setOpen}>
      {variant === "header" ? (
        <TitleTooltip title={label}>
          <PopoverTrigger
            render={
              <Button
                type="button"
                variant="ghost"
                aria-label={label}
                data-subagents-button="true"
                className="gap-1.5 px-2 font-normal tabular-nums"
              />
            }
          >
            <SubagentsIcon subagents={subagents} />
            {subagents.length}
            {/* In a narrow pane, the title needs the space. */}
            <span className="-ml-0.5 @max-lg:hidden">
              {subagents.length === 1 ? "subagent" : "subagents"}
            </span>
          </PopoverTrigger>
        </TitleTooltip>
      ) : (
        <PopoverTrigger
          render={
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-subagents-chip="true"
              className="h-7 max-w-full rounded-full bg-background px-3 text-xs font-normal shadow-md hover:bg-muted aria-expanded:bg-muted dark:bg-background dark:hover:bg-muted dark:aria-expanded:bg-muted"
            />
          }
        >
          <SubagentsIcon subagents={subagents} />
          <span className="truncate tabular-nums">{count}</span>
        </PopoverTrigger>
      )}
      <PopoverContent
        align={variant === "header" ? "end" : "center"}
        aria-label="Subagents"
        className="w-88 max-w-[calc(100vw-1.5rem)] gap-1 p-1.5"
      >
        <div className="flex h-7 items-center gap-2 pl-1.5">
          <PopoverTitle className="text-sm">Subagents</PopoverTitle>
          {summary ? (
            <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
              {summary}
            </span>
          ) : null}
          <SubagentsActions state={state} viewerContextId={viewerContextId} />
        </div>
        <div className="max-h-[min(24rem,60dvh)] overflow-y-auto overscroll-contain">
          <SubagentsSection state={state} viewerContextId={viewerContextId} />
        </div>
      </PopoverContent>
    </Popover>
  )
}

function SubagentsPanel({
  active,
  agentId,
  viewerContextId,
}: RightSidebarPluginProps) {
  const query = useAgentExtensions(
    viewerContextId,
    agentId,
    active && Boolean(agentId)
  )
  if (!agentId) return null
  const state = query.data ?? {}
  const subagents = subagentsFrom(state)
  const summary = subagentsSummary(state)
  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      <header className="flex shrink-0 items-center gap-2 border-b border-border/60 px-3 py-2">
        <DiagramFlowVerticalIcon
          aria-hidden="true"
          className="size-4 text-muted-foreground"
        />
        <h2 className="text-sm font-medium">Subagents</h2>
        {summary ? (
          <span className="min-w-0 truncate text-xs text-muted-foreground">
            {summary}
          </span>
        ) : null}
        <SubagentsActions state={state} viewerContextId={viewerContextId} />
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
        {subagents.length === 0 ? (
          <p className="px-2 py-6 text-center text-sm text-muted-foreground">
            No subagents yet. Ask the agent to delegate work with{" "}
            <code className="font-mono">spawn_subagent</code>.
          </p>
        ) : (
          <SubagentsSection state={state} viewerContextId={viewerContextId} />
        )}
      </div>
    </div>
  )
}

type SpawnDetails = {
  agentId: string
  title?: string
  status?: "running" | "done"
  worktree?: { branch: string; path: string }
}

function SpawnCard({ block }: ToolRendererProps) {
  const { viewerContextId, agentId } = useToolRenderContext()
  const details = toolDetails<SpawnDetails>(block)
  const args = toolArgs(block)
  const query = useAgentExtensions(viewerContextId, agentId)
  const live = (query.data?.subagents as Array<Subagent> | undefined)?.find(
    (subagent) => subagent.id === details.agentId
  )
  const title =
    live?.title ??
    details.title ??
    (typeof args.name === "string" ? args.name : undefined) ??
    "Subagent"
  const goal = typeof args.goal === "string" ? args.goal : ""
  const running = live?.busy ?? block.running
  const hasDetails = Boolean(goal || details.worktree || block.isError)
  // Subagent, the AI Elements pattern
  // (https://ui.shadcn.com/docs/ai-elements/base/subagent): one Trace line
  // for the run, open to its goal. The Open button sits beside the trigger.
  return (
    <TraceCollapsible defaultOpen data-conversation-row="true">
      <div className="flex max-w-full min-w-0 items-center gap-2">
        <TraceCollapsibleTrigger
          data-conversation-tool-collapsible-trigger="true"
          disabled={!hasDetails}
        >
          <TraceLine status={traceStatus(running, block.isError)}>
            <TraceTitle className="shrink-0 overflow-visible font-medium whitespace-nowrap">
              Subagent
            </TraceTitle>
            <TraceSummary className="text-foreground">{title}</TraceSummary>
          </TraceLine>
        </TraceCollapsibleTrigger>
        {/* The status icon of the line shows that it works. */}
        {live && !live.busy ? <SubagentStatus subagent={live} /> : null}
        {details.agentId ? (
          <Button
            size="xs"
            variant="outline"
            className="shrink-0"
            onClick={() =>
              emitSmithEvent("smith:open-agent", {
                agentId: details.agentId!,
              })
            }
          >
            Open
          </Button>
        ) : null}
      </div>
      {live?.needsInput && details.agentId ? (
        <SubagentQuestion subagentId={details.agentId} title={title} />
      ) : null}
      {hasDetails ? (
        <TraceCollapsibleContent className="space-y-1.5 text-xs">
          {goal ? (
            <p className="line-clamp-3 text-muted-foreground">{goal}</p>
          ) : null}
          {details.worktree ? (
            <div className="flex items-center gap-1 text-muted-foreground">
              <GitForkIcon className="size-3" /> {details.worktree.branch}
            </div>
          ) : null}
          {block.isError ? (
            <pre className="whitespace-pre-wrap text-destructive">
              {block.output}
            </pre>
          ) : null}
        </TraceCollapsibleContent>
      ) : null}
    </TraceCollapsible>
  )
}

registerToolRenderer("spawn_subagent", { Card: SpawnCard })

registerToolRenderer("agents", {
  summary(block) {
    const args = toolArgs(block)
    const action = typeof args.action === "string" ? args.action : ""
    if (action === "send") {
      // The send action shows its target and message, as the old
      // send_to_session tool did.
      const id = typeof args.id === "string" ? args.id : ""
      const message = typeof args.message === "string" ? args.message : ""
      return [action, id, message].filter(Boolean).join(" · ")
    }
    if (action === "unsend") {
      // The text that the call took out of the queue, or the item ID.
      const id = typeof args.id === "string" ? args.id : ""
      const removed = toolDetails<{ removed: string }>(block).removed
      const item = typeof args.item === "string" ? args.item : ""
      return [action, id, typeof removed === "string" ? removed : item]
        .filter(Boolean)
        .join(" · ")
    }
    const ids = Array.isArray(args.ids)
      ? args.ids.join(", ")
      : typeof args.id === "string"
        ? args.id
        : typeof args.scope === "string"
          ? args.scope
          : ""
    return [action, ids, args.any === true ? "any" : ""]
      .filter(Boolean)
      .join(" · ")
  },
})

export const subagentsWebPlugin: SmithWebPlugin = {
  id: "subagents",
  contribute(contributions) {
    contributions.rightSidebarTab({
      id: "plugin:subagents",
      title: "Subagents",
      icon: <DiagramFlowVerticalIcon />,
      feature: "subagents",
      requiresAgent: true,
      indicator: (state) =>
        subagentsBusy(state) ? "The agent has live work" : undefined,
      Component: SubagentsPanel,
    })
  },
}
