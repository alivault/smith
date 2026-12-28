import * as React from "react"
import {
  closestCenter,
  DndContext,
  DragOverlay,
  MeasuringStrategy,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core"
import {
  SortableContext,
  arrayMove,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable"
import { CSS } from "@dnd-kit/utilities"
import {
  ChevronDownIcon,
  ChevronRightIcon,
  ClockIcon,
  MessageCircleQuestionIcon,
  RefreshCwIcon,
} from "lucide-react"
import { toast } from "@/lib/smith/toast"

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from "@/components/ui/context-menu"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  useSidebar,
} from "@/components/ui/sidebar"
import { Spinner } from "@/components/ui/spinner"
import { TitleTooltip } from "@/components/ui/tooltip"
import { emitSmithEvent, useSmithEvent } from "@/features/smith/agent/events"
import { errorText, relativeTime } from "@/features/smith/agent/shared"
import { PENDING_AGENTS_LABEL } from "@/features/smith/agent-waiting"
import { fetchJson } from "@/features/smith/app-shell-utils"
import { Switch } from "@/components/ui/switch"
import { resetPreviewClient } from "@/features/smith/agent/preview-client"
import {
  helperRowText,
  reverseRowText,
  stopForward,
  useForwards,
} from "@/features/smith/forwarded-ports"
import { useMachineId } from "@/lib/smith/machine-context"
import {
  hubUrl,
  LOCAL_MACHINE_ID,
  machinePageUrl,
  openMachine,
  queueMachineAction,
  type MachineAction,
} from "@/lib/smith/machine"
import {
  appShortcut,
  formatShortcutLabel,
} from "@/features/smith/keyboard-shortcuts"
import { cn } from "@/lib/utils"
import {
  hasLiveJob,
  setAgentStatusFilter,
  toggleAgentStatusFilter,
  useAgentStatusFilter,
  type AgentStatusFilter,
} from "@/features/smith/agent-status-filter"
import {
  currentMachines,
  useMachines,
  viewerContextIdForSummaries,
  type MachineInfo,
  type MachineAgentSummary,
  type MachineState,
} from "@/features/smith/machine-store"
import {
  MachineSetupController,
  openAddMachine,
  openRepairMachine,
} from "@/features/smith/machine-setup-dialog"
import {
  canRepairMachine,
  machineNeedsApproval,
  problemText,
} from "@/features/smith/machine-setup"
import { ApproveInTailscaleButton } from "@/features/smith/tailscale-approve-button"
import { swapInOrder } from "@/features/smith/machines-page-model"
import { MoveProjectController } from "@/features/smith/move-project-dialog"
import {
  canUpdateMachine,
  endedUpdates,
  hubVersion,
  machinesToUpdate,
  machineVersion,
} from "@/features/smith/machine-update"

/**
 * The updates that this window started, for the toasts: machine ID → the
 * `startedAt` of the update.
 */
const updatesStartedHere = new Map<string, number>()

/** A toast for each update of this window that ended. */
function reportEndedUpdates(machines: ReadonlyArray<MachineInfo>) {
  for (const machine of endedUpdates(machines, updatesStartedHere)) {
    updatesStartedHere.delete(machine.id)
    const update = machine.update!
    if (update.state === "done")
      toast.success(
        `${machine.label} runs Smith ${update.version ?? machineVersion(machine) ?? ""}`.trim()
      )
    else
      toast.error(
        `Could not update ${machine.label}: ${update.message ?? "unknown error"}`,
        update.url
          ? {
              action: {
                label:
                  update.reason === "tailscale-check"
                    ? "Approve in Tailscale"
                    : "Open",
                onClick: () => window.open(update.url, "_blank", "noreferrer"),
              },
            }
          : undefined
      )
  }
}

type UpdatePlanEntry = {
  id: string
  label: string
  action: "update" | "skip"
  reason?: string
}

/**
 * Update Smith on machines to the hub's version. The hub answers at once;
 * the machine list shows the progress, and `MachinesDialogController`
 * shows a toast when an update ends.
 */
export async function updateMachines(ids: Array<string>) {
  try {
    const result = await fetchJson<{
      plan?: Array<UpdatePlanEntry>
      machines?: Array<MachineInfo>
    }>(hubUrl("/api/machines/update"), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ids }),
    })
    const plan = result.plan ?? []
    for (const entry of plan) {
      const startedAt = result.machines?.find(
        (machine) => machine.id === entry.id
      )?.update?.startedAt
      if (entry.action === "update" && startedAt !== undefined)
        updatesStartedHere.set(entry.id, startedAt)
    }
    // An update can end before this answer comes.
    reportEndedUpdates(currentMachines())
    const skipped = plan.filter((entry) => entry.action === "skip")
    if (skipped.length)
      toast.info(
        skipped
          .map((entry) => `${entry.label}: ${entry.reason ?? "skipped"}`)
          .join("\n")
      )
  } catch (error) {
    toast.error(errorText(error))
  }
}

const UPDATE_STEPS = {
  publishing: "Waiting for npm…",
  installing: "Installing…",
  restarting: "Restarting…",
  reconnecting: "Reconnecting…",
} as const

/** The Update button of a machine, with a spinner while it updates. */
function MachineUpdateButton({
  machine,
  hub,
}: {
  machine: MachineInfo
  hub: string | undefined
}) {
  const update = machine.update
  if (update?.state === "updating")
    return (
      <Button size="sm" variant="outline" disabled>
        <Spinner size="xs" />
        {update.step ? UPDATE_STEPS[update.step] : "Updating…"}
      </Button>
    )
  if (!canUpdateMachine(machine, hub)) return null
  return (
    <Button
      size="sm"
      variant="outline"
      onClick={() => void updateMachines([machine.id])}
    >
      Update to {hub}
    </Button>
  )
}

export async function machineAction(
  id: string,
  action: "retry" | "rename" | "enable" | "disable" | "remove",
  body: Record<string, unknown> = {}
) {
  try {
    await fetchJson(
      hubUrl(`/api/machines/${encodeURIComponent(id)}/${action}`),
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }
    )
  } catch (error) {
    toast.error(errorText(error))
  }
}

const STATE_LABELS: Record<MachineState, string> = {
  connecting: "Connecting",
  online: "Online",
  offline: "Offline",
  attention: "Needs attention",
  disabled: "Disabled",
}

export function machineStateLabel(machine: MachineInfo) {
  if (machineNeedsApproval(machine)) return "Needs approval"
  if (machine.state === "attention" && machine.problem?.kind === "update")
    return "Update needed"
  if (machine.state === "attention" && machine.problem?.kind === "auth")
    return "Sign-in needed"
  if (machine.state === "attention" && machine.problem?.kind === "stopped")
    return "Smith stopped"
  return STATE_LABELS[machine.state]
}

