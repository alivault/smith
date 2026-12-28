/**
 * The Machines page: the machines of the hub, how they do, and everything
 * that you can do with one. One row for each machine, the hub first.
 *
 * States, agents and updates come from `machine-store.ts`. The numbers of a
 * machine (CPU, memory, disk) come from its own server, asked by its own row
 * while the page shows: a slow machine does not hold the others, and new
 * numbers draw only their row.
 */
import * as React from "react"
import {
  QueryClientProvider,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query"
import {
  ClockIcon,
  EllipsisIcon,
  MessageCircleQuestionIcon,
  PlusIcon,
} from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Progress } from "@/components/ui/progress"
import { useSidebar } from "@/components/ui/sidebar"
import { Spinner } from "@/components/ui/spinner"
import { TitleTooltip } from "@/components/ui/tooltip"
import { emitSmithEvent } from "@/features/smith/agent/events"
import { resetPreviewClient } from "@/features/smith/agent/preview-client"
import { errorText, useNow } from "@/features/smith/agent/shared"
import {
  toggleAgentStatusFilter,
  useAgentStatusFilter,
  type AgentStatusFilter,
} from "@/features/smith/agent-status-filter"
import { PENDING_AGENTS_LABEL } from "@/features/smith/agent-waiting"
import { fetchJson } from "@/features/smith/app-shell-utils"
import {
  helperRowText,
  reverseRowText,
  stopForward,
  useForwards,
  type ForwardsList,
} from "@/features/smith/forwarded-ports"
import {
  canRepairMachine,
  machineNeedsApproval,
} from "@/features/smith/machine-setup"
import {
  openAddMachine,
  openRepairMachine,
} from "@/features/smith/machine-setup-dialog"
import { useMachines, type MachineInfo } from "@/features/smith/machine-store"
import {
  canUpdateMachine,
  hubVersion,
  machinesToUpdate,
  machineVersion,
} from "@/features/smith/machine-update"
import {
  agentCounts,
  copyMachineLink,
  copySshTarget,
  machineAction,
  MachineLabelField,
  machineStateLabel,
  revealMachineGroup,
  MachineStateDot,
  setMachineHidden,
  swapMachines,
  updateMachines,
  useMachineSidebarPrefs,
  useOrderedMachines,
} from "@/features/smith/machines"
import {
  durationText,
  forwardsOfMachine,
  machineReason,
  pageMachines,
  resourceValues,
  SYSTEM_RESOURCES_FEATURE,
  updateFailed,
  type ResourceValue,
  type SystemResources,
} from "@/features/smith/machines-page-model"
import {
  takePageMachine,
  usePageMachineRequest,
} from "@/features/smith/machines-page-state"
import {
  restartServer,
  SERVER_RESTART_FEATURE,
  updateServer,
  useServerHealth,
} from "@/features/smith/server-restart"
import { ApproveInTailscaleButton } from "@/features/smith/tailscale-approve-button"
import { WindowPageFrame } from "@/features/smith/window-page-frame"
import {
  useWindowPages,
  type WindowPageProps,
} from "@/features/smith/window-pages"
import {
  hubUrl,
  LOCAL_MACHINE_ID,
  machineApiUrl,
  openMachine,
  queueMachineAction,
  type MachineAction,
} from "@/lib/smith/machine"
import { MachineProvider } from "@/lib/smith/machine-context"
import { queryClientForMachine } from "@/lib/smith/query-client"
import { toast } from "@/lib/smith/toast"
import { cn } from "@/lib/utils"

/** How often the page asks each machine for its numbers. */
const RESOURCES_MS = 7000
const RESOURCES_TIMEOUT_MS = 5000
/** How long the machine that opened the page stays marked. */
const HIGHLIGHT_MS = 1600

