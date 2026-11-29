/**
 * The machines of the hub (`/api/machines`, `server/src/machines/`): the
 * hub's own computer and the SSH machines that it shows next to it. The
 * list is live (`/api/machines/events`). Each machine has a state, its
 * version, a summary of its agents, and the last update from the hub.
 *
 * The server of a machine (version, restart, self-update) answers on the
 * machine's base URL (`machineBase`), like all other routes.
 */
import {
  createContext,
  createElement,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react"
import * as Haptics from "@/lib/haptics"
import { router } from "expo-router"
import { AppState, type ColorValue } from "react-native"

import { apiGet, apiPost, buildUrl } from "./api"
import { getPrefs, setPrefs, usePrefs } from "./prefs"
import { LOCAL_MACHINE, machineBase, useServer } from "./server"
import { openEventStream } from "./sse"
import { colors } from "@/ui/theme"

export type MachineState =
  | "connecting"
  | "online"
  | "offline"
  | "attention"
  | "disabled"

export type MachineAgentSummary = {
  id: string
  title: string
  cwd: string
  project: string
  busy: boolean
  needsInput: boolean
  waiting?: string
  unread?: boolean
  parent?: string
  lastMessageAt?: number
  lastMessagePreview?: string
}

export type MachineInfo = {
  id: string
  label: string
  target: string
  dataDir: string | null
  enabled: boolean
  state: MachineState
  since: number
  problem?: {
    kind: "auth" | "stopped" | "update" | "setup" | "error"
    message: string
    detail?: string
    url?: string
  }
  retryAt?: number
  version?: string
  features?: string[]
  summary?: {
    hostname: string
    version: string
    projects: string[]
    agents: MachineAgentSummary[]
  }
  update?: {
    state: "updating" | "done" | "failed"
    step?: "publishing" | "installing" | "restarting" | "reconnecting"
    from?: string
    target?: string
    version?: string
    message?: string
    startedAt: number
    endedAt?: number
  }
}

type MachinesSnapshot = { machines?: MachineInfo[]; fileError?: string }

const STATE_LABELS: Record<MachineState, string> = {
  connecting: "Connecting",
  online: "Online",
  offline: "Offline",
  attention: "Needs Attention",
  disabled: "Disabled",
}

export function machineStateLabel(machine: MachineInfo) {
  if (machine.state === "attention" && machine.problem?.kind === "update")
    return "Update Needed"
  if (machine.state === "attention" && machine.problem?.kind === "auth")
    return "Sign-In Needed"
  if (machine.state === "attention" && machine.problem?.kind === "stopped")
    return "Smith Stopped"
  return STATE_LABELS[machine.state]
}

export function machineStateColor(state: MachineState): ColorValue {
  if (state === "online") return colors.green
  if (state === "connecting") return colors.orange
  if (state === "attention") return colors.red
  return colors.tertiaryLabel
}

export function machineVersion(machine: MachineInfo) {
  return machine.version || machine.summary?.version || undefined
}

export const UPDATE_STEPS = {
  publishing: "Waiting for npm…",
  installing: "Installing…",
  restarting: "Restarting…",
  reconnecting: "Reconnecting…",
} as const

/** Semver order, like the server's: negative when `left` is older. */
export function compareVersions(left: string, right: string) {
  const parse = (value: string) => {
    const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+.*)?$/.exec(
      value.trim()
    )
    if (!match) return undefined
    return {
      numbers: match.slice(1, 4).map(Number),
      pre: match[4] ? match[4].split(".") : [],
    }
  }
  const a = parse(left)
  const b = parse(right)
  if (!a || !b) return a ? 1 : b ? -1 : 0
  for (let index = 0; index < 3; index += 1) {
    const diff = a.numbers[index]! - b.numbers[index]!
    if (diff) return Math.sign(diff)
  }
  if (!a.pre.length || !b.pre.length) return b.pre.length - a.pre.length
  for (let index = 0; index < Math.max(a.pre.length, b.pre.length); index++) {
    const x = a.pre[index]
    const y = b.pre[index]
    if (x === undefined) return -1
    if (y === undefined) return 1
    if (x === y) continue
    const xNumber = /^\d+$/.test(x)
    const yNumber = /^\d+$/.test(y)
    if (xNumber && yNumber) return Math.sign(Number(x) - Number(y))
    if (xNumber !== yNumber) return xNumber ? -1 : 1
    return x < y ? -1 : 1
  }
  return 0
}