export function MachineStateDot({
  state,
  className,
}: {
  state: MachineState
  className?: string
}) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-block size-2 shrink-0 rounded-full",
        state === "online" && "bg-emerald-500",
        state === "connecting" && "animate-pulse bg-amber-500",
        state === "offline" && "bg-muted-foreground/50",
        state === "attention" && "bg-destructive",
        state === "disabled" && "border border-muted-foreground/50",
        className
      )}
    />
  )
}

/** A finished turn that nobody has read yet. */
export function isMachineAgentUnread(agent: MachineAgentSummary) {
  return (
    !agent.busy &&
    !agent.needsInput &&
    (agent.unread ??
      Boolean(agent.unreadBy?.includes(viewerContextIdForSummaries())))
  )
}

/** Count only the agents that the sidebar shows: those in its projects. */
export function agentCounts(machine: MachineInfo) {
  const projects = new Set(machine.summary?.projects ?? [])
  const agents = (machine.summary?.agents ?? []).filter((agent) =>
    projects.has(agent.project || agent.cwd)
  )
  return {
    total: agents.length,
    working: agents.filter((agent) => agent.busy && !agent.needsInput).length,
    // Not done yet, but not working.
    pending: agents.filter(
      (agent) => agent.waiting && !agent.busy && !agent.needsInput
    ).length,
    waiting: agents.filter((agent) => agent.needsInput).length,
    done: agents.filter(
      (agent) => !agent.waiting && isMachineAgentUnread(agent)
    ).length,
    live: agents.filter((agent) => hasLiveJob(agent.jobs)).length,
  }
}

/** The machine has a done agent that nobody has read yet. */
export function machineHasUnreadAgents(machine: MachineInfo) {
  return agentCounts(machine).done > 0
}

/** The machine has an agent that works now (not one that waits on a job). */
export function machineHasBusyAgents(machine: MachineInfo) {
  const projects = new Set(machine.summary?.projects ?? [])
  return (machine.summary?.agents ?? []).some(
    (agent) =>
      projects.has(agent.project || agent.cwd) &&
      agent.busy &&
      !agent.needsInput
  )
}

/**
 * A count in a machine heading. A click shows only the agents with that
 * state; a second click shows all agents again.
 */
function MachineCountButton({
  machine,
  filter,
  count,
  title,
  className,
  activeOnly,
  children,
}: {
  machine: MachineInfo
  filter: AgentStatusFilter
  count: number
  title: string
  className?: string
  /** Show the button only when its filter is on. */
  activeOnly: boolean
  children: React.ReactNode
}) {
  const active = Boolean(useAgentStatusFilter(machine.id)?.includes(filter))
  // The active filter keeps its button at 0, so you can remove it.
  if (!active && (count === 0 || activeOnly)) return null
  return (
    <TitleTooltip
      title={active ? `Show all agents` : `Show only ${title.toLowerCase()}`}
    >
      <Button
        variant="ghost"
        size="sm"
        aria-pressed={active}
        aria-label={`${count} ${title.toLowerCase()} on ${machine.label}`}
        className={cn(
          "h-6 shrink-0 gap-1 px-1.5 text-[11px] font-normal text-sidebar-foreground/50 hover:bg-sidebar-accent hover:text-sidebar-foreground",
          active &&
            "bg-sidebar-accent text-sidebar-foreground ring-1 ring-sidebar-border",
          className
        )}
        onClick={() => {
          setMachinesCollapsed([machine.id], false)
          toggleAgentStatusFilter(machine.id, filter)
        }}
      >
        {children}
        {count}
      </Button>
    </TitleTooltip>
  )
}

function MachineCounts({
  machine,
  collapsed,
}: {
  machine: MachineInfo
  collapsed: boolean
}) {
  const { working, pending, waiting, done, live } = agentCounts(machine)
  const online = machine.state === "online"
  // A machine that goes offline shows all its agents again.
  React.useEffect(() => {
    if (!online) setAgentStatusFilter(machine.id, null)
  }, [machine.id, online])
  if (!online) {
    return (
      <span className="truncate text-[11px] font-normal text-sidebar-foreground/50">
        {machineStateLabel(machine)}
      </span>
    )
  }
  // An open machine shows its agents by project, so only a collapsed
  // machine shows its counts. An open machine keeps the button of the
  // filter that is on, so you can remove it.
  const activeOnly = !collapsed
  return (
    <span className="flex items-center">
      <MachineCountButton
        machine={machine}
        activeOnly={activeOnly}
        filter="waiting"
        count={waiting}
        title="Waiting for you"
        className="text-amber-500 hover:text-amber-500"
      >
        <MessageCircleQuestionIcon className="size-3" />
      </MachineCountButton>
      <MachineCountButton
        machine={machine}
        activeOnly={activeOnly}
        filter="working"
        count={working}
        title="Working"
      >
        <Spinner size="xs" />
      </MachineCountButton>
      <MachineCountButton
        machine={machine}
        activeOnly={activeOnly}
        filter="pending"
        count={pending}
        title={PENDING_AGENTS_LABEL}
      >
        <ClockIcon className="size-3" />
      </MachineCountButton>
      <MachineCountButton
        machine={machine}
        activeOnly={activeOnly}
        filter="done"
        count={done}
        title="Done"
      >
        <span className="size-2 rounded-full bg-primary" />
      </MachineCountButton>
      <MachineCountButton
        machine={machine}
        activeOnly={activeOnly}
        filter="live"
        count={live}
        title="Agents with running jobs"
      >
        <span className="size-1.5 rounded-full bg-success" />
      </MachineCountButton>
    </span>
  )
}

const PROBLEM_BADGES: Record<string, string> = {
  auth: "! auth",
  update: "! update",
  stopped: "! stopped",
  setup: "! setup",
}

/**
 * A machine that needs an action shows a badge in its heading, like Herdr's
 * `! auth`. A click opens the machines settings with the error and the
 * command that fixes it. The rest of the heading still opens and closes the
 * group.
 */