export function MachinesPage({ shownMachineId }: WindowPageProps) {
  return (
    <WindowPageFrame
      shownMachineId={shownMachineId}
      actions={<HeaderActions />}
      width="72rem"
      className="pt-0"
    >
      <MachineList shownMachineId={shownMachineId} />
    </WindowPageFrame>
  )
}

function MachineList({ shownMachineId }: WindowPageProps) {
  const { loaded, fileError } = useMachines()
  const ordered = useOrderedMachines()
  const machines = pageMachines(ordered)
  const forwards = useForwards(true)
  // The idle times of the ports, and how long a machine is down.
  const now = useNow(30_000)
  const ids = machines.map((machine) => machine.id)
  const hub = hubVersion(machines)
  if (!loaded)
    return (
      <div className="flex items-center gap-2 py-4 text-sm text-muted-foreground">
        <Spinner size="xs" /> Loading…
      </div>
    )
  return (
    <div className="@container/machines">
      {fileError ? (
        <p className="mt-3 rounded-md bg-destructive/10 p-2 text-sm text-destructive">
          {fileError}
        </p>
      ) : null}
      <ul className="divide-y">
        {machines.map((machine, index) => (
          <MachineProvider key={machine.id} machineId={machine.id}>
            <QueryClientProvider client={queryClientForMachine(machine.id)}>
              <MachineRow
                machine={machine}
                hub={hub}
                shownMachineId={shownMachineId}
                only={machines.length === 1}
                // The hub is always first.
                above={index > 1 ? ids[index - 1] : undefined}
                below={index > 0 ? ids[index + 1] : undefined}
                now={now}
                forwards={forwardsOfMachine(forwards.list, machine.id, ids)}
                onForwardsChanged={forwards.reload}
              />
            </QueryClientProvider>
          </MachineProvider>
        ))}
      </ul>
      {forwards.error ? (
        <p className="border-t py-3 text-sm text-destructive">
          Could not load the forwarded ports: {forwards.error}
        </p>
      ) : null}
      {machines.length === 1 ? (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3 border-t py-4 text-sm">
          <p className="min-w-0 flex-1 basis-72">
            Add another computer to start agents on it from here. They continue
            while this one sleeps.
          </p>
          <AddMachineButton prominent />
        </div>
      ) : null}
    </div>
  )
}

const ADD_MACHINE_TITLE =
  "Connect another computer over SSH. Anyone who can open this hub can run commands on all its machines."

/** As "Add project" in the header of the Projects page. */
function AddMachineButton({ prominent = false }: { prominent?: boolean }) {
  const { isMobile } = useSidebar()
  const iconOnly = isMobile && !prominent
  return (
    <TitleTooltip title={ADD_MACHINE_TITLE}>
      <Button
        variant={prominent ? "outline" : "ghost"}
        size={iconOnly ? "icon" : "default"}
        aria-label={iconOnly ? "Add machine" : undefined}
        onClick={() => openAddMachine()}
      >
        <PlusIcon />
        {iconOnly ? null : "Add machine"}
      </Button>
    </TitleTooltip>
  )
}

/** The buttons at the end of the page's header. */
function HeaderActions() {
  const { machines } = useMachines()
  const behind = machinesToUpdate(machines)
  return (
    <>
      {behind.length > 1 ? (
        <Button
          variant="ghost"
          onClick={() =>
            void updateMachines(behind.map((machine) => machine.id))
          }
        >
          Update all ({behind.length})
        </Button>
      ) : null}
      {/* With one machine, the button is below it, with what it is for. */}
      {machines.length > 1 ? <AddMachineButton /> : null}
    </>
  )
}