/**
 * Whether the hub can update the machine to its own version: a remote,
 * enabled machine that is older, or too old to connect (as on the web).
 */
export function canUpdateMachine(machine: MachineInfo, hub?: string) {
  if (machine.id === LOCAL_MACHINE || !machine.enabled || !hub) return false
  if (machine.update?.state === "updating") return false
  if (machine.problem?.kind === "update") return true
  const version = machineVersion(machine)
  return Boolean(version && compareVersions(version, hub) < 0)
}

/** Agent counts of a machine, of the agents in its projects. */
export function machineCounts(machine: MachineInfo) {
  const projects = new Set(machine.summary?.projects ?? [])
  const agents = (machine.summary?.agents ?? []).filter((agent) =>
    projects.has(agent.project || agent.cwd)
  )
  return {
    total: agents.length,
    working: agents.filter((agent) => agent.busy && !agent.needsInput).length,
    waiting: agents.filter((agent) => agent.needsInput).length,
    done: agents.filter(
      (agent) =>
        !agent.busy && !agent.needsInput && !agent.waiting && agent.unread
    ).length,
  }
}

/** "Online · Smith 3.2.2 · this hub", as on the web. */
export function machineStatusText(machine: MachineInfo) {
  const parts = [machineStateLabel(machine)]
  const version = machineVersion(machine)
  if (version) parts.push(`Smith ${version}`)
  if (machine.id === LOCAL_MACHINE) parts.push("this hub")
  return parts.join(" · ")
}

function useMachinesSource() {
  const { hub } = useServer()
  const [machines, setMachines] = useState<MachineInfo[]>([])
  const [fileError, setFileError] = useState<string>()
  const [loaded, setLoaded] = useState(false)

  const apply = useCallback((snapshot: MachinesSnapshot) => {
    if (snapshot.machines) setMachines(snapshot.machines)
    setFileError(snapshot.fileError)
    setLoaded(true)
  }, [])

  useEffect(() => {
    setMachines([])
    setLoaded(false)
    if (!hub) return
    const stream = openEventStream({
      url: () => buildUrl(hub, "/api/machines/events"),
      resume: false,
      onEvent: (data) => {
        const event = data as MachinesSnapshot & { type?: string }
        if (event.type === "machines") apply(event)
      },
    })
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") stream.restart()
    })
    return () => {
      subscription.remove()
      stream.close()
    }
  }, [hub, apply])

  const action = useCallback(
    async (
      id: string,
      name: "retry" | "rename" | "enable" | "disable" | "remove",
      body: Record<string, unknown> = {}
    ) => {
      const result = await apiPost<MachinesSnapshot>(
        hub,
        `/api/machines/${encodeURIComponent(id)}/${name}`,
        body
      )
      apply(result)
    },
    [hub, apply]
  )

  /** Update Smith on machines to the hub's version; the list shows it. */
  const update = useCallback(
    async (ids: string[]) => {
      const result = await apiPost<
        MachinesSnapshot & {
          plan?: Array<{ label: string; action: string; reason?: string }>
        }
      >(hub, "/api/machines/update", { ids })
      apply(result)
      return (result.plan ?? []).filter((entry) => entry.action === "skip")
    },
    [hub, apply]
  )

  const hubVersion = useMemo(() => {
    const local = machines.find((machine) => machine.id === LOCAL_MACHINE)
    return local ? machineVersion(local) : undefined
  }, [machines])

  return { machines, fileError, loaded, hubVersion, action, update }
}

type MachinesValue = ReturnType<typeof useMachinesSource>

const MachinesContext = createContext<MachinesValue | undefined>(undefined)

/** One live machine list for all screens. */
export function MachinesProvider({ children }: { children: ReactNode }) {
  const value = useMachinesSource()
  return createElement(MachinesContext.Provider, { value }, children)
}

export function useMachines() {
  const value = useContext(MachinesContext)
  if (!value) throw new Error("useMachines needs a MachinesProvider")
  return value
}