function MachineProblemBadge({ machine }: { machine: MachineInfo }) {
  const { isMobile, setOpenMobile } = useSidebar()
  const approveUrl = machineNeedsApproval(machine)?.url
  if (approveUrl)
    return (
      <TitleTooltip
        title={`${problemText(machine.problem?.message ?? "")} Click to approve in Tailscale.`}
      >
        <Button
          variant="ghost"
          size="sm"
          className="h-6 shrink-0 px-1.5 font-mono text-[11px] font-normal text-destructive hover:bg-destructive/10 hover:text-destructive"
          onClick={() => window.open(approveUrl, "_blank", "noreferrer")}
          aria-label={`${machine.label}: Needs approval. Approve in Tailscale`}
        >
          ! approve
        </Button>
      </TitleTooltip>
    )
  const label = PROBLEM_BADGES[machine.problem?.kind ?? ""] ?? "! error"
  const repair = canRepairMachine(machine)
  return (
    <TitleTooltip
      title={
        machine.problem
          ? `${problemText(machine.problem.message)}${repair ? " Click to repair." : ""}`
          : machineStateLabel(machine)
      }
    >
      <Button
        variant="ghost"
        size="sm"
        className="h-6 shrink-0 px-1.5 font-mono text-[11px] font-normal text-destructive hover:bg-destructive/10 hover:text-destructive"
        onClick={() => {
          // The mobile sidebar sheet would cover the dialog.
          if (isMobile) setOpenMobile(false)
          if (repair) openRepairMachine(machine.id)
          else emitOpenMachines()
        }}
        aria-label={`${machine.label}: ${machineStateLabel(machine)}. ${repair ? "Repair the connection" : "Show details"}`}
      >
        {label}
      </Button>
    </TitleTooltip>
  )
}

/**
 * The heading of a machine group in the sidebar. All machines use it, so the
 * machine of this page looks the same as the others.
 */
function MachineGroupLabel({
  machine,
  collapsed,
  active = false,
  actions,
  renaming = false,
  onRenameDone,
}: {
  machine: MachineInfo
  collapsed: boolean
  active?: boolean
  /** Icon buttons of the group, after the counts. */
  actions?: React.ReactNode
  /** Show a text field for the label in place of the label. */
  renaming?: boolean
  onRenameDone?: () => void
}) {
  const attention = machine.state === "attention"
  if (renaming)
    return (
      <SidebarGroupLabel className="gap-2">
        <MachineStateDot state={machine.state} />
        <MachineLabelField machine={machine} onDone={() => onRenameDone?.()} />
      </SidebarGroupLabel>
    )
  return (
    // pr-0 when there is an icon button: it already holds the item-pad.
    <SidebarGroupLabel
      className={cn(
        "group/heading justify-between gap-1",
        (actions || attention) && "pr-0"
      )}
    >
      <CollapsibleTrigger
        type="button"
        className="group/machine-label flex min-w-0 flex-1 items-center justify-between gap-3 text-left outline-hidden"
      >
        <span className="flex min-w-0 flex-1 items-center gap-2">
          <MachineStateDot state={machine.state} />
          <span
            className={cn(
              "min-w-0 truncate",
              active && "text-sidebar-foreground"
            )}
          >
            {machine.label}
          </span>
          {collapsed ? (
            <ChevronRightIcon className="size-4 shrink-0 opacity-0 transition-opacity group-hover/machine-label:opacity-100" />
          ) : (
            <ChevronDownIcon className="size-4 shrink-0 opacity-0 transition-opacity group-hover/machine-label:opacity-100" />
          )}
        </span>
      </CollapsibleTrigger>
      {/* The counts are buttons, so they are not in the trigger. In a
          narrow sidebar, the machine of this page has no room for its
          counts next to its icon buttons. The agent rows still show
          their state. */}
      {attention ? null : (
        <span
          className={cn("contents", actions && "@max-[18rem]/sidebar:hidden")}
        >
          <MachineCounts machine={machine} collapsed={collapsed} />
        </span>
      )}
      {attention ? <MachineProblemBadge machine={machine} /> : null}
      {actions}
    </SidebarGroupLabel>
  )
}

const COLLAPSED_STORAGE_KEY = "smith-machine-groups-collapsed"

function readCollapsed(): Record<string, boolean> {
  try {
    const value = JSON.parse(
      window.localStorage.getItem(COLLAPSED_STORAGE_KEY) ?? "{}"
    ) as unknown
    return value && typeof value === "object"
      ? (value as Record<string, boolean>)
      : {}
  } catch {
    return {}
  }
}

// One store for all machine groups, so an Option-click can expand or
// collapse all of them.
let collapsedSnapshot: Record<string, boolean> | undefined
const collapsedListeners = new Set<() => void>()

function getCollapsedSnapshot() {
  collapsedSnapshot ??= readCollapsed()
  return collapsedSnapshot
}

function subscribeCollapsed(listener: () => void) {
  collapsedListeners.add(listener)
  return () => {
    collapsedListeners.delete(listener)
  }
}

function setMachinesCollapsed(ids: Array<string>, collapsed: boolean) {
  const next = { ...getCollapsedSnapshot() }
  for (const id of ids) {
    if (collapsed) next[id] = true
    else delete next[id]
  }
  collapsedSnapshot = next
  try {
    window.localStorage.setItem(COLLAPSED_STORAGE_KEY, JSON.stringify(next))
  } catch {
    // Ignore storage failures.
  }
  for (const listener of collapsedListeners) listener()
}

/** Open the group of a machine in the sidebar, for `ui_show`. */
export function expandMachineGroup(id: string) {
  if (getCollapsedSnapshot()[id]) setMachinesCollapsed([id], false)
}

function useMachineCollapsed(id: string) {
  return React.useSyncExternalStore(
    subscribeCollapsed,
    () => getCollapsedSnapshot()[id] === true,
    () => false
  )
}

/** True when the user held Option (Alt) for the click or key press. */
export function isAltChange(details: { event?: Event }) {
  const event = details.event
  return Boolean(event && "altKey" in event && event.altKey)
}

/**
 * Expands or collapses one machine group. An Option-click expands or
 * collapses all of them.
 */
function useMachineOpenChange(id: string) {
  const { machines } = useMachines()
  return (open: boolean, details: { event?: Event }) => {
    const ids = isAltChange(details)
      ? machines.map((machine) => machine.id)
      : [id]
    setMachinesCollapsed(ids, !open)
  }
}

type RenderMachine = (machine: MachineInfo) => React.ReactNode

/**
 * The group of one machine. All machines use it: the heading has the same
 * buttons for each machine. The shown machine's content is the live
 * sidebar of its app shell (`shownContent`, a slot that the shell fills);
 * another machine's content comes from its hub summary.
 */