function useSystemResources(machine: MachineInfo) {
  const enabled =
    machine.state === "online" &&
    Boolean(machine.features?.includes(SYSTEM_RESOURCES_FEATURE))
  const query = useQuery({
    queryKey: ["smith", "system-resources"],
    queryFn: () =>
      fetchJson<SystemResources>(
        machineApiUrl(machine.id, "/api/system/resources"),
        { signal: AbortSignal.timeout(RESOURCES_TIMEOUT_MS) }
      ),
    enabled,
    refetchInterval: RESOURCES_MS,
    staleTime: RESOURCES_MS / 2,
    retry: false,
  })
  return {
    /** Also while the machine is offline: its system does not change. */
    system: query.data ? `${query.data.system}, ${query.data.arch}` : undefined,
    values: enabled && query.data ? resourceValues(query.data) : [],
    loading: enabled && query.isPending,
  }
}

function MachineRow({
  machine,
  hub,
  shownMachineId,
  only,
  above,
  below,
  now,
  forwards,
  onForwardsChanged,
}: {
  machine: MachineInfo
  /** The version of the hub. */
  hub: string | undefined
  shownMachineId: string
  /** The hub has no other machine. */
  only: boolean
  above: string | undefined
  below: string | undefined
  now: number
  forwards: ForwardsList
  onForwardsChanged: () => void
}) {
  const [renaming, setRenaming] = React.useState(false)
  const { ref, marked } = useMachineMark(machine.id)
  const { system, values, loading } = useSystemResources(machine)
  const local = machine.id === LOCAL_MACHINE_ID
  const online = machine.state === "online"
  const version = machineVersion(machine)
  const updating = machine.update?.state === "updating"
  const down =
    !online && machine.downSince && now - machine.downSince >= 60_000
      ? ` for ${durationText(now - machine.downSince)}`
      : ""
  return (
    <li
      ref={ref}
      data-machine-row={machine.id}
      aria-label={machine.label}
      className={cn(
        "scroll-mt-2 space-y-2 py-4 transition-colors duration-500",
        marked && "bg-accent"
      )}
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="flex min-w-28 flex-1 items-center gap-2">
          <MachineStateDot state={machine.state} />
          {renaming ? (
            <MachineLabelField
              machine={machine}
              onDone={() => setRenaming(false)}
              className="h-7 max-w-72 text-sm md:text-sm"
            />
          ) : (
            <h2 className="min-w-0 truncate text-sm font-medium">
              {machine.label}
            </h2>
          )}
          <span
            className={cn(
              "shrink-0 text-sm",
              machine.state === "attention"
                ? "text-destructive"
                : "text-muted-foreground"
            )}
          >
            {local ? "This is the hub" : `${machineStateLabel(machine)}${down}`}
          </span>
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-2">
          <MainActions
            machine={machine}
            hub={hub}
            shown={machine.id === shownMachineId}
          />
          <MachineMenu
            machine={machine}
            shownMachineId={shownMachineId}
            only={only}
            above={above}
            below={below}
            onRename={() => setRenaming(true)}
          />
        </div>
      </div>
      <div className="space-y-2 pl-4 text-sm">
        <div className="flex flex-wrap gap-x-4 text-muted-foreground">
          {local ? null : (
            <span className="min-w-0 truncate">
              ssh {machine.target}
              {machine.dataDir ? `, data in ${machine.dataDir}` : ""}
            </span>
          )}
          {system ? <span>{system}</span> : null}
          {version ? <span>Smith {version}</span> : null}
        </div>
        {updating ? null : <MachineProblem machine={machine} hub={hub} />}
        <dl className="flex flex-wrap gap-x-4 gap-y-1 @4xl/machines:grid @4xl/machines:grid-cols-[2fr_repeat(6,minmax(0,1fr))]">
          <Value label="Agents">
            <AgentCounts machine={machine} online={online} filters={!only} />
          </Value>
          <Value label="Projects">
            {machine.summary ? machine.summary.projects.length : "not known"}
          </Value>
          {values.map((value) => (
            <ResourceCell key={value.id} value={value} />
          ))}
          {loading
            ? ["CPU", "Memory", "Disk", "Up", "Smith uses"].map((label) => (
                <Value key={label} label={label}>
                  …
                </Value>
              ))
            : null}
        </dl>
        <ForwardedPorts
          list={forwards}
          now={now}
          onChanged={onForwardsChanged}
        />
      </div>
    </li>
  )
}

