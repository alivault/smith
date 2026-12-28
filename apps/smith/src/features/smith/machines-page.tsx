import * as React from "react"

import {
  QueryClientProvider,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query"
import { EllipsisVerticalIcon, PlusIcon } from "lucide-react"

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
import { useSidebar } from "@/components/ui/sidebar"
import { Spinner } from "@/components/ui/spinner"
import { TitleTooltip } from "@/components/ui/tooltip"
import { emitSmithEvent } from "@/features/smith/agent/events"
import { resetPreviewClient } from "@/features/smith/agent/preview-client"
import { errorText, useNow } from "@/features/smith/agent/shared"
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
  machineProblemText,
  machineReason,
  pageMachines,
  resourceValues,
  SYSTEM_RESOURCES_FEATURE,
  updateFailed,
  type SystemResources,
} from "@/features/smith/machines-page-model"
import {
  setMachineOpen,
  setPageTarget,
  useMachineOpen,
  usePageTarget,
} from "@/features/smith/machines-page-state"
import {
  restartServer,
  SERVER_RESTART_FEATURE,
  updateServer,
  useServerHealth,
} from "@/features/smith/server-restart"
import { WindowPageFrame } from "@/features/smith/window-page-frame"
import {
  AgentStatusCounts,
  movePageRowFocus,
  PAGE_ROW_ACTIONS_CLASS,
  pageRowButtons,
  WindowPageRow,
  WindowPageRowToggle,
} from "@/features/smith/window-page-row"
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

/**
 * The Machines page: the machines of the hub, a line for each, the hub
 * first. A line says only what is not normal, which agents wait, work or are
 * done and unread, and the one useful action. It opens in place and shows
 * the facts, the full error and the forwarded ports.
 *
 * States, agents and updates come from `machine-store.ts`. The numbers of a
 * machine (CPU, memory, disk) come from its own server, so a slow machine
 * does not hold the others.
 */

/** How often the page asks a machine for its numbers: open, and closed. */
const OPEN_RESOURCES_MS = 7000
const CLOSED_RESOURCES_MS = 60_000
const RESOURCES_TIMEOUT_MS = 5000
/** How long the machine that opened the page stays marked. */
const HIGHLIGHT_MS = 1600

export function MachinesPage({ shownMachineId }: WindowPageProps) {
  const { loaded, fileError } = useMachines()
  const machines = pageMachines(useOrderedMachines())
  const forwards = useForwards(true)
  // The idle times of the ports, and how long a machine is down.
  const now = useNow(30_000)
  const ids = machines.map((machine) => machine.id)
  const hub = hubVersion(machines)
  return (
    <WindowPageFrame
      shownMachineId={shownMachineId}
      className="text-sm"
      initialFocus={() => pageRowButtons()[0]}
      onKeyDown={(event) => movePageRowFocus(event, pageRowButtons())}
      actions={<HeaderActions machines={machines} />}
    >
      {fileError ? (
        <p className="mb-3 rounded-md bg-destructive/10 p-2 text-destructive">
          {fileError}
        </p>
      ) : null}
      {loaded ? (
        <ul className="flex flex-col gap-0.5">
          {machines.map((machine, index) => {
            const Row = machine.id === LOCAL_MACHINE_ID ? HubRow : RemoteRow
            return (
              <MachineProvider key={machine.id} machineId={machine.id}>
                <QueryClientProvider client={queryClientForMachine(machine.id)}>
                  <Row
                    machine={machine}
                    hub={hub}
                    shown={machine.id === shownMachineId}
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
            )
          })}
        </ul>
      ) : (
        <p className="flex items-center gap-2 px-2 text-muted-foreground">
          <Spinner size="xs" /> Loading…
        </p>
      )}
      {forwards.error ? (
        <p className="px-2 py-3 text-destructive">
          Could not load the forwarded ports: {forwards.error}
        </p>
      ) : null}
      {machines.length === 1 ? (
        <p className="px-2 py-3 text-muted-foreground">
          Add another computer to start agents on it from here. They continue
          while this one sleeps.
        </p>
      ) : null}
    </WindowPageFrame>
  )
}