function MachineGroup({
  machine,
  shown,
  shownMachineId,
  shownContent,
  renderContent,
  renderActions,
  reordering,
}: {
  machine: MachineInfo
  shown: boolean
  shownMachineId: string
  shownContent: React.ReactNode
  renderContent: RenderMachine
  renderActions?: (machine: MachineInfo, shown: boolean) => React.ReactNode
  /** A machine group is in a drag: all groups show only their heading. */
  reordering: boolean
}) {
  const collapsed = useMachineCollapsed(machine.id)
  const onOpenChange = useMachineOpenChange(machine.id)
  const [renaming, setRenaming] = React.useState(false)
  const dimmed = machine.state !== "online"
  // A drag on the heading moves the group.
  const { listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id: machine.id, disabled: renaming })
  const sortable = {
    ref: setNodeRef,
    style: { transform: CSS.Translate.toString(transform), transition },
    className: cn(isDragging && "opacity-0"),
  }
  // The content stays in the page (the shown machine's content is a slot
  // that its shell fills), but it does not show during a drag.
  const contentClass = cn(reordering && "hidden")
  const label = (
    <MachineContextMenu
      machine={machine}
      shown={shown}
      shownMachineId={shownMachineId}
      onRename={() => setRenaming(true)}
      // The window shows the dialog: the mobile sidebar sheet, which
      // holds this group, closes first.
      onRemove={() =>
        emitSmithEvent("smith:remove-machine", { machineId: machine.id })
      }
    >
      <div {...listeners}>
        <MachineGroupLabel
          machine={machine}
          collapsed={collapsed}
          active={shown}
          actions={renderActions?.(machine, shown)}
          renaming={renaming}
          onRenameDone={() => setRenaming(false)}
        />
      </div>
    </MachineContextMenu>
  )
  if (shown)
    return (
      <Collapsible open={!collapsed} onOpenChange={onOpenChange} {...sortable}>
        <SidebarGroup className="pt-1 pb-0">{label}</SidebarGroup>
        <CollapsibleContent className={contentClass}>
          {shownContent}
        </CollapsibleContent>
      </Collapsible>
    )
  return (
    <Collapsible open={!collapsed} onOpenChange={onOpenChange} {...sortable}>
      <SidebarGroup className="py-1">
        {label}
        <CollapsibleContent className={contentClass}>
          <SidebarGroupContent className={cn(dimmed && "opacity-60")}>
            {renderContent(machine)}
          </SidebarGroupContent>
        </CollapsibleContent>
      </SidebarGroup>
    </Collapsible>
  )
}

/**
 * Whether an empty label is a reset: the hub goes back to its default label
 * (the computer name). Another machine needs a label.
 */
function canResetLabel(machine: MachineInfo) {
  return machine.id === LOCAL_MACHINE_ID
}

/** A text field that renames a machine. Return saves; Escape cancels. */
export function MachineLabelField({
  machine,
  onDone,
  className,
}: {
  machine: MachineInfo
  onDone: () => void
  className?: string
}) {
  const ref = React.useRef<HTMLInputElement>(null)
  const doneRef = React.useRef(false)
  React.useEffect(() => {
    // The context menu gives the focus back to its trigger when it closes.
    // Take it after that.
    const frame = window.requestAnimationFrame(() => {
      ref.current?.focus()
      ref.current?.select()
    })
    return () => window.cancelAnimationFrame(frame)
  }, [])
  const finish = (save: boolean) => {
    if (doneRef.current) return
    doneRef.current = true
    const next = ref.current?.value.trim() ?? ""
    if (save && next !== machine.label && (next || canResetLabel(machine)))
      void machineAction(machine.id, "rename", { label: next })
    onDone()
  }
  return (
    <Input
      ref={ref}
      defaultValue={machine.label}
      placeholder={machine.defaultLabel}
      aria-label={`Name of ${machine.label}`}
      className={cn("h-6 min-w-0 flex-1 px-1.5 text-xs md:text-xs", className)}
      onBlur={() => finish(true)}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault()
          finish(true)
        } else if (event.key === "Escape") {
          event.preventDefault()
          event.stopPropagation()
          finish(false)
        }
      }}
    />
  )
}