/** Scrolls to the machine that the page was opened for, and marks it. */
function useMachineMark(machineId: string) {
  const ref = React.useRef<HTMLLIElement>(null)
  const [marked, setMarked] = React.useState(false)
  const request = usePageMachineRequest(machineId)
  React.useEffect(() => {
    if (!request) return
    takePageMachine(request)
    ref.current?.scrollIntoView({ block: "nearest" })
    setMarked(true)
  }, [request])
  React.useEffect(() => {
    if (!marked) return
    const timer = window.setTimeout(() => setMarked(false), HIGHLIGHT_MS)
    return () => window.clearTimeout(timer)
  }, [marked])
  return { ref, marked }
}

/** A label and its value: in one line when narrow, else in a column. */
function Value({
  label,
  title,
  children,
}: {
  label: string
  title?: string
  children: React.ReactNode
}) {
  return (
    <div
      title={title}
      className="flex min-w-0 items-center gap-1.5 @4xl/machines:block"
    >
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="min-w-0 leading-6 whitespace-nowrap tabular-nums">
        {children}
      </dd>
    </div>
  )
}

function ResourceCell({ value }: { value: ResourceValue }) {
  return (
    <Value label={value.label} title={value.title}>
      <span className={cn(value.low && "font-medium text-destructive")}>
        {value.text}
      </span>
      {value.used === undefined ? null : (
        <Progress
          value={Math.round(value.used * 100)}
          aria-label={`${value.label} used`}
          className={cn(
            "mt-0.5 hidden max-w-24 @4xl/machines:flex",
            value.low
              ? "**:data-[slot=progress-indicator]:bg-destructive"
              : "**:data-[slot=progress-indicator]:bg-muted-foreground/60"
          )}
        />
      )}
    </Value>
  )
}

/**
 * The agents of a machine by state, as in its sidebar heading. A click
 * shows only the agents with that state in the sidebar; one more click
 * shows all of them again.
 */
function AgentCounts({
  machine,
  online,
  filters,
}: {
  machine: MachineInfo
  online: boolean
  /** Without other machines, the sidebar has no heading to end a filter. */
  filters: boolean
}) {
  if (!machine.summary) return "not known"
  const counts = agentCounts(machine)
  // The states of an offline machine are old.
  if (!online) return counts.total
  const states: Array<{
    filter: AgentStatusFilter
    count: number
    title: string
    icon: React.ReactNode
    className?: string
  }> = [
    {
      filter: "waiting",
      count: counts.waiting,
      title: "Waiting for you",
      icon: <MessageCircleQuestionIcon className="size-3.5" />,
      className: "text-amber-500 hover:text-amber-500",
    },
    {
      filter: "working",
      count: counts.working,
      title: "Working",
      icon: <Spinner size="xs" />,
    },
    {
      filter: "pending",
      count: counts.pending,
      title: PENDING_AGENTS_LABEL,
      icon: <ClockIcon className="size-3.5" />,
    },
    {
      filter: "done",
      count: counts.done,
      title: "Done",
      icon: <span className="size-2 rounded-full bg-primary" />,
    },
  ]
  return (
    <span className="flex items-center gap-1">
      <span className="mr-1">{counts.total}</span>
      {states.map((state) =>
        filters ? (
          <AgentCountButton key={state.filter} machine={machine} {...state} />
        ) : state.count ? (
          <span
            key={state.filter}
            title={state.title}
            className={cn("flex items-center gap-1 px-1.5", state.className)}
          >
            {state.icon}
            {state.count}
          </span>
        ) : null
      )}
    </span>
  )
}