/** The buttons at the end of the page's header. */
function HeaderActions({ machines }: { machines: Array<MachineInfo> }) {
  const { isMobile } = useSidebar()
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
      <TitleTooltip title="Connect another computer over SSH. Anyone who can open this hub can run commands on all its machines.">
        <Button
          variant="ghost"
          size={isMobile ? "icon" : "default"}
          aria-label={isMobile ? "Add machine" : undefined}
          onClick={() => openAddMachine()}
        >
          <PlusIcon />
          {isMobile ? null : "Add machine"}
        </Button>
      </TitleTooltip>
    </>
  )
}

/** The numbers of a machine that is connected. */
function useSystemResources<T>(
  machine: MachineInfo,
  refetchMs: number,
  select: (resources: SystemResources) => T
) {
  return useQuery({
    queryKey: ["smith", "system-resources"],
    queryFn: () =>
      fetchJson<SystemResources>(
        machineApiUrl(machine.id, "/api/system/resources"),
        { signal: AbortSignal.timeout(RESOURCES_TIMEOUT_MS) }
      ),
    enabled:
      machine.state === "online" &&
      Boolean(machine.features?.includes(SYSTEM_RESOURCES_FEATURE)),
    refetchInterval: refetchMs,
    staleTime: refetchMs / 2,
    retry: false,
    select,
  })
}

/** Something useful to do with a machine now. */
type RowAction = { label: string; run: () => void }

type RowProps = {
  machine: MachineInfo
  /** The version of the hub. */
  hub: string | undefined
  /** Its shell is behind the page. */
  shown: boolean
  /** The hub has no other machine. */
  only: boolean
  above: string | undefined
  below: string | undefined
  now: number
  forwards: ForwardsList
  onForwardsChanged: () => void
}

const UPDATE_STEPS = {
  publishing: "Waiting for npm…",
  installing: "Installing…",
  restarting: "Restarting…",
  reconnecting: "Reconnecting…",
} as const

function RemoteRow(props: RowProps) {
  const { machine, hub } = props
  const { update } = machine
  if (update?.state !== "updating")
    return <MachineRow {...props} actions={remoteActions(machine, hub)} />
  return (
    <MachineRow
      {...props}
      actions={[]}
      progress={update.step ? UPDATE_STEPS[update.step] : "Updating…"}
    />
  )
}

/** The most useful action first: the line shows it. */
function remoteActions(
  machine: MachineInfo,
  hub: string | undefined
): Array<RowAction> {
  const { id, state } = machine
  if (!machine.enabled)
    return [{ label: "Enable", run: () => void machineAction(id, "enable") }]
  const approval = machineNeedsApproval(machine)
  const url = approval?.url
  const update = canUpdateMachine(machine, hub)
    ? [{ label: `Update to ${hub}`, run: () => void updateMachines([id]) }]
    : []
  // A Smith that is too old for the hub connects only after its update.
  const updateFirst = machine.problem?.kind === "update"
  return [
    ...(url
      ? [
          {
            label: "Approve",
            run: () => void window.open(url, "_blank", "noreferrer"),
          },
        ]
      : []),
    ...(canRepairMachine(machine)
      ? [{ label: "Repair…", run: () => openRepairMachine(id) }]
      : []),
    ...(updateFirst ? update : []),
    ...(state === "offline" || state === "attention" || approval
      ? [{ label: "Reconnect", run: () => void machineAction(id, "retry") }]
      : []),
    ...(updateFirst ? [] : update),
  ]
}

/** The hub updates itself, as from the More menu of the sidebar. */
function HubRow(props: RowProps) {
  const queryClient = useQueryClient()
  const machineId = LOCAL_MACHINE_ID
  const health = useServerHealth(machineId)
  const release = health?.release
  const actions: Array<RowAction> = []
  if (health?.update?.available && health.restart)
    actions.push({
      label: health.update.version
        ? `Restart to run ${health.update.version}`
        : "Restart to run the new build",
      run: () => void restartServer({ machineId, queryClient }),
    })
  else if (release?.latest && release.canInstall && release.available)
    actions.push({
      label: `Update to ${release.latest}`,
      run: () => void updateServer({ machineId, queryClient }),
    })
  return release?.installing ? (
    <MachineRow {...props} actions={[]} progress={UPDATE_STEPS.installing} />
  ) : (
    <MachineRow {...props} actions={actions} />
  )
}