function RemoveMachineDialog({
  machine,
  open,
  onOpenChange,
}: {
  machine: MachineInfo
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const [busy, setBusy] = React.useState(false)
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Remove {machine.label}?</AlertDialogTitle>
          <AlertDialogDescription>
            This hub stops showing {machine.label}. Smith and its agents keep
            running on {machine.label}. To add it again, use Add Machine with
            the SSH target <code>{machine.target}</code>.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={busy}
            onClick={() => {
              setBusy(true)
              void machineAction(machine.id, "remove").finally(() => {
                setBusy(false)
                onOpenChange(false)
              })
            }}
          >
            Remove
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

/** The state, version, and connection time of a machine, in one line. */
function machineStatusText(machine: MachineInfo) {
  const parts = [machineStateLabel(machine)]
  const version = machine.version ?? machine.summary?.version
  if (version) parts.push(`Smith ${version}`)
  if (machine.id === LOCAL_MACHINE_ID) parts.push("this hub")
  else if (machine.state === "online" && machine.since)
    parts.push(`connected ${relativeTime(machine.since)}`)
  return parts.join(" · ")
}

async function copyText(text: string, what: string) {
  try {
    await navigator.clipboard.writeText(text)
    toast.success(`Copied ${what}`)
  } catch {
    toast.error(`Could not copy ${what}`)
  }
}

export function copySshTarget(machine: MachineInfo) {
  void copyText(machine.target, "the SSH target")
}

export function copyMachineLink(machine: MachineInfo) {
  const url = new URL(machinePageUrl(machine.id), window.location.origin)
  void copyText(url.toString(), "the link")
}

/**
 * The context menu of a machine heading: new agents and projects, the
 * view of the group, the activity of the machine, its connection, and its
 * settings. Each action names its machine; it works for the shown machine
 * and for the others.
 */
function MachineContextMenu({
  machine,
  shown,
  shownMachineId,
  onRename,
  onRemove,
  children,
}: {
  machine: MachineInfo
  shown: boolean
  shownMachineId: string
  onRename: () => void
  onRemove: () => void
  children: React.ReactNode
}) {
  const { machines } = useMachines()
  const prefs = useMachineSidebarPrefs()
  const { isMobile, setOpenMobile } = useSidebar()
  const local = machine.id === LOCAL_MACHINE_ID
  const online = machine.state === "online"
  const approveUrl = machineNeedsApproval(machine)?.url
  const hidden = orderMachines(machines, prefs.order).filter(
    (entry) => entry.id !== shownMachineId && prefs.hidden.includes(entry.id)
  )
  const run = (action: MachineAction) => {
    if (isMobile) setOpenMobile(false)
    if (shown) queueMachineAction(machine.id, action)
    else openMachine(machine.id, { action })
  }

  return (
    <ContextMenu>
      <ContextMenuTrigger render={<div />}>{children}</ContextMenuTrigger>
      <ContextMenuContent className="w-72">
        <ContextMenuGroup>
          <ContextMenuLabel className="flex items-center gap-2 text-foreground">
            <MachineStateDot state={machine.state} />
            <span className="truncate">{machine.label}</span>
          </ContextMenuLabel>
          <div className="truncate px-1.5 pb-1 text-xs text-muted-foreground">
            {machineStatusText(machine)}
          </div>
        </ContextMenuGroup>
        {canRepairMachine(machine) ? (
          <>
            <ContextMenuSeparator />
            <ContextMenuGroup>
              <ContextMenuItem
                onClick={() => {
                  if (isMobile) setOpenMobile(false)
                  openRepairMachine(machine.id)
                }}
              >
                Repair Connection…
              </ContextMenuItem>
            </ContextMenuGroup>
          </>
        ) : null}
        <ContextMenuSeparator />
        <ContextMenuGroup>
          <ContextMenuItem
            disabled={!online}
            onClick={() => run({ type: "new-agent" })}
          >
            New agent on {machine.label}
            {shown ? (
              <ContextMenuShortcut>
                {formatShortcutLabel(appShortcut("N"))}
              </ContextMenuShortcut>
            ) : null}
          </ContextMenuItem>
          <ContextMenuItem
            disabled={!online}
            onClick={() => run({ type: "add-project" })}
          >
            Add project…
            {shown ? (
              <ContextMenuShortcut>
                {formatShortcutLabel(appShortcut("D"))}
              </ContextMenuShortcut>
            ) : null}
          </ContextMenuItem>
          {shown ? null : (
            <ContextMenuItem
              onClick={() => {
                if (isMobile) setOpenMobile(false)
                openMachine(machine.id)
              }}
            >
              Switch to {machine.label}
            </ContextMenuItem>
          )}
        </ContextMenuGroup>
        {/* The shown machine cannot hide; with no hidden machines this
            group would be empty, and its separator would double. */}
        {shown && hidden.length === 0 ? null : (
          <>
            <ContextMenuSeparator />
            <ContextMenuGroup>
              {shown ? null : (
                <ContextMenuItem
                  onClick={() => setMachineHidden(machine.id, true)}
                >
                  Hide in sidebar
                </ContextMenuItem>
              )}
              {hidden.length > 0 ? (
                <ContextMenuSub>
                  <ContextMenuSubTrigger>
                    Show hidden machine
                  </ContextMenuSubTrigger>
                  <ContextMenuSubContent className="w-48">
                    {hidden.map((entry) => (
                      <ContextMenuItem
                        key={entry.id}
                        onClick={() => setMachineHidden(entry.id, false)}
                      >
                        <MachineStateDot state={entry.state} />
                        <span className="truncate">{entry.label}</span>
                      </ContextMenuItem>
                    ))}
                    {hidden.length > 1 ? (
                      <>
                        <ContextMenuSeparator />
                        <ContextMenuItem
                          onClick={() =>
                            setMachineSidebarPrefs({ ...prefs, hidden: [] })
                          }
                        >
                          Show all
                        </ContextMenuItem>
                      </>
                    ) : null}
                  </ContextMenuSubContent>
                </ContextMenuSub>
              ) : null}
            </ContextMenuGroup>
          </>
        )}
        {local ? null : (
          <>
            <ContextMenuSeparator />
            <ContextMenuSub>
              <ContextMenuSubTrigger>Connection</ContextMenuSubTrigger>
              <ContextMenuSubContent className="w-64">
                <div className="px-1.5 py-1 text-xs text-muted-foreground">
                  <div className="truncate">{machineStatusText(machine)}</div>
                  {machine.problem ? (
                    <div className="line-clamp-3 text-destructive">
                      {problemText(machine.problem.message)}
                    </div>
                  ) : null}
                </div>
                <ContextMenuSeparator />
                {approveUrl ? (
                  <ContextMenuItem
                    onClick={() =>
                      window.open(approveUrl, "_blank", "noreferrer")
                    }
                  >
                    Approve in Tailscale
                  </ContextMenuItem>
                ) : null}
                <ContextMenuItem
                  disabled={!machine.enabled || machine.state === "connecting"}
                  onClick={() => void machineAction(machine.id, "retry")}
                >
                  {approveUrl ? "Try Again" : "Reconnect"}
                </ContextMenuItem>
                <ContextMenuItem
                  disabled={!machine.enabled}
                  onClick={() => {
                    if (isMobile) setOpenMobile(false)
                    openRepairMachine(machine.id)
                  }}
                >
                  Repair Connection…
                </ContextMenuItem>
                <ContextMenuItem onClick={() => copySshTarget(machine)}>
                  Copy SSH target
                  <ContextMenuShortcut className="max-w-28 truncate">
                    {machine.target}
                  </ContextMenuShortcut>
                </ContextMenuItem>
                <ContextMenuItem onClick={() => copyMachineLink(machine)}>
                  Copy link to {machine.label}
                </ContextMenuItem>
              </ContextMenuSubContent>
            </ContextMenuSub>
          </>
        )}
        <ContextMenuSeparator />
        <ContextMenuGroup>
          <ContextMenuItem
            disabled={!online}
            onClick={() => run({ type: "open-settings" })}
          >
            Settings for {machine.label}…
          </ContextMenuItem>
          <ContextMenuItem
            onClick={() => {
              if (isMobile) setOpenMobile(false)
              emitOpenMachines()
            }}
          >
            Manage machines…
          </ContextMenuItem>
          <ContextMenuItem onClick={onRename}>Rename…</ContextMenuItem>
          {local ? null : (
            <>
              <ContextMenuItem
                onClick={() =>
                  void machineAction(
                    machine.id,
                    machine.enabled ? "disable" : "enable"
                  )
                }
              >
                {machine.enabled ? "Disable" : "Enable"}
              </ContextMenuItem>
              <ContextMenuSeparator />
              <ContextMenuItem
                variant="destructive"
                onClick={() => {
                  if (isMobile) setOpenMobile(false)
                  onRemove()
                }}
              >
                Remove {machine.label}…
              </ContextMenuItem>
            </>
          )}
        </ContextMenuGroup>
      </ContextMenuContent>
    </ContextMenu>
  )
}

/**
 * The order of the machine groups and the hidden machines. It is window
 * state: one copy for the browser, in local storage.
 */
type MachineSidebarPrefs = { order: Array<string>; hidden: Array<string> }

// Stored name: do not change.
const MACHINE_SIDEBAR_STORAGE_KEY = "smith-sidebar-machines"

let prefsSnapshot: MachineSidebarPrefs | undefined
const prefsListeners = new Set<() => void>()

function stringList(value: unknown) {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : []
}

function getMachineSidebarPrefs(): MachineSidebarPrefs {
  if (prefsSnapshot) return prefsSnapshot
  try {
    const value = JSON.parse(
      window.localStorage.getItem(MACHINE_SIDEBAR_STORAGE_KEY) ?? "{}"
    ) as Partial<Record<keyof MachineSidebarPrefs, unknown>> | null
    prefsSnapshot = {
      order: stringList(value?.order),
      hidden: stringList(value?.hidden),
    }
  } catch {
    prefsSnapshot = { order: [], hidden: [] }
  }
  return prefsSnapshot
}

function setMachineSidebarPrefs(next: MachineSidebarPrefs) {
  prefsSnapshot = next
  try {
    window.localStorage.setItem(
      MACHINE_SIDEBAR_STORAGE_KEY,
      JSON.stringify(next)
    )
  } catch {
    // Ignore storage failures.
  }
  for (const listener of prefsListeners) listener()
}

export function useMachineSidebarPrefs() {
  return React.useSyncExternalStore(
    (listener) => {
      prefsListeners.add(listener)
      return () => {
        prefsListeners.delete(listener)
      }
    },
    getMachineSidebarPrefs,
    getMachineSidebarPrefs
  )
}

/** The machines in the order of the user; new machines in hub order last. */
function orderMachines(machines: Array<MachineInfo>, order: Array<string>) {
  const rank = (machine: MachineInfo, index: number) => {
    const position = order.indexOf(machine.id)
    return position < 0 ? order.length + index : position
  }
  return machines
    .map((machine, index) => ({ machine, rank: rank(machine, index) }))
    .sort((left, right) => left.rank - right.rank)
    .map((entry) => entry.machine)
}

/** The machines that the sidebar shows. The shown machine never hides. */
function visibleMachines(
  machines: Array<MachineInfo>,
  prefs: MachineSidebarPrefs,
  shownMachineId: string
) {
  return orderMachines(machines, prefs.order).filter(
    (machine) =>
      machine.id === shownMachineId || !prefs.hidden.includes(machine.id)
  )
}

export function setMachineHidden(id: string, hidden: boolean) {
  const prefs = getMachineSidebarPrefs()
  const rest = prefs.hidden.filter((entry) => entry !== id)
  setMachineSidebarPrefs({ ...prefs, hidden: hidden ? [...rest, id] : rest })
}

/** Two machines change places in the order of the user. */
export function swapMachines(left: string, right: string) {
  const prefs = getMachineSidebarPrefs()
  const order = orderMachines(currentMachines(), prefs.order).map(
    (machine) => machine.id
  )
  setMachineSidebarPrefs({ ...prefs, order: swapInOrder(order, left, right) })
}

/** All machines, also the hidden ones, in the order of the user. */
export function useOrderedMachines() {
  const { machines } = useMachines()
  return orderMachines(machines, useMachineSidebarPrefs().order)
}

/** The machines that the sidebar shows, in the order of the user. */
export function useSidebarMachines(shownMachineId: string) {
  const { machines } = useMachines()
  const prefs = useMachineSidebarPrefs()
  return visibleMachines(machines, prefs, shownMachineId)
}

/** Whether the hub has more than one machine, so the sidebar has groups. */
export function useHasMachineGroups() {
  const machineId = useMachineId()
  return useHasMachineGroupsFor(machineId)
}

export function useHasMachineGroupsFor(machineId: string) {
  const { machines } = useMachines()
  return (
    machines.length > 1 && machines.some((machine) => machine.id === machineId)
  )
}

/**
 * One group for each machine of the hub, in the order that the user chose
 * (the hub's order by default), without the machines that the user hid.
 * The order does not change when the page shows another machine: only the
 * content of the groups changes. With one machine, `shownContent` shows
 * without a heading.
 */
export function SidebarMachineGroups({
  shownMachineId,
  shownContent,
  renderContent,
  renderActions,
}: {
  shownMachineId: string
  /** The live sidebar of the machine that shows. */
  shownContent: React.ReactNode
  /** The projects of another machine, from its summary. */
  renderContent: RenderMachine
  /** Icon buttons for the heading of a machine. */
  renderActions?: (machine: MachineInfo, shown: boolean) => React.ReactNode
}) {
  const { machines } = useMachines()
  const prefs = useMachineSidebarPrefs()
  const [dragged, setDragged] = React.useState<string | null>(null)
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } })
  )
  const hasGroups = useHasMachineGroupsFor(shownMachineId)
  if (!hasGroups) return <>{shownContent}</>
  const visible = visibleMachines(machines, prefs, shownMachineId)
  const ids = visible.map((machine) => machine.id)
  const draggedMachine = visible.find((machine) => machine.id === dragged)
  const onDragStart = ({ active }: DragStartEvent) => {
    setDragged(String(active.id))
  }
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    setDragged(null)
    if (!over || active.id === over.id) return
    moveMachine(
      machines,
      shownMachineId,
      String(active.id),
      ids.indexOf(String(over.id))
    )
  }
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      // The groups lose their content when the drag starts, so measure
      // them again.
      measuring={{ droppable: { strategy: MeasuringStrategy.Always } }}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onDragCancel={() => setDragged(null)}
    >
      <SortableContext items={ids} strategy={verticalListSortingStrategy}>
        {visible.map((machine) => (
          <MachineGroup
            key={machine.id}
            machine={machine}
            shown={machine.id === shownMachineId}
            shownMachineId={shownMachineId}
            shownContent={shownContent}
            renderContent={renderContent}
            renderActions={renderActions}
            reordering={dragged !== null}
          />
        ))}
      </SortableContext>
      <DragOverlay dropAnimation={null}>
        {draggedMachine ? (
          <div className="flex h-(--sidebar-item-size) items-center gap-2 rounded-md bg-sidebar px-(--sidebar-item-pad) text-xs font-medium text-sidebar-foreground shadow-lg ring-1 ring-sidebar-border/70">
            <MachineStateDot state={draggedMachine.state} />
            <span className="min-w-0 truncate">{draggedMachine.label}</span>
          </div>
        ) : null}
      </DragOverlay>
    </DndContext>
  )
}