function AgentCountButton({
  machine,
  filter,
  count,
  title,
  icon,
  className,
}: {
  machine: MachineInfo
  filter: AgentStatusFilter
  count: number
  title: string
  icon: React.ReactNode
  className?: string
}) {
  const { isMobile, setOpen, setOpenMobile } = useSidebar()
  const active = Boolean(useAgentStatusFilter(machine.id)?.includes(filter))
  // The active filter keeps its button at 0, so you can remove it.
  if (!active && count === 0) return null
  return (
    <TitleTooltip
      title={
        active
          ? "Show all agents in the sidebar"
          : `${title}. Click to show only these in the sidebar`
      }
    >
      <Button
        variant="ghost"
        size="sm"
        aria-pressed={active}
        aria-label={`${count} ${title.toLowerCase()} on ${machine.label}`}
        className={cn(
          "h-6 gap-1 px-1.5 font-normal",
          active && "bg-accent ring-1 ring-border",
          className
        )}
        onClick={() => {
          toggleAgentStatusFilter(machine.id, filter)
          if (active) return
          setMachineHidden(machine.id, false)
          if (isMobile) setOpenMobile(true)
          else setOpen(true)
          revealMachineGroup(machine.id)
        }}
      >
        {icon}
        {count}
      </Button>
    </TitleTooltip>
  )
}

/** Why the machine is not connected, and why its update failed. */
function MachineProblem({
  machine,
  hub,
}: {
  machine: MachineInfo
  hub: string | undefined
}) {
  const failed = updateFailed(machine, hub)
  const reason = machine.state === "online" ? undefined : machineReason(machine)
  const approval = machineNeedsApproval(machine)
  if (!failed && !reason) return null
  return (
    <div className="space-y-1">
      {failed ? (
        <p className="text-destructive">
          The update failed: {machine.update?.message ?? "unknown error"}
          {machine.update?.url ? (
            <>
              {" "}
              <a
                className="underline"
                href={machine.update.url}
                target="_blank"
                rel="noreferrer"
              >
                {machine.update.reason === "tailscale-check"
                  ? "Approve in Tailscale"
                  : "Open the link"}
              </a>
            </>
          ) : null}
        </p>
      ) : null}
      {reason ? (
        <>
          <p>
            {reason.text}{" "}
            {approval
              ? `Tailscale SSH on ${machine.label} asks for a check. Smith connects after you approve it.`
              : machine.summary
                ? "Its agents are read-only until it is back."
                : null}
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
          </p>
          {reason.raw ? (
            <details>
              <summary className="w-fit text-muted-foreground">Details</summary>
              <pre className="mt-1 max-h-32 overflow-auto rounded bg-muted p-2 text-xs whitespace-pre-wrap">
                {reason.raw}
              </pre>
            </details>
          ) : null}
        </>
      ) : null}
    </div>
  )
}

const UPDATE_STEPS = {
  publishing: "Waiting for npm…",
  installing: "Installing…",
  restarting: "Restarting…",
  reconnecting: "Reconnecting…",
} as const

/** The shown machine is behind the page, with the agent that it had. */
function useOpenFromPage(machineId: string, shown: boolean) {
  const pages = useWindowPages()
  return () => (shown ? pages.close() : openMachine(machineId))
}

