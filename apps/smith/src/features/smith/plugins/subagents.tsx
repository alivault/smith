import type { TabIndicator } from "@/features/smith/pane-tab"
import * as React from "react"
import {
  ArchiveIcon,
  BotIcon,
  ClockIcon,
  FolderXIcon,
  GitForkIcon,
  MessageCircleQuestionIcon,
  Maximize2Icon,
  Settings2Icon,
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
import { AgentContextMenu } from "@/features/smith/agent-context-menu"
import {
  agentRowStatus,
  subagentsWorkingLabel,
} from "@/features/smith/agent-rows"
import {
  useSidebarAgent,
  useWorkingParents,
} from "@/features/smith/sidebar-store-context"
import { agentWaitingLabel } from "@/features/smith/agent-waiting"
import {
  emitSmithEvent,
  type SmithEventMap,
} from "@/features/smith/agent/events"
import {
  FADE_UNDER_ACTIONS,
  FLOATING_BUTTON_CLASS,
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
  timeAgo,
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
import { agentListEntryKey } from "@/lib/smith"
import type { AgentListEntry } from "@/lib/smith/api"
import { cn } from "@/lib/utils"
import { useMachineId } from "@/lib/smith/machine-context"
import { NearView, useNearView } from "@/features/smith/near-view"
import {
  chunksOf,
  isFinished,
  linesOfRows,
  ROWS_IN_CHUNK,
  shownSubagents,
} from "./subagents-model"
import type { RightSidebarPluginProps, SmithWebPlugin } from "./contract"

export type Subagent = {
  id: string
  title: string
  cwd: string
  busy: boolean
  needsInput: boolean
  unread?: boolean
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

function subagentState(
  subagent: Subagent,
  workingParents: ReadonlySet<string>
) {
  return agentRowStatus(
    { ...subagent, streaming: subagent.busy },
    { working: workingParents.has(subagent.id) ? 1 : 0 }
  )
}

function SubagentStatus({ subagent }: { subagent: Subagent }) {
  const workingParents = useWorkingParents()
  switch (subagentState(subagent, workingParents)) {
    case "waiting":
      return (
        <MessageCircleQuestionIcon
          className="size-4 shrink-0 text-amber-500"
          aria-label="Waiting for you"
        />
      )
    case "working":
      return <Spinner size="xs" aria-label="Working" />
    case "pending":
      return (
        <ClockIcon
          className="size-3.5 shrink-0 text-muted-foreground"
          aria-label={agentWaitingLabel(subagent.waiting ?? "")}
        />
      )
    case "done":
      return (
        <span
          role="img"
          className="size-2 shrink-0 rounded-full bg-primary"
          aria-label="Done, unread"
        />
      )
    default:
      return null
  }
}

function subagentStatusText(
  subagent: Subagent,
  now: number,
  workingParents: ReadonlySet<string>
) {
  const state = subagentState(subagent, workingParents)
  if (state === "waiting") return "Waiting for your answer"
  if (state === "working")
    return subagent.busy ? "Working" : "Its subagents work"
  if (state === "pending") return agentWaitingLabel(subagent.waiting ?? "")
  return subagent.lastMessageAt
    ? `Done ${timeAgo(subagent.lastMessageAt, now)}`
    : "Idle"
}

function useSubagentActions(subagent: Subagent) {
  const machineId = useMachineId()
  const path = `smith:${subagent.id}`
  const key = agentListEntryKey({ path })
  const { entry: known, pinned } = useSidebarAgent(key)
  const entry: AgentListEntry = {
    ...known,
    path,
    id: subagent.id,
    cwd: subagent.cwd,
    title: subagent.title,
    streaming: subagent.busy,
    unread: subagent.unread,
    worktreeBranch: subagent.worktreeBranch,
  }
  const run = (action: SmithEventMap["smith:agent-menu"]["action"]) =>
    emitSmithEvent("smith:agent-menu", { machineId, entry, action })
  return { entry, key, pinned, run }
}

function SubagentMenu({
  subagent,
  viewerContextId,
  children,
}: {
  subagent: Subagent
  viewerContextId: string
  children: React.ReactElement
}) {
  const machineId = useMachineId()
  const { entry, key, pinned, run } = useSubagentActions(subagent)
  return (
    <AgentContextMenu
      entry={entry}
      pinnedAgentKeys={pinned ? [key] : []}
      actions={{
        onStopAgent: () => stopAgent(machineId, viewerContextId, subagent.id),
        onTogglePinnedAgent: () => run("pin"),
        onSetAgentUnread: (_, unread) => run(unread ? "unread" : "read"),
        onRenameAgent: () => run("rename"),
        onDeleteAgent: (_, options) =>
          run(options?.removeWorktree ? "removeWorktree" : "archive"),
      }}
    >
      {children}
    </AgentContextMenu>
  )
}

function previewText({ lastMessagePreview = "" }: Subagent) {
  return lastMessagePreview
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/\*\*|`/g, "")
    .replace(/^#{1,6} /, "")
    .trim()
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
  const workingParents = useWorkingParents()
  const machineId = useMachineId()
  const { run } = useSubagentActions(subagent)
  const state = subagentState(subagent, workingParents)
  const finished = isFinished(state)
  const actions = subagent.busy ? (
    <IconAction
      label="Stop the subagent"
      icon={<SquareIcon />}
      tone="destructive"
      onClick={() => stopAgent(machineId, viewerContextId, subagent.id)}
    />
  ) : finished ? (
    <>
      {subagent.worktreeBranch ? (
        <IconAction
          label="Archive and remove worktree…"
          icon={<FolderXIcon />}
          onClick={() => run("removeWorktree")}
        />
      ) : null}
      <IconAction
        label="Archive"
        icon={<ArchiveIcon />}
        onClick={() => run("archive")}
      />
    </>
  ) : null
  const actionsWidth = finished && subagent.worktreeBranch ? "4rem" : "2rem"
  return (
    <SubagentMenu subagent={subagent} viewerContextId={viewerContextId}>
      <Item
        size="sm"
        className="group/row relative items-start p-0 select-none hover:bg-hover data-popup-open:bg-hover"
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
            className={cn("min-w-0", actions && FADE_UNDER_ACTIONS)}
            style={{ "--actions-width": actionsWidth } as React.CSSProperties}
          >
            <ItemTitle className="block max-w-full truncate">
              {subagent.title}
            </ItemTitle>
            <ItemDescription className="line-clamp-1 break-all">
              {[
                subagentStatusText(subagent, now, workingParents),
                previewText(subagent),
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
        {actions ? (
          <ItemActions
            className={cn(
              "absolute top-0.5 right-1 gap-0.5 group-focus-within/row:opacity-100",
              REVEAL_ON_HOVER
            )}
          >
            {actions}
          </ItemActions>
        ) : null}
      </Item>
    </SubagentMenu>
  )
}

function subagentsFrom(state: Record<string, unknown>) {
  return (state.subagents as Array<Subagent> | undefined) ?? []
}

type SubagentsListProps = {
  state: AgentExtensionState
  viewerContextId: string
}

function subagentCounts(
  subagents: Array<Subagent>,
  workingParents: ReadonlySet<string>
) {
  const counts = { waiting: 0, working: 0, pending: 0, done: 0, idle: 0 }
  for (const subagent of subagents)
    counts[subagentState(subagent, workingParents)] += 1
  return counts
}

function subagentsSummary(counts: ReturnType<typeof subagentCounts>) {
  return [
    counts.waiting && `${counts.waiting} waiting for you`,
    counts.working && `${counts.working} working`,
    counts.pending && `${counts.pending} waiting`,
    counts.done && `${counts.done} done`,
  ]
    .filter(Boolean)
    .join(", ")
}

export function activeSubagents(
  state: AgentExtensionState
): TabIndicator | undefined {
  const count = subagentsFrom(state).filter(
    (subagent) => subagent.busy || subagent.needsInput || subagent.waiting
  ).length
  return count ? { label: `${count} active`, count } : undefined
}

type SubagentRowsProps = {
  subagents: Array<Subagent>
  now: number
  viewerContextId: string
}

function SubagentRows({ subagents, now, viewerContextId }: SubagentRowsProps) {
  return (
    <ItemGroup className="gap-0.5">
      {subagents.map((subagent) => (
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

function NearSubagentRows({
  first,
  ...props
}: SubagentRowsProps & { first: boolean }) {
  const view = useNearView({ lines: linesOfRows(props.subagents), hold: first })
  return (
    <NearView view={view}>
      <SubagentRows {...props} />
    </NearView>
  )
}

function SubagentsSection({ state, viewerContextId }: SubagentsListProps) {
  const now = useNow()
  const workingParents = useWorkingParents()
  const [showsOlder, setShowsOlder] = React.useState(false)
  const { shown, olderCount } = shownSubagents(
    subagentsFrom(state),
    (subagent) => isFinished(subagentState(subagent, workingParents)),
    showsOlder
  )
  return (
    <div className="flex flex-col gap-2.5">
      {shown.length > ROWS_IN_CHUNK ? (
        chunksOf(shown, ROWS_IN_CHUNK).map((subagents, index) => (
          <NearSubagentRows
            key={index}
            first={index === 0}
            subagents={subagents}
            now={now}
            viewerContextId={viewerContextId}
          />
        ))
      ) : (
        <SubagentRows
          subagents={shown}
          now={now}
          viewerContextId={viewerContextId}
        />
      )}
      {olderCount > 0 ? (
        <Button
          size="sm"
          variant="ghost"
          className="justify-start pl-7.5 font-normal text-muted-foreground"
          onClick={() => setShowsOlder(true)}
        >
          Show {olderCount} older
        </Button>
      ) : null}
    </div>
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

const hasSubagents = (state: AgentExtensionState) =>
  subagentsFrom(state).length > 0

export function useHasSubagents(viewerContextId: string, agentId?: string) {
  return (
    useAgentExtensions(viewerContextId, agentId, true, hasSubagents).data ===
    true
  )
}

function SubagentsIcon({ subagents }: { subagents: Array<Subagent> }) {
  const workingParents = useWorkingParents()
  const states = subagents.map((item) => subagentState(item, workingParents))
  const live = (["waiting", "working", "pending", "done"] as const)
    .map((state) => subagents[states.indexOf(state)])
    .find(Boolean)
  return live ? (
    <SubagentStatus subagent={live} />
  ) : (
    <BotIcon aria-hidden="true" className="text-muted-foreground" />
  )
}

export function SubagentsButton({
  agentId,
  viewerContextId,
}: {
  agentId: string
  viewerContextId: string
}) {
  const [open, setOpen] = React.useState(false)
  const workingParents = useWorkingParents()
  const state = useAgentExtensions(viewerContextId, agentId).data ?? {}
  const subagents = subagentsFrom(state)
  if (subagents.length === 0) return null
  const counts = subagentCounts(subagents, workingParents)
  const summary = subagentsSummary(counts)
  const all =
    subagents.length === 1 ? "1 subagent" : `${subagents.length} subagents`
  const working = counts.waiting ? 0 : counts.working
  const label = working ? subagentsWorkingLabel(working) : all
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            type="button"
            variant="outline"
            aria-label={summary ? `${all}: ${summary}` : all}
            data-subagents-button="true"
            className={cn(
              FLOATING_BUTTON_CLASS,
              "max-w-full shadow-md dark:shadow-black/40"
            )}
          />
        }
      >
        <SubagentsIcon subagents={subagents} />
        <span
          className={cn(
            "truncate tabular-nums",
            working > 0 && "shimmer shimmer-color-secondary-foreground/45"
          )}
        >
          {label}
        </span>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        side="top"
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
          <span className="ml-auto flex shrink-0 items-center gap-0.5">
            <SubagentsActions state={state} viewerContextId={viewerContextId} />
            <IconAction
              label="Open Subagents as a tab"
              icon={<Maximize2Icon />}
              onClick={() => {
                setOpen(false)
                emitSmithEvent("smith:open-sidebar-tab", {
                  tab: "plugin:subagents",
                })
              }}
            />
          </span>
        </div>
        <div
          data-near-view-root
          className="max-h-[min(24rem,60dvh)] overflow-y-auto overscroll-contain"
        >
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
  const workingParents = useWorkingParents()
  const query = useAgentExtensions(
    viewerContextId,
    agentId,
    active && Boolean(agentId)
  )
  if (!agentId) return null
  const state = query.data ?? {}
  const subagents = subagentsFrom(state)
  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      <header className="flex h-11 shrink-0 items-center gap-1 border-b border-border/60 pr-1.5 pl-3">
        <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
          {subagentsSummary(subagentCounts(subagents, workingParents)) ||
            (subagents.length > 1
              ? `${subagents.length} subagents`
              : "Subagents")}
        </span>
        <SubagentsActions state={state} viewerContextId={viewerContextId} />
        <IconAction
          label="Subagent settings"
          icon={<Settings2Icon />}
          onClick={() =>
            emitSmithEvent("smith:open-agent-settings", {
              page: "agent-subagents",
            })
          }
        />
      </header>
      <div
        data-near-view-root
        className="min-h-0 flex-1 overflow-y-auto px-2 py-2"
      >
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
      const id = typeof args.id === "string" ? args.id : ""
      const message = typeof args.message === "string" ? args.message : ""
      return [action, id, message].filter(Boolean).join(" · ")
    }
    if (action === "unsend") {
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
      keywords: ["children", "workers"],
      icon: <BotIcon />,
      feature: "subagents",
      requiresAgent: true,
      indicator: activeSubagents,
      Component: SubagentsPanel,
    })
  },
}