/**
 * Move a machine group to `index` in the shown groups. The hidden machines
 * keep their places in the order.
 */
function moveMachine(
  machines: Array<MachineInfo>,
  shownMachineId: string,
  id: string,
  index: number
) {
  const prefs = getMachineSidebarPrefs()
  const all = orderMachines(machines, prefs.order).map((machine) => machine.id)
  const visible = visibleMachines(machines, prefs, shownMachineId).map(
    (machine) => machine.id
  )
  const from = visible.indexOf(id)
  if (from < 0 || index < 0) return
  const moved = arrayMove(visible, from, index)
  const slots = new Set(visible)
  let next = 0
  const order = all.map((entry) => (slots.has(entry) ? moved[next++] : entry))
  setMachineSidebarPrefs({ ...prefs, order })
}

function useNow(active: boolean) {
  const [now, setNow] = React.useState(() => Date.now())
  React.useEffect(() => {
    if (!active) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [active])
  return now
}

/**
 * A notice above the agent when the machine of this page is not online.
 * The page keeps the last state that it has; requests fail at once.
 */
export function MachineConnectionBanner() {
  const { loaded, machines } = useMachines()
  const activeId = useMachineId()
  const machine = machines.find((entry) => entry.id === activeId)
  const now = useNow(Boolean(machine?.retryAt))
  if (activeId === LOCAL_MACHINE_ID || !loaded) return null
  if (!machine)
    return (
      <div className="flex items-center gap-3 border-b bg-muted/60 px-4 py-2 text-sm">
        <span className="min-w-0 flex-1">
          This machine is not on this hub any more.
        </span>
        <Button
          size="sm"
          variant="outline"
          onClick={() => openMachine(LOCAL_MACHINE_ID)}
        >
          Open this computer
        </Button>
      </div>
    )
  if (machine.state === "online") return null
  const seconds = machine.retryAt
    ? Math.max(0, Math.ceil((machine.retryAt - now) / 1000))
    : undefined
  const approval = machineNeedsApproval(machine)
  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b bg-muted/60 px-4 py-2 text-sm"
    >
      <MachineStateDot state={machine.state} />
      <span className="min-w-0 flex-1">
        <span className="font-medium">
          {machine.label}: {machineStateLabel(machine)}.
        </span>{" "}
        <span className="text-muted-foreground">
          {approval
            ? `You see the last state. ${problemText(machine.problem?.message ?? "")} Smith connects after you approve.`
            : machine.state === "connecting"
              ? "Smith connects to it now."
              : `You see the last state. ${problemText(machine.problem?.message ?? "")}${seconds !== undefined ? ` Next try in ${seconds} s.` : ""}`}
        </span>
        {!approval && machine.problem?.url ? (
          <>
            {" "}
            <a
              className="underline"
              href={machine.problem.url}
              target="_blank"
              rel="noreferrer"
            >
              Open the link
            </a>
          </>
        ) : null}
      </span>
      {approval?.url ? <ApproveInTailscaleButton url={approval.url} /> : null}
      {canRepairMachine(machine) ? (
        <Button
          size="sm"
          variant="outline"
          onClick={() => openRepairMachine(machine.id)}
        >
          Repair Connection…
        </Button>
      ) : null}
      {(machine.state !== "connecting" || approval) &&
      machine.state !== "disabled" ? (
        <Button
          size="sm"
          variant="outline"
          onClick={() => void machineAction(machine.id, "retry")}
        >
          <RefreshCwIcon /> {approval ? "Try Again" : "Try now"}
        </Button>
      ) : null}
    </div>
  )
}