/** What the machine needs now, and Open when it can show its agents. */
function MainActions({
  machine,
  hub,
  shown,
}: {
  machine: MachineInfo
  hub: string | undefined
  shown: boolean
}) {
  const openFromPage = useOpenFromPage(machine.id, shown)
  if (!machine.enabled)
    return (
      <Button
        size="sm"
        variant="outline"
        onClick={() => void machineAction(machine.id, "enable")}
      >
        Enable
      </Button>
    )
  const update = machine.update
  if (update?.state === "updating")
    return (
      <Button size="sm" variant="outline" disabled>
        <Spinner size="xs" />
        {update.step ? UPDATE_STEPS[update.step] : "Updating…"}
      </Button>
    )
  const approval = machineNeedsApproval(machine)
  return (
    <>
      {approval?.url ? <ApproveInTailscaleButton url={approval.url} /> : null}
      {canRepairMachine(machine) ? (
        <Button size="sm" onClick={() => openRepairMachine(machine.id)}>
          Repair Connection…
        </Button>
      ) : null}
      {machine.id === LOCAL_MACHINE_ID ? (
        <HubUpdateButton />
      ) : canUpdateMachine(machine, hub) ? (
        <Button
          size="sm"
          variant="outline"
          onClick={() => void updateMachines([machine.id])}
        >
          Update to {hub}
        </Button>
      ) : null}
      {machine.state === "online" ? (
        <Button size="sm" variant="outline" onClick={openFromPage}>
          Open
        </Button>
      ) : (
        <Button
          size="sm"
          variant="outline"
          disabled={machine.state === "connecting" && !approval}
          onClick={() => void machineAction(machine.id, "retry")}
        >
          {approval ? "Try Again" : "Try now"}
        </Button>
      )}
    </>
  )
}

/** The hub updates itself, as from the More menu of the sidebar. */
function HubUpdateButton() {
  const queryClient = useQueryClient()
  const machineId = LOCAL_MACHINE_ID
  const health = useServerHealth(machineId)
  const release = health?.release
  if (health?.update?.available && health.restart)
    return (
      <Button
        size="sm"
        variant="outline"
        onClick={() => void restartServer({ machineId, queryClient })}
      >
        {health.update.version
          ? `Restart to run ${health.update.version}`
          : "Restart to run the new build"}
      </Button>
    )
  if (!release?.latest || !release.canInstall) return null
  if (release.installing)
    return (
      <Button size="sm" variant="outline" disabled>
        <Spinner size="xs" />
        Installing…
      </Button>
    )
  if (!release.available) return null
  return (
    <Button
      size="sm"
      variant="outline"
      onClick={() => void updateServer({ machineId, queryClient })}
    >
      Update to {release.latest}
    </Button>
  )
}

function setLocalhostForward(machineId: string, enabled: boolean) {
  void fetchJson(
    hubUrl(`/api/machines/${encodeURIComponent(machineId)}/localhost-forward`),
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ enabled }),
    }
  )
    .then(() => resetPreviewClient())
    .catch((error: unknown) => toast.error(errorText(error)))
}