/** The shown machine, when the hub lists it. */
/** The machines in the order of the user; new machines in hub order last. */
export function orderMachines(machines: MachineInfo[], order: string[]) {
  const rank = (machine: MachineInfo, index: number) => {
    const position = order.indexOf(machine.id)
    return position < 0 ? order.length + index : position
  }
  return machines
    .map((machine, index) => ({ machine, rank: rank(machine, index) }))
    .sort((left, right) => left.rank - right.rank)
    .map((entry) => entry.machine)
}

export function setMachineHidden(id: string, hidden: boolean) {
  const rest = getPrefs().hiddenMachines.filter((entry) => entry !== id)
  setPrefs({ hiddenMachines: hidden ? [...rest, id] : rest })
}

/**
 * The machines of the menus, in the order of the user: `shown` without the
 * hidden machines (the shown machine never hides), and `hidden`.
 */
export function useOrderedMachines() {
  const { machines } = useMachines()
  const { machineId } = useServer()
  const { machineOrder, hiddenMachines } = usePrefs()
  return useMemo(() => {
    const ordered = orderMachines(machines, machineOrder)
    const isHidden = (machine: MachineInfo) =>
      machine.id !== machineId && hiddenMachines.includes(machine.id)
    return {
      all: ordered,
      shown: ordered.filter((machine) => !isHidden(machine)),
      hidden: ordered.filter(isHidden),
      isHidden,
    }
  }, [machines, machineOrder, hiddenMachines, machineId])
}

export function useCurrentMachine() {
  const { machineId } = useServer()
  const { machines, loaded } = useMachines()
  return {
    machine: machines.find((entry) => entry.id === machineId),
    machineId,
    loaded,
    /** The hub has other machines than its own. */
    multiple: machines.length > 1,
  }
}

/** Show the agents of a machine: the list, with the machine's agents. */
export function useOpenMachine() {
  const { setMachine } = useServer()
  return useCallback(
    (id: string) => {
      void Haptics.selectionAsync()
      void setMachine(id)
      router.dismissTo("/agents")
    },
    [setMachine]
  )
}

// The server of a machine: health, restart, and self-update.

export type ServerHealth = {
  ok: true
  version: string
  pid?: number
  startedAt?: string
  /** Not set when the server cannot restart itself. */
  restart?: object
  update?: { available: boolean; version?: string }
  release?: {
    available: boolean
    installing: boolean
    canInstall?: boolean
    latest?: string
  }
}

export type UpdateStatus = {
  current: string
  installed: string
  channel: "stable" | "preview"
  check: boolean
  install: "npm" | "source" | "other"
  latest?: string
  available: boolean
  command?: string
  checkedAt?: string
  checking: boolean
  installing: boolean
  error?: string
}

export function serverApi(hub: string, machineId: string) {
  const base = machineBase(hub, machineId)
  const health = () =>
    apiGet<ServerHealth>(base, "/api/system/health", undefined, 8_000)
  /** Wait until a new server process answers; its health, or undefined. */
  const waitForNew = async (before: ServerHealth) => {
    const deadline = Date.now() + 2 * 60_000
    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 1000))
      try {
        const after = await health()
        if (after.pid !== before.pid || after.startedAt !== before.startedAt)
          return after
      } catch {
        // The server is down for the restart.
      }
    }
    return undefined
  }
  return {
    health,
    updateStatus: () => apiGet<UpdateStatus>(base, "/api/system/update"),
    check: () => apiPost<UpdateStatus>(base, "/api/system/update/check"),
    settings: (change: Partial<Pick<UpdateStatus, "channel" | "check">>) =>
      apiPost<UpdateStatus>(base, "/api/system/update/settings", change),
    install: () => apiPost<UpdateStatus>(base, "/api/system/update/install"),
    /** Restart at once and wait for the new server. */
    restart: async () => {
      const before = await health()
      // An older server waits for active turns without `now`.
      await apiPost(base, "/api/system/restart", { now: true })
      return { before, after: await waitForNew(before) }
    },
  }
}

export function releaseNotesUrl(version: string) {
  return `https://github.com/alivault/smith/releases/tag/v${version}`
}