function MachineRow({
  actions,
  progress,
  ...props
}: RowProps & {
  actions: Array<RowAction>
  /** The step of an update that runs. */
  progress?: string
}) {
  const { machine, hub, now } = props
  const [renaming, setRenaming] = React.useState(false)
  const contentId = React.useId()
  const isOpen = useMachineOpen(machine.id)
  const { ref, marked } = useMachineMark(machine.id)
  const online = machine.state === "online"
  const { data: lowText } = useSystemResources(
    machine,
    CLOSED_RESOURCES_MS,
    (resources) => machineProblemText(machine, hub, resources) ?? null
  )
  const problem = progress
    ? undefined
    : (machineProblemText(machine, hub, undefined) ??
      (online ? lowText : undefined))
  // A problem that the action does not solve takes its place in the line.
  const action = online && problem ? undefined : actions[0]
  const down =
    machine.state === "offline" &&
    machine.downSince &&
    now - machine.downSince >= 60_000
      ? ` for ${durationText(now - machine.downSince)}`
      : ""
  const state =
    machine.id === LOCAL_MACHINE_ID
      ? "hub"
      : online || progress
        ? ""
        : `${machineStateLabel(machine)}${down}`
  const menu = (
    <MachineMenu
      {...props}
      actions={actions}
      onRename={() => setRenaming(true)}
    />
  )
  return (
    <li ref={ref} data-machine-row={machine.id} className="scroll-my-2">
      <WindowPageRow
        isOpen={isOpen}
        className={cn("transition-colors duration-500", marked && "bg-accent")}
      >
        <span className="flex min-w-0 flex-auto items-center gap-2">
          <span className="flex size-4 shrink-0 items-center justify-center">
            <MachineStateDot state={machine.state} />
          </span>
          {renaming ? (
            <MachineLabelField
              machine={machine}
              onDone={() => setRenaming(false)}
              className="z-1 h-7 max-w-72 text-sm md:text-sm"
            />
          ) : (
            <WindowPageRowToggle
              isOpen={isOpen}
              aria-controls={contentId}
              onClick={() => setMachineOpen(machine.id, !isOpen)}
            >
              {machine.label}
            </WindowPageRowToggle>
          )}
          {state ? (
            <span className="min-w-0 shrink-[2] truncate text-muted-foreground">
              {state}
            </span>
          ) : null}
        </span>
        {/* The states of a machine that is away are old. */}
        {online ? <AgentStatusCounts counts={agentCounts(machine)} /> : null}
        {progress ? (
          <span
            role="status"
            className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground"
          >
            <Spinner size="xs" />
            {progress}
          </span>
        ) : null}
        {problem ? (
          <span
            className={cn(
              // The name goes before a long problem.
              "max-w-1/2 min-w-16 shrink-[9999] truncate text-xs",
              // On a phone, the state and the action say enough.
              online
                ? "text-destructive"
                : "hidden text-muted-foreground sm:block"
            )}
          >
            {problem}
          </span>
        ) : null}
        {action ? (
          <Button
            size="sm"
            variant="outline"
            className="z-1 shrink-0"
            onClick={action.run}
          >
            {action.label}
          </Button>
        ) : null}
        <span className={cn(PAGE_ROW_ACTIONS_CLASS, "shrink-0")}>{menu}</span>
      </WindowPageRow>
      <div id={contentId} hidden={!isOpen}>
        {isOpen ? (
          <MachineDetails
            {...props}
            // The line has the first one.
            actions={actions.filter((other) => other !== action)}
          />
        ) : null}
      </div>
    </li>
  )
}

