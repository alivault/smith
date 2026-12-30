import * as React from "react"

import {
  QueryClientProvider,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query"
import { ChevronLeftIcon, ChevronRightIcon, PlusIcon } from "lucide-react"

import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  showCommandItem,
} from "@/components/ui/command"
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerTitle,
} from "@/components/ui/drawer"
import { Kbd } from "@/components/ui/kbd"
import { Spinner } from "@/components/ui/spinner"
import { emitSmithEvent } from "@/features/smith/agent/events"
import { resetPreviewClient } from "@/features/smith/agent/preview-client"
import { errorText, IconAction, useNow } from "@/features/smith/agent/shared"
import { AgentStatusCounts } from "@/features/smith/agent-status-counts"
import { fetchJson } from "@/features/smith/app-shell-utils"
import {
  helperRowText,
  reverseRowText,
  stopForward,
  useForwards,
  type ForwardsList,
} from "@/features/smith/forwarded-ports"
import {
  appShortcut,
  matchesShortcutEvent,
} from "@/features/smith/keyboard-shortcuts"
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
  updateMachines,
  useMachineSidebarPrefs,
  useOrderedMachines,
} from "@/features/smith/machines"
import {
  durationText,
  forwardsOfMachine,
  hubFirst,
  machineProblemText,
  machineReason,
  resourceValues,
  SYSTEM_RESOURCES_FEATURE,
  updateFailed,
  type SystemResources,
} from "@/features/smith/machines-palette-model"
import {
  restartServer,
  SERVER_RESTART_FEATURE,
  updateServer,
  useServerHealth,
} from "@/features/smith/server-restart"
import { useWindowPages } from "@/features/smith/window-pages"
import { useIsMobile } from "@/hooks/use-mobile"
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
 * The machines of the hub, in a palette (on the phone, a sheet). It has two
 * levels, as the model picker: the list, and one machine with its facts and
 * all that you can do with it. A line of the list says only what is not
 * normal and which agents wait, work, or are done and unread.
 *
 * States, agents and updates come from `machine-store.ts`. The numbers of a
 * machine (CPU, memory, disk) come from its own server, so a slow machine
 * does not hold the others.
 */

/** How often the palette asks a machine for its numbers. */
const MACHINE_RESOURCES_MS = 7000
const LIST_RESOURCES_MS = 60_000
const RESOURCES_TIMEOUT_MS = 5000

const ADD = "add-machine"
const UPDATE_ALL = "update-all"
const ROW_CLASS = "min-h-11 md:min-h-8"
/** Without the space for a check mark. */
const PLAIN_ROW_CLASS = cn(ROW_CLASS, "[&>svg:last-child]:hidden")

type PaletteProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The machine of the shell behind it. */
  shownMachineId: string
}

export function MachinesPalette({
  open,
  onOpenChange,
  ...props
}: PaletteProps) {
  const isMobile = useIsMobile()
  const inputRef = React.useRef<HTMLInputElement>(null)
  const title = "Machines"
  const description = "See how your computers do, update and repair them."
  // Everything of the hub (its health, a restart) uses its own query cache.
  const panel = (
    <OfMachine id={LOCAL_MACHINE_ID}>
      <Panel
        {...props}
        close={() => onOpenChange(false)}
        inputRef={inputRef}
        isMobile={isMobile}
      />
    </OfMachine>
  )
  if (isMobile)
    return (
      <Drawer open={open} onOpenChange={onOpenChange} autoFocus={false}>
        <DrawerContent className="overflow-hidden">
          <DrawerTitle className="sr-only">{title}</DrawerTitle>
          <DrawerDescription className="sr-only">
            {description}
          </DrawerDescription>
          <div className="flex min-h-0 flex-col px-2 pt-2 pb-2">{panel}</div>
        </DrawerContent>
      </Drawer>
    )
  return (
    <CommandDialog
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      description={description}
      // It hangs from its top, so the search stays in place when a machine,
      // which has more rows, opens.
      className="top-[12vh] translate-y-0 sm:max-w-lg"
      initialFocus={inputRef}
    >
      {panel}
    </CommandDialog>
  )
}

function OfMachine({
  id,
  children,
}: {
  id: string
  children: React.ReactNode
}) {
  return (
    <MachineProvider machineId={id}>
      <QueryClientProvider client={queryClientForMachine(id)}>
        {children}
      </QueryClientProvider>
    </MachineProvider>
  )
}

