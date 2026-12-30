import * as React from "react"
import { RefreshCwIcon } from "lucide-react"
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
import { Input } from "@/components/ui/input"
import { emitSmithEvent, useSmithEvent } from "@/features/smith/agent/events"
import { errorText } from "@/features/smith/agent/shared"
import { fetchJson } from "@/features/smith/app-shell-utils"
import { useMachineId } from "@/lib/smith/machine-context"
import {
  hubUrl,
  LOCAL_MACHINE_ID,
  machinePageUrl,
  openMachine,
} from "@/lib/smith/machine"
import { preloadableLazy } from "@/lib/preloadable-lazy"
import { cn } from "@/lib/utils"
import { whenIdle } from "@/lib/when-idle"
import { hasLiveJob } from "@/features/smith/agent-status"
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
  openRepairMachine,
} from "@/features/smith/machine-setup-dialog"
import {
  canRepairMachine,
  machineNeedsApproval,
  problemText,
} from "@/features/smith/machine-setup"
import { ApproveInTailscaleButton } from "@/features/smith/tailscale-approve-button"
import { machineNeedsAttention } from "@/features/smith/machines-palette-model"
import { MoveProjectController } from "@/features/smith/move-project-dialog"
import {
  endedUpdates,
  hubVersion,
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
 * the machine list shows the progress, and `MachineDialogs`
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
            running on {machine.label}. To add it again, use Add machine with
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

/** The machines that need the user, in words, for the button of the palette. */
export function useMachinesAttention() {
  const { machines } = useMachines()
  const hub = hubVersion(machines)
  const names = machines
    .filter((machine) => machineNeedsAttention(machine, hub))
    .map((machine) => machine.label)
  if (names.length === 0) return undefined
  return `${names.join(", ")} ${names.length === 1 ? "needs" : "need"} attention`
}

const machinesPalette = preloadableLazy(async () => {
  const module = await import("@/features/smith/machines-palette")
  return module.MachinesPalette
})

/** Loads the code of the palette before the user opens it. */
export function preloadMachinesPalette() {
  void machinesPalette.preload().catch(() => undefined)
}

export function openMachinesPalette() {
  emitSmithEvent("smith:open-machines", {})
}

/**
 * Mounted once in the route: the dialogs about machines, which show above
 * each page and shell, and the machines palette (`smith:open-machines`).
 */
export function MachineDialogs({ shownMachineId }: { shownMachineId: string }) {
  const [palette, setPalette] = React.useState<{
    key: number
    open: boolean
  }>()
  const [removingId, setRemovingId] = React.useState<string>()
  const { machines } = useMachines()
  useSmithEvent("smith:open-machines", () =>
    setPalette({ key: Date.now(), open: true })
  )
  React.useEffect(() => whenIdle(preloadMachinesPalette), [])
  useSmithEvent("smith:remove-machine", ({ machineId }) =>
    setRemovingId(machineId)
  )
  // A toast when an update that this window started ends.
  React.useEffect(() => reportEndedUpdates(machines), [machines])
  const removing = machines.find((machine) => machine.id === removingId)
  return (
    <>
      {palette ? (
        <React.Suspense>
          <machinesPalette.Component
            key={palette.key}
            open={palette.open}
            onOpenChange={(open) => setPalette({ ...palette, open })}
            shownMachineId={shownMachineId}
          />
        </React.Suspense>
      ) : null}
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