/**
 * "Open dev servers at localhost on this computer": when the browser runs
 * on this machine, the hub forwards dev servers of other machines to
 * `http://localhost:<port>` here (server/src/services/preview-reverse.ts).
 */
function LocalhostForwardSwitch({ machine }: { machine: MachineInfo }) {
  const [saving, setSaving] = React.useState(false)
  const old =
    machine.id !== LOCAL_MACHINE_ID &&
    machine.state === "online" &&
    !machine.features?.includes("preview-reverse")
  const id = `localhost-forward-${machine.id}`
  return (
    <div className="flex items-center gap-2 text-xs">
      <Switch
        id={id}
        size="sm"
        checked={machine.localhostForward !== false}
        disabled={saving}
        onCheckedChange={(checked) => {
          setSaving(true)
          void fetchJson(
            hubUrl(
              `/api/machines/${encodeURIComponent(machine.id)}/localhost-forward`
            ),
            {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ enabled: checked }),
            }
          )
            .then(() => resetPreviewClient())
            .catch((error: unknown) => toast.error(errorText(error)))
            .finally(() => setSaving(false))
        }}
      />
      <label htmlFor={id} className="min-w-0 flex-1">
        Open dev servers at localhost on this computer
        {old ? (
          <span className="text-muted-foreground">
            {" "}
            (update Smith on {machine.label} first)
          </span>
        ) : null}
      </label>
    </div>
  )
}

export function emitOpenMachines() {
  emitSmithEvent("smith:open-machines", {})
}

function MachineRow({
  machine,
  hub,
}: {
  machine: MachineInfo
  /** The version of the hub. */
  hub: string | undefined
}) {
  const [label, setLabel] = React.useState(machine.label)
  React.useEffect(() => setLabel(machine.label), [machine.label])
  const local = machine.id === LOCAL_MACHINE_ID
  const version = machineVersion(machine)
  const approval = machineNeedsApproval(machine)
  const saveLabel = () => {
    const next = label.trim()
    if (next === machine.label || (!next && !canResetLabel(machine))) {
      setLabel(machine.label)
      return
    }
    void machineAction(machine.id, "rename", { label: next })
  }
  return (
    <div className="space-y-2 py-3">
      <div className="flex items-center gap-2">
        <MachineStateDot state={machine.state} />
        <Input
          value={label}
          placeholder={machine.defaultLabel}
          aria-label={`Label of ${machine.label}`}
          className="h-7 min-w-0 flex-1"
          onChange={(event) => setLabel(event.target.value)}
          onBlur={saveLabel}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.currentTarget.blur()
          }}
        />
        {local ? (
          <span className="shrink-0 text-xs text-muted-foreground">
            this hub
          </span>
        ) : null}
        <span className="shrink-0 text-xs text-muted-foreground">
          {machineStateLabel(machine)}
          {version ? ` · ${version}` : ""}
        </span>
      </div>
      {machine.localhostForward !== undefined ? (
        <div className="pl-4">
          <LocalhostForwardSwitch machine={machine} />
        </div>
      ) : null}
      {!local ? (
        <div className="space-y-2 pl-4">
          <div className="truncate font-mono text-xs text-muted-foreground">
            ssh {machine.target}
            {machine.dataDir ? ` · ${machine.dataDir}` : ""}
          </div>
          {machine.update?.state === "failed" ? (
            <p className="text-xs text-destructive">
              The update failed: {machine.update.message}
            </p>
          ) : null}
          {machine.problem ? (
            <div className="space-y-1 text-xs">
              <p>{problemText(machine.problem.message)}</p>
              {approval ? (
                <p className="text-muted-foreground">
                  Tailscale SSH on {machine.label} asks for a check. Approve it
                  in Tailscale; Smith connects after that.
                </p>
              ) : null}
              {machine.problem.detail && approval ? (
                <details>
                  <summary className="cursor-default text-muted-foreground">
                    Details
                  </summary>
                  <pre className="mt-1 max-h-32 overflow-auto rounded bg-muted p-2 whitespace-pre-wrap">
                    {machine.problem.detail}
                  </pre>
                </details>
              ) : machine.problem.detail ? (
                <pre className="max-h-32 overflow-auto rounded bg-muted p-2 whitespace-pre-wrap">
                  {machine.problem.detail}
                </pre>
              ) : null}
              {machine.problem.kind === "update" ? (
                <p className="text-muted-foreground">
                  Click Update, or run in a terminal on the hub:{" "}
                  <code className="rounded bg-muted px-1">
                    smith machine update {machine.label}
                  </code>
                </p>
              ) : null}
            </div>
          ) : null}
          <div className="flex flex-wrap gap-2">
            {approval?.url ? (
              <ApproveInTailscaleButton url={approval.url} />
            ) : null}
            {canRepairMachine(machine) ? (
              <Button size="sm" onClick={() => openRepairMachine(machine.id)}>
                Repair Connection…
              </Button>
            ) : null}
            <MachineUpdateButton machine={machine} hub={hub} />
            {machine.state !== "online" && machine.enabled ? (
              <Button
                size="sm"
                variant="outline"
                onClick={() => void machineAction(machine.id, "retry")}
              >
                {approval ? "Try Again" : "Try now"}
              </Button>
            ) : null}
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                void machineAction(
                  machine.id,
                  machine.enabled ? "disable" : "enable"
                )
              }
            >
              {machine.enabled ? "Disable" : "Enable"}
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="text-destructive"
              onClick={() => {
                if (
                  window.confirm(
                    `Remove ${machine.label} from this hub? Smith and its agents keep running on ${machine.label}.`
                  )
                )
                  void machineAction(machine.id, "remove")
              }}
            >
              Remove
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  )
}

function MachinesDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { loaded, machines, fileError } = useMachines()
  const hub = hubVersion(machines)
  const behind = machinesToUpdate(machines)
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Machines</DialogTitle>
          <DialogDescription>
            Agents of other computers, over SSH. Each machine runs its own
            Smith; its agents continue when this hub is offline.
          </DialogDescription>
        </DialogHeader>
        {!loaded ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Spinner size="xs" /> Loading…
          </div>
        ) : (
          <div className="space-y-3">
            {fileError ? (
              <p className="rounded-md bg-destructive/10 p-2 text-sm text-destructive">
                {fileError}
              </p>
            ) : null}
            <SettingsSection
              title="Machines"
              action={
                behind.length > 0 ? (
                  <Button
                    size="xs"
                    variant="ghost"
                    className="text-muted-foreground"
                    onClick={() =>
                      void updateMachines(behind.map((machine) => machine.id))
                    }
                  >
                    Update all ({behind.length})
                  </Button>
                ) : null
              }
            >
              {machines.map((machine) => (
                <MachineRow key={machine.id} machine={machine} hub={hub} />
              ))}
            </SettingsSection>
            <ForwardedPortsSection />
            <SettingsSection title="Add a machine">
              <div className="flex items-center gap-3 py-3 text-sm">
                <p className="min-w-0 flex-1 text-muted-foreground">
                  Connect another computer over SSH. A Tailscale MagicDNS name
                  works as the host. Anyone who can open this hub can run
                  commands on all its machines.
                </p>
                <Button
                  size="sm"
                  className="shrink-0"
                  onClick={() => openAddMachine()}
                >
                  Add Machine…
                </Button>
              </div>
            </SettingsSection>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

/**
 * "Forwarded ports": the dev servers that the hub forwards to localhost on
 * client machines, and the open tunnels of `smith forward`. It loads the
 * list again after each `preview_forwards` event of the hub.
 */
function ForwardedPortsSection() {
  const { loaded, list, error, reload } = useForwards(true)
  // The idle times change: draw again each 30 s.
  const [now, setNow] = React.useState(() => Date.now())
  React.useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000)
    return () => window.clearInterval(timer)
  }, [])
  const [stopping, setStopping] = React.useState("")
  const empty = list.reverse.length === 0 && list.helper.length === 0
  return (
    <SettingsSection title="Forwarded ports">
      {!loaded ? (
        <div className="flex items-center gap-2 py-3 text-sm text-muted-foreground">
          <Spinner size="xs" /> Loading…
        </div>
      ) : error && empty ? (
        <p className="py-3 text-sm text-destructive">{error}</p>
      ) : empty ? (
        <div className="space-y-1 py-3 text-sm">
          <p>No ports are forwarded.</p>
          <p className="text-xs text-muted-foreground">
            Open the Preview or a new tab of a dev server from another computer,
            and the hub forwards its port to localhost there.
          </p>
        </div>
      ) : (
        <>
          {list.reverse.map((row) => {
            const key = `${row.clientId}:${row.port}`
            return (
              <div key={key} className="flex items-center gap-2 py-2 text-sm">
                <span className="min-w-0 flex-1 break-words tabular-nums">
                  {reverseRowText(row, now)}
                </span>
                <Button
                  size="xs"
                  variant="outline"
                  className="shrink-0"
                  disabled={stopping === key}
                  onClick={() => {
                    setStopping(key)
                    void stopForward(row.clientId, row.port)
                      .catch((caught: unknown) =>
                        toast.error(errorText(caught))
                      )
                      .finally(() => {
                        setStopping("")
                        reload()
                      })
                  }}
                >
                  Stop
                </Button>
              </div>
            )
          })}
          {list.helper.map((row) => (
            <div
              key={`helper:${row.machineId}:${row.port}`}
              className="space-y-0.5 py-2 text-sm"
            >
              <div className="break-words tabular-nums">
                {helperRowText(row)}
              </div>
              <div className="text-xs text-muted-foreground">
                Stop smith forward on its computer to close it.
              </div>
            </div>
          ))}
        </>
      )}
    </SettingsSection>
  )
}

/**
 * Mounted once in the app shell, outside the sidebar: the machines dialog
 * (`smith:open-machines`) and the dialog that removes a machine
 * (`smith:remove-machine`).
 */
export function MachinesDialogController() {
  const [open, setOpen] = React.useState(false)
  const [removingId, setRemovingId] = React.useState<string>()
  const { machines } = useMachines()
  useSmithEvent("smith:open-machines", () => setOpen(true))
  useSmithEvent("smith:remove-machine", ({ machineId }) =>
    setRemovingId(machineId)
  )
  useUpdateToasts(machines)
  const removing = machines.find((machine) => machine.id === removingId)
  return (
    <>
      {open ? <MachinesDialog open={open} onOpenChange={setOpen} /> : null}
      <MachineSetupController />
      <MoveProjectController />
      {removing ? (
        <RemoveMachineDialog
          machine={removing}
          open
          onOpenChange={(next) => {
            if (!next) setRemovingId(undefined)
          }}
        />
      ) : null}
    </>
  )
}

/** A toast when an update that this window started ends. */
function useUpdateToasts(machines: ReadonlyArray<MachineInfo>) {
  React.useEffect(() => reportEndedUpdates(machines), [machines])
}

function SettingsSection({
  children,
  title,
  action,
}: {
  children: React.ReactNode
  title: string
  /** A small button at the end of the title. */
  action?: React.ReactNode
}) {
  return (
    <section className="space-y-1">
      <div className="flex items-end justify-between gap-2 pt-3">
        <h3 className="text-sm font-semibold">{title}</h3>
        {action}
      </div>
      <div className="divide-y rounded-lg border px-3">{children}</div>
    </section>
  )
}