/** Something to do with a machine. */
type Action = {
  id: string
  label: string
  run: () => void
  /** The palette closes: the action shows something else. */
  closes?: boolean
  /** For an action that switches something on and off. */
  checked?: boolean
  destructive?: boolean
}

/** What is useful to do now, the best first, or the step that runs. */
type MachineTask = { actions: Array<Action>; progress?: string }

function Panel({
  shownMachineId,
  close,
  inputRef,
  isMobile,
}: Pick<PaletteProps, "shownMachineId"> & {
  close: () => void
  inputRef: React.RefObject<HTMLInputElement | null>
  isMobile: boolean
}) {
  const { fileError, loaded } = useMachines()
  const machines = hubFirst(useOrderedMachines())
  const forwards = useForwards(true)
  // The idle times of the ports, and how long a machine is down.
  const now = useNow(30_000)
  const hub = hubVersion(machines)
  const hubTask = useHubTask()
  const [machineId, setMachineId] = React.useState<string>()
  const [query, setQuery] = React.useState("")
  const [active, setActive] = React.useState("")
  // A machine that is gone leaves the list.
  const machine = machines.find(({ id }) => id === machineId)
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const matches = (text: string) =>
    words.every((word) => text.toLowerCase().includes(word))

  // Not on the phone: its keyboard would open.
  const focusInput = () => {
    if (!isMobile) inputRef.current?.focus()
  }
  /** Without `highlight`, the first row has it. */
  const goTo = (id: string | undefined, highlight?: string) => {
    setMachineId(id)
    setQuery("")
    focusInput()
    // After the rows changed: cmdk then changes the highlight by itself.
    requestAnimationFrame(() => {
      const root = inputRef.current?.closest("[cmdk-root]")
      const value =
        highlight ??
        root?.querySelector("[cmdk-item]")?.getAttribute("data-value") ??
        ""
      setActive(value)
      // The first row has the facts above it: they must stay in view.
      if (highlight) showCommandItem(inputRef.current, value)
      else root?.querySelector("[cmdk-list]")?.scrollTo({ top: 0 })
    })
  }
  const back = () => goTo(undefined, machineId)
  const taskOf = (entry: MachineInfo) =>
    entry.id === LOCAL_MACHINE_ID ? hubTask : remoteTask(entry, hub)

  const behind = machinesToUpdate(machines)
  return (
    <div
      className="flex min-h-0 flex-col"
      onKeyDown={(event) => {
        // The shortcuts of the app, also Escape, are not for this moment.
        const { altKey, ctrlKey, metaKey, key } = event
        if (altKey || ctrlKey || metaKey) {
          event.stopPropagation()
          if (matchesShortcutEvent(event.nativeEvent, appShortcut("U"))) {
            event.preventDefault()
            close()
          }
          return
        }
        if (event.nativeEvent.isComposing) return
        const goesBack =
          key === "Escape" ||
          (key === "Backspace" &&
            machine !== undefined &&
            query === "" &&
            event.target === inputRef.current)
        if (!goesBack) return
        event.preventDefault()
        event.stopPropagation()
        if (machine) back()
        else close()
      }}
    >
      <Command
        label={machine ? machine.label : "Machines"}
        shouldFilter={false}
        loop
        value={active}
        onValueChange={setActive}
        className="h-auto min-h-0"
        onKeyDown={(event) => {
          // A held Enter would open a machine and at once do something.
          if (event.key === "Enter" && event.repeat) event.preventDefault()
        }}
      >
        <div
          className="flex shrink-0 items-center gap-0.5 p-1 pb-0 [&>[data-slot=command-input-wrapper]]:min-w-0 [&>[data-slot=command-input-wrapper]]:flex-1 [&>[data-slot=command-input-wrapper]]:p-0"
          onKeyDown={(event) => {
            // Enter on the button is not for the highlighted row.
            if (event.key === "Enter" && event.target !== inputRef.current)
              event.stopPropagation()
          }}
        >
          {machine ? (
            <IconAction
              icon={<ChevronLeftIcon />}
              label="Back to the machines"
              onClick={back}
            />
          ) : null}
          <CommandInput
            ref={inputRef}
            value={query}
            onValueChange={setQuery}
            placeholder={machine ? "Search actions" : "Search machines"}
            aria-label={
              machine ? `Search actions of ${machine.label}` : "Search machines"
            }
            className="text-base md:text-sm"
            data-1p-ignore="true"
            data-bwignore="true"
            data-form-type="other"
            data-lpignore="true"
          />
        </div>
        <CommandList className="max-h-[60svh] md:max-h-[min(70vh,36rem)]">
          {machine ? (
            <OfMachine key={machine.id} id={machine.id}>
              <MachineView
                machine={machine}
                hub={hub}
                task={taskOf(machine)}
                shown={machine.id === shownMachineId}
                only={machines.length === 1}
                now={now}
                forwards={forwardsOfMachine(
                  forwards.list,
                  machine.id,
                  machines.map(({ id }) => id)
                )}
                forwardsError={forwards.error}
                onForwardsChanged={forwards.reload}
                searching={words.length > 0}
                matches={matches}
                close={close}
                focusInput={focusInput}
              />
            </OfMachine>
          ) : (
            <>
              {fileError ? (
                <p className="m-1 rounded-md bg-destructive/10 p-2 text-sm text-destructive">
                  {fileError}
                </p>
              ) : null}
              <CommandEmpty className="text-muted-foreground">
                {loaded ? "No machines match your search." : "Loading…"}
              </CommandEmpty>
              <CommandGroup>
                {machines
                  .filter((entry) => matches(`${entry.label} ${entry.target}`))
                  .map((entry) => (
                    <OfMachine key={entry.id} id={entry.id}>
                      <MachineItem
                        machine={entry}
                        hub={hub}
                        task={taskOf(entry)}
                        now={now}
                        onSelect={() => goTo(entry.id)}
                      />
                    </OfMachine>
                  ))}
              </CommandGroup>
              {words.length > 0 && !matches("add machine") ? null : (
                <CommandGroup className="border-t">
                  {behind.length > 1 && words.length === 0 ? (
                    <CommandItem
                      value={UPDATE_ALL}
                      className={PLAIN_ROW_CLASS}
                      onSelect={() =>
                        void updateMachines(behind.map(({ id }) => id))
                      }
                    >
                      Update {behind.length} machines to {hub}
                    </CommandItem>
                  ) : null}
                  <CommandItem
                    value={ADD}
                    className={PLAIN_ROW_CLASS}
                    onSelect={() => {
                      close()
                      openAddMachine()
                    }}
                  >
                    <PlusIcon className="text-muted-foreground" />
                    Add machine
                    {machines.length === 1 ? (
                      <span className="truncate text-xs text-muted-foreground">
                        Its agents continue while this computer sleeps
                      </span>
                    ) : null}
                  </CommandItem>
                </CommandGroup>
              )}
            </>
          )}
        </CommandList>
        <div className="hidden shrink-0 items-center gap-3 border-t px-3 py-2 text-xs text-muted-foreground md:flex">
          <span className="inline-flex items-center gap-1">
            <Kbd>Enter</Kbd> {machine ? "Select" : "Open"}
          </span>
          <span className="inline-flex items-center gap-1">
            <Kbd>Esc</Kbd> {machine ? "Back" : "Close"}
          </span>
        </div>
      </Command>
    </div>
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

const UPDATE_STEPS = {
  publishing: "Waiting for npm…",
  installing: "Installing…",
  restarting: "Restarting…",
  reconnecting: "Reconnecting…",
} as const

function remoteTask(
  machine: MachineInfo,
  hub: string | undefined
): MachineTask {
  const { id, state, update } = machine
  if (update?.state === "updating")
    return {
      actions: [],
      progress: update.step ? UPDATE_STEPS[update.step] : "Updating…",
    }
  if (!machine.enabled)
    return {
      actions: [
        {
          id: "enable",
          label: "Enable",
          run: () => void machineAction(id, "enable"),
        },
      ],
    }
  const approval = machineNeedsApproval(machine)
  const url = approval?.url
  const updates: Array<Action> = canUpdateMachine(machine, hub)
    ? [
        {
          id: "update",
          label: `Update to ${hub}`,
          run: () => void updateMachines([id]),
        },
      ]
    : []
  // A Smith that is too old for the hub connects only after its update.
  const updateFirst = machine.problem?.kind === "update"
  return {
    actions: [
      ...(url
        ? [
            {
              id: "approve",
              label: "Approve",
              run: () => void window.open(url, "_blank", "noreferrer"),
            },
          ]
        : []),
      ...(canRepairMachine(machine)
        ? [
            {
              id: "repair",
              label: "Repair…",
              closes: true,
              run: () => openRepairMachine(id),
            },
          ]
        : []),
      ...(updateFirst ? updates : []),
      ...(state === "offline" || state === "attention" || approval
        ? [
            {
              id: "reconnect",
              label: "Reconnect",
              run: () => void machineAction(id, "retry"),
            },
          ]
        : []),
      ...(updateFirst ? [] : updates),
    ],
  }
}

/** The hub updates itself, as from the More menu of the sidebar. */
function useHubTask(): MachineTask {
  const queryClient = useQueryClient()
  const machineId = LOCAL_MACHINE_ID
  const health = useServerHealth(machineId)
  const release = health?.release
  if (release?.installing)
    return { actions: [], progress: UPDATE_STEPS.installing }
  if (health?.update?.available && health.restart)
    return {
      actions: [
        {
          id: "restart",
          label: health.update.version
            ? `Restart to run ${health.update.version}`
            : "Restart to run the new build",
          run: () => void restartServer({ machineId, queryClient }),
        },
      ],
    }
  if (release?.latest && release.canInstall && release.available)
    return {
      actions: [
        {
          id: "update",
          label: `Update to ${release.latest}`,
          run: () => void updateServer({ machineId, queryClient }),
        },
      ],
    }
  return { actions: [] }
}

/** The state in words, when it is not simply online. */
function stateText(machine: MachineInfo, now: number) {
  if (machine.state === "online")
    return machine.id === LOCAL_MACHINE_ID ? "hub" : ""
  const down =
    machine.state === "offline" &&
    machine.downSince &&
    now - machine.downSince >= 60_000
      ? ` for ${durationText(now - machine.downSince)}`
      : ""
  return `${machineStateLabel(machine)}${down}`
}

function Progress({ children }: { children: React.ReactNode }) {
  return (
    <span
      role="status"
      className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground"
    >
      <Spinner size="xs" />
      {children}
    </span>
  )
}

function Dot({ machine }: { machine: MachineInfo }) {
  return (
    <span className="flex size-4 shrink-0 items-center justify-center">
      <MachineStateDot state={machine.state} />
    </span>
  )
}

function MachineItem({
  machine,
  hub,
  task: { actions, progress },
  now,
  onSelect,
}: {
  machine: MachineInfo
  hub: string | undefined
  task: MachineTask
  now: number
  onSelect: () => void
}) {
  const online = machine.state === "online"
  const { data: lowText } = useSystemResources(
    machine,
    LIST_RESOURCES_MS,
    (resources) => machineProblemText(machine, hub, resources) ?? null
  )
  // The state says enough about a machine that is away.
  const problem =
    online && !progress
      ? (machineProblemText(machine, hub, undefined) ?? lowText)
      : undefined
  const news = online && !problem ? actions[0]?.label : undefined
  const state = progress && !online ? "" : stateText(machine, now)
  return (
    <CommandItem
      value={machine.id}
      data-machine-row={machine.id}
      className={PLAIN_ROW_CLASS}
      onSelect={onSelect}
    >
      <Dot machine={machine} />
      <span className="min-w-0 truncate font-medium">{machine.label}</span>
      {state ? (
        <span className="min-w-0 shrink-[2] truncate text-muted-foreground">
          {state}
        </span>
      ) : null}
      <span className="ml-auto flex min-w-0 shrink-[4] items-center gap-3 pl-2">
        {progress ? <Progress>{progress}</Progress> : null}
        {problem || news ? (
          <span
            className={cn(
              "truncate text-xs",
              problem
                ? "text-destructive"
                : // On a phone, the name needs the room.
                  "hidden text-muted-foreground sm:inline"
            )}
          >
            {problem ?? news}
          </span>
        ) : null}
        {/* The states of a machine that is away are old. */}
        {online ? <AgentStatusCounts counts={agentCounts(machine)} /> : null}
        <ChevronRightIcon className="text-muted-foreground" />
      </span>
    </CommandItem>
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

type MachineViewProps = {
  machine: MachineInfo
  /** The version of the hub. */
  hub: string | undefined
  task: MachineTask
  /** Its shell is behind the palette. */
  shown: boolean
  /** The hub has no other machine. */
  only: boolean
  now: number
  forwards: ForwardsList
  forwardsError: string | undefined
  onForwardsChanged: () => void
  searching: boolean
  matches: (text: string) => boolean
  close: () => void
  focusInput: () => void
}

/** One machine: the facts, then all that you can do. */
function MachineView(props: MachineViewProps) {
  const { forwards, searching, matches, close, focusInput, now } = props
  const [renaming, setRenaming] = React.useState(false)
  const [stopping, setStopping] = React.useState("")
  const groups = useMachineActions(props, () => setRenaming(true))
    .map((actions) => actions.filter(({ label }) => matches(label)))
    .filter((actions) => actions.length > 0)
  const ports = forwards.reverse
    .map((row) => ({
      row,
      id: `port:${row.clientId}:${row.port}`,
      text: reverseRowText(row, now),
    }))
    .filter(({ text }) => matches(`stop ${text}`))
  return (
    <>
      {searching ? null : (
        <MachineFacts
          {...props}
          renaming={renaming}
          onRenamed={() => {
            setRenaming(false)
            focusInput()
          }}
        />
      )}
      <CommandEmpty className="text-muted-foreground">
        No actions match your search.
      </CommandEmpty>
      {groups.map((actions, index) => (
        <CommandGroup
          key={actions[0]?.id}
          className={cn((index > 0 || !searching) && "border-t")}
        >
          {actions.map((action) => (
            <CommandItem
              key={action.id}
              value={action.id}
              data-machine-action={action.id}
              data-checked={action.checked}
              aria-checked={action.checked}
              className={cn(
                action.checked === undefined ? PLAIN_ROW_CLASS : ROW_CLASS,
                action.destructive &&
                  "text-destructive data-selected:bg-destructive/10 data-selected:text-destructive"
              )}
              onSelect={() => {
                if (action.closes) close()
                action.run()
              }}
            >
              {action.label}
            </CommandItem>
          ))}
        </CommandGroup>
      ))}
      {ports.length > 0 ? (
        <CommandGroup heading="Forwarded ports" className="border-t">
          {ports.map(({ row, id, text }) => (
            <CommandItem
              key={id}
              value={id}
              disabled={stopping === id}
              className={PLAIN_ROW_CLASS}
              onSelect={() => {
                setStopping(id)
                void stopForward(row.clientId, row.port)
                  .catch((error: unknown) => toast.error(errorText(error)))
                  .finally(() => {
                    setStopping("")
                    props.onForwardsChanged()
                  })
              }}
            >
              <span className="min-w-0 break-words tabular-nums">{text}</span>
              <span className="ml-auto shrink-0 text-muted-foreground">
                Stop
              </span>
            </CommandItem>
          ))}
        </CommandGroup>
      ) : null}
    </>
  )
}

/** What the machine can do now, in groups. What it cannot do is not there. */
function useMachineActions(
  { machine, task, shown, only }: MachineViewProps,
  onRename: () => void
): Array<Array<Action>> {
  const queryClient = useQueryClient()
  const pages = useWindowPages()
  const { hidden } = useMachineSidebarPrefs()
  const { id } = machine
  const local = id === LOCAL_MACHINE_ID
  const online = machine.state === "online"
  // The dialogs of the shown machine come above a page of the window.
  const inShell = (action: MachineAction) => () =>
    shown ? queueMachineAction(id, action) : openMachine(id, { action })
  const has = (action: string) => task.actions.some((one) => one.id === action)
  const oldForward =
    !local && online && !machine.features?.includes("preview-reverse")
  const forward = machine.localhostForward
  const inSidebar = !hidden.includes(id)
  return [
    [
      ...task.actions,
      // The shown machine is on the screen, or behind a page of the window.
      ...(shown && !pages.current()
        ? []
        : [
            {
              id: "open",
              label: online ? "Open" : "Open, read-only",
              closes: true,
              run: () => (shown ? pages.close() : openMachine(id)),
            },
          ]),
      ...(online
        ? [
            {
              id: "new-agent",
              label: "New agent",
              closes: true,
              run: inShell({ type: "new-agent" }),
            },
            {
              id: "add-project",
              label: "Add project…",
              closes: true,
              run: inShell({ type: "add-project" }),
            },
          ]
        : []),
    ],
    [
      ...(online
        ? [
            {
              id: "settings",
              label: "Settings…",
              closes: true,
              run: inShell({ type: "open-settings" }),
            },
          ]
        : []),
      { id: "rename", label: "Rename…", run: onRename },
      // The machine that shows is always in the sidebar.
      ...(only || shown
        ? []
        : [
            {
              id: "sidebar",
              label: "Show in the sidebar",
              checked: inSidebar,
              run: () => setMachineHidden(id, inSidebar),
            },
          ]),
      ...(forward === undefined
        ? []
        : [
            {
              id: "localhost",
              label: `Open dev servers at localhost on ${machine.label}${oldForward ? " (update Smith first)" : ""}`,
              checked: forward,
              run: () => setLocalhostForward(id, !forward),
            },
          ]),
    ],
    [
      ...(local || !machine.enabled || has("repair")
        ? []
        : [
            {
              id: "repair",
              label: "Repair…",
              closes: true,
              run: () => openRepairMachine(id),
            },
          ]),
      ...(local
        ? []
        : [
            {
              id: "copy-target",
              label: "Copy SSH target",
              run: () => copySshTarget(machine),
            },
            {
              id: "copy-link",
              label: "Copy link",
              run: () => copyMachineLink(machine),
            },
          ]),
      ...(online &&
      !has("restart") &&
      machine.features?.includes(SERVER_RESTART_FEATURE)
        ? [
            {
              id: "restart",
              label: "Restart Smith",
              run: () => void restartServer({ machineId: id, queryClient }),
            },
          ]
        : []),
    ],
    local
      ? []
      : [
          ...(machine.enabled
            ? [
                {
                  id: "disable",
                  label: "Disable",
                  run: () => void machineAction(id, "disable"),
                },
              ]
            : []),
          {
            id: "remove",
            label: "Remove…",
            closes: true,
            destructive: true,
            run: () =>
              emitSmithEvent("smith:remove-machine", { machineId: id }),
          },
        ],
  ]
}

/** The name, the state, the facts, and the full text of a problem. */
function MachineFacts({
  machine,
  hub,
  task: { progress },
  now,
  forwards,
  forwardsError,
  renaming,
  onRenamed,
}: MachineViewProps & { renaming: boolean; onRenamed: () => void }) {
  const { data, isLoading } = useSystemResources(
    machine,
    MACHINE_RESOURCES_MS,
    (resources) => resources
  )
  const online = machine.state === "online"
  const version = machineVersion(machine)
  const facts = [
    machine.id === LOCAL_MACHINE_ID ? "" : `ssh ${machine.target}`,
    machine.dataDir ? `data in ${machine.dataDir}` : "",
    data ? `${data.system}, ${data.arch}` : "",
    version ? `Smith ${version}` : "",
    online && data ? `up ${durationText(data.uptime * 1000)}` : "",
  ].filter(Boolean)
  const state = progress ? "" : stateText(machine, now)
  return (
    <div data-machine-facts className="flex flex-col gap-1 p-3 pt-2 text-sm">
      <div className="flex h-7 min-w-0 items-center gap-2">
        <Dot machine={machine} />
        {renaming ? (
          // Its keys are not for the list.
          <span
            className="flex min-w-0 flex-1"
            onKeyDown={(event) => event.stopPropagation()}
          >
            <MachineLabelField
              machine={machine}
              onDone={onRenamed}
              className="h-7 text-base md:text-sm"
            />
          </span>
        ) : (
          <span className="min-w-0 truncate font-medium">{machine.label}</span>
        )}
        {state && !renaming ? (
          <span className="min-w-0 truncate text-muted-foreground">
            {state}
          </span>
        ) : null}
        {progress ? <Progress>{progress}</Progress> : null}
      </div>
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
        {forwards.helper.map((row) => (
          <p key={`${row.port}:${row.remote ?? ""}`} className="tabular-nums">
            {helperRowText(row)} Stop smith forward on its computer to close it.
          </p>
        ))}
        {forwardsError ? (
          <p className="text-destructive">
            Could not load the forwarded ports: {forwardsError}
          </p>
        ) : null}
      </div>
      {progress ? null : <MachineProblem machine={machine} hub={hub} />}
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
            <details onKeyDown={(event) => event.stopPropagation()}>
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