/** Scrolls to the machine that the page was opened for, and marks it. */
function useMachineMark(machineId: string) {
  const ref = React.useRef<HTMLLIElement>(null)
  const [marked, setMarked] = React.useState(false)
  const target = usePageTarget(machineId)
  React.useEffect(() => {
    if (!target) return
    setPageTarget(undefined)
    ref.current?.scrollIntoView({ block: "nearest" })
    setMarked(true)
  }, [target])
  React.useEffect(() => {
    if (!marked) return
    const timer = window.setTimeout(() => setMarked(false), HIGHLIGHT_MS)
    return () => window.clearTimeout(timer)
  }, [marked])
  return { ref, marked }
}

/** The facts, the full error, the forwarded ports, and what you can do. */
function MachineDetails({
  machine,
  hub,
  shown,
  now,
  forwards,
  onForwardsChanged,
  actions,
}: RowProps & { actions: Array<RowAction> }) {
  const { data, isLoading } = useSystemResources(
    machine,
    OPEN_RESOURCES_MS,
    (resources) => resources
  )
  const openFromPage = useOpenFromPage(machine.id, shown)
  const online = machine.state === "online"
  const version = machineVersion(machine)
  const facts = [
    machine.id === LOCAL_MACHINE_ID ? "" : `ssh ${machine.target}`,
    machine.dataDir ? `data in ${machine.dataDir}` : "",
    data ? `${data.system}, ${data.arch}` : "",
    version ? `Smith ${version}` : "",
    online && data ? `up ${durationText(data.uptime * 1000)}` : "",
  ].filter(Boolean)
  return (
    <div className="flex flex-col gap-2 pt-2 pr-2 pb-3 pl-8">
      <div className="text-xs leading-5 break-words text-muted-foreground">
        <p>{facts.join(" · ")}</p>
        {online && data ? (
          <p className="tabular-nums">
            {resourceValues(data).map(({ text, low }, index) => (
              <React.Fragment key={index}>
                {index > 0 ? " · " : null}
                <span className={cn(low && "text-destructive")}>{text}</span>
              </React.Fragment>
            ))}
          </p>
        ) : isLoading ? (
          <p>…</p>
        ) : null}
      </div>
      {machine.update?.state === "updating" ? null : (
        <MachineProblem machine={machine} hub={hub} />
      )}
      <ForwardedPorts list={forwards} now={now} onChanged={onForwardsChanged} />
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={openFromPage}>
          {online ? "Open" : "Open, read-only"}
        </Button>
        {actions.map(({ label, run }) => (
          <Button key={label} size="sm" variant="outline" onClick={run}>
            {label}
          </Button>
        ))}
      </div>
    </div>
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

/** The shown machine is behind the page, with the agent that it had. */
function useOpenFromPage(machineId: string, shown: boolean) {
  const pages = useWindowPages()
  return () => (shown ? pages.close() : openMachine(machineId))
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
  shown,
  only,
  above,
  below,
  actions,
  onRename,
}: RowProps & { actions: Array<RowAction>; onRename: () => void }) {
  const queryClient = useQueryClient()
  const { hidden } = useMachineSidebarPrefs()
  const local = machine.id === LOCAL_MACHINE_ID
  const online = machine.state === "online"
  const openFromPage = useOpenFromPage(machine.id, shown)
  // The dialogs of the shown machine come above the page.
  const runInShell = (action: MachineAction) =>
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
            size="icon"
            aria-label={`Machine actions for ${machine.label}`}
          />
        }
      >
        <EllipsisVerticalIcon />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72">
        <DropdownMenuGroup>
          {actions.map(({ label, run }) => (
            <DropdownMenuItem key={label} onClick={run}>
              {label}
            </DropdownMenuItem>
          ))}
          <DropdownMenuItem onClick={openFromPage}>
            {online ? "Open" : "Open, read-only"}
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={!online}
            onClick={() => runInShell({ type: "new-agent" })}
          >
            New agent
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={!online}
            onClick={() => runInShell({ type: "add-project" })}
          >
            Add project…
          </DropdownMenuItem>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuItem
            disabled={!online}
            onClick={() => runInShell({ type: "open-settings" })}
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
              {canRepairMachine(machine) ? null : (
                <DropdownMenuItem
                  disabled={!machine.enabled}
                  onClick={() => openRepairMachine(machine.id)}
                >
                  Repair…
                </DropdownMenuItem>
              )}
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