/** Everything else that you can do with a machine. */
function MachineMenu({
  machine,
  shownMachineId,
  only,
  above,
  below,
  onRename,
}: {
  machine: MachineInfo
  shownMachineId: string
  only: boolean
  above: string | undefined
  below: string | undefined
  onRename: () => void
}) {
  const queryClient = useQueryClient()
  const { hidden } = useMachineSidebarPrefs()
  const local = machine.id === LOCAL_MACHINE_ID
  const shown = machine.id === shownMachineId
  const online = machine.state === "online"
  const openFromPage = useOpenFromPage(machine.id, shown)
  // The dialogs of the shown machine come above the page.
  const run = (action: MachineAction) =>
    shown
      ? queueMachineAction(machine.id, action)
      : openMachine(machine.id, { action })
  const oldForward =
    !local && online && !machine.features?.includes("preview-reverse")
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={`More for ${machine.label}`}
          />
        }
      >
        <EllipsisIcon />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72">
        <DropdownMenuGroup>
          {online ? null : (
            <DropdownMenuItem onClick={openFromPage}>
              Open, read-only
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            disabled={!online}
            onClick={() => run({ type: "new-agent" })}
          >
            New agent
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={!online}
            onClick={() => run({ type: "add-project" })}
          >
            Add project…
          </DropdownMenuItem>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuItem
            disabled={!online}
            onClick={() => run({ type: "open-settings" })}
          >
            Settings…
          </DropdownMenuItem>
          <DropdownMenuItem onClick={onRename}>Rename…</DropdownMenuItem>
          {only ? null : (
            <DropdownMenuCheckboxItem
              // The machine that shows is always in the sidebar.
              checked={shown || !hidden.includes(machine.id)}
              disabled={shown}
              onCheckedChange={(checked) =>
                setMachineHidden(machine.id, !checked)
              }
            >
              Show in the sidebar
            </DropdownMenuCheckboxItem>
          )}
          {machine.localhostForward === undefined ? null : (
            <DropdownMenuCheckboxItem
              checked={machine.localhostForward}
              onCheckedChange={(checked) =>
                setLocalhostForward(machine.id, checked)
              }
            >
              <span>
                Open dev servers at localhost on {machine.label}
                {oldForward ? (
                  <span className="text-muted-foreground">
                    {" "}
                    (update Smith first)
                  </span>
                ) : null}
              </span>
            </DropdownMenuCheckboxItem>
          )}
          {above ? (
            <DropdownMenuItem onClick={() => swapMachines(machine.id, above)}>
              Move up
            </DropdownMenuItem>
          ) : null}
          {below ? (
            <DropdownMenuItem onClick={() => swapMachines(machine.id, below)}>
              Move down
            </DropdownMenuItem>
          ) : null}
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          {local ? null : (
            <>
              <DropdownMenuItem
                disabled={!machine.enabled}
                onClick={() => openRepairMachine(machine.id)}
              >
                Repair Connection…
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => copySshTarget(machine)}>
                Copy SSH target
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => copyMachineLink(machine)}>
                Copy link
              </DropdownMenuItem>
            </>
          )}
          <DropdownMenuItem
            disabled={
              !online || !machine.features?.includes(SERVER_RESTART_FEATURE)
            }
            onClick={() =>
              void restartServer({ machineId: machine.id, queryClient })
            }
          >
            Restart Smith
          </DropdownMenuItem>
        </DropdownMenuGroup>
        {local ? null : (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              {machine.enabled ? (
                <DropdownMenuItem
                  onClick={() => void machineAction(machine.id, "disable")}
                >
                  Disable
                </DropdownMenuItem>
              ) : null}
              <DropdownMenuItem
                variant="destructive"
                onClick={() =>
                  emitSmithEvent("smith:remove-machine", {
                    machineId: machine.id,
                  })
                }
              >
                Remove…
              </DropdownMenuItem>
            </DropdownMenuGroup>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/**
 * The dev servers of the machine that the hub forwards to localhost on
 * another computer, and the open tunnels of `smith forward`.
 */
function ForwardedPorts({
  list,
  now,
  onChanged,
}: {
  list: ForwardsList
  now: number
  onChanged: () => void
}) {
  const [stopping, setStopping] = React.useState("")
  if (list.reverse.length === 0 && list.helper.length === 0) return null
  return (
    <section aria-label="Forwarded ports">
      <h3 className="text-xs text-muted-foreground">Forwarded ports</h3>
      <ul>
        {list.reverse.map((row) => {
          const key = `${row.clientId}:${row.port}`
          return (
            <li key={key} className="flex items-center gap-2 py-0.5">
              <span className="min-w-0 break-words tabular-nums">
                {reverseRowText(row, now)}
              </span>
              <Button
                size="xs"
                variant="outline"
                className="shrink-0"
                aria-label={`Stop port ${row.port}`}
                disabled={stopping === key}
                onClick={() => {
                  setStopping(key)
                  void stopForward(row.clientId, row.port)
                    .catch((error: unknown) => toast.error(errorText(error)))
                    .finally(() => {
                      setStopping("")
                      onChanged()
                    })
                }}
              >
                Stop
              </Button>
            </li>
          )
        })}
        {list.helper.map((row) => (
          <li
            key={`helper:${row.port}:${row.remote ?? ""}`}
            className="py-0.5 break-words tabular-nums"
          >
            {helperRowText(row)}{" "}
            <span className="text-muted-foreground">
              Stop smith forward on its computer to close it.
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}
