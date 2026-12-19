import * as React from "react"

import type { AgentJob } from "@/lib/smith/api"
import { emitSmithEvent } from "@/features/smith/agent/events"
import { notifyForwardsChanged } from "@/features/smith/forwarded-ports"
import { firstUiShow, parseUiShowEvent } from "@/features/smith/ui-show"
import { useMachineId } from "@/lib/smith/machine-context"
import {
  hubUrl,
  isRemoteMachine,
  setMachineOfflineLabels,
} from "@/lib/smith/machine"
import {
  checkServerConnection,
  markServerOnline,
  markServerRestarting,
  onServerReconnect,
  SERVER_RESTARTING_EVENT,
} from "@/lib/smith/server-connection"

/**
 * The machines of the hub: the local runtime and the SSH machines. The hub
 * sends their states and agent summaries on `/api/machines/events`. The
 * page shows one machine at a time (see `routes/index.tsx`); the sidebar
 * shows the other machines from their summaries.
 */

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
  /** What an idle agent waits on: timers, watches, or jobs. */
  waiting?: string
  /** The agent's jobs that the sidebar shows as dots. */
  jobs?: Array<AgentJob>
  /** Nobody has read the last turn yet. The same for all clients. */
  unread?: boolean
  /** Servers before global read state: the viewer contexts that did not see it. */
  unreadBy?: Array<string>
  parent?: string
  lastMessageAt?: number
  lastUserMessageAt?: number
  /** The git branch of the agent's own worktree. */
  worktreeBranch?: string
  lastMessagePreview?: string
  /** While the agent works: when its current turn started. */
  turnStartedAt?: number
}

export type MachineInfo = {
  id: string
  label: string
  /**
   * The hub's own machine: its label without a custom one (the computer
   * name). An empty rename goes back to it.
   */
  defaultLabel?: string
  target: string
  dataDir: string | null
  enabled: boolean
  state: MachineState
  since: number
  problem?: {
    kind: "auth" | "stopped" | "update" | "setup" | "error"
    /**
     * A more exact cause: `tailscale-check` (with `kind: "auth"`) when SSH
     * waits for a Tailscale SSH check. Then `url` approves it.
     */
    reason?: "tailscale-check" | (string & {})
    message: string
    detail?: string
    url?: string
  }
  retryAt?: number
  version?: string
  /** The features of the remote server, from its manifest. */
  features?: Array<string>
  summary?: {
    hostname: string
    version: string
    projects: Array<string>
    agents: Array<MachineAgentSummary>
  }
  /** The last update from the hub (`POST /api/machines/update`). */
  update?: MachineUpdateStatus
  /**
   * "Open dev servers at localhost on this computer" (on by default). Absent
   * from a hub without the setting.
   */
  localhostForward?: boolean
}

export type MachineUpdateStatus = {
  state: "updating" | "done" | "failed"
  step?: "publishing" | "installing" | "restarting" | "reconnecting"
  from?: string
  target?: string
  version?: string
  via?: "route" | "ssh"
  /** What happened, or the error. */
  message?: string
  /** `tailscale-check`: SSH waited for a Tailscale SSH check. */
  reason?: "tailscale-check" | (string & {})
  /** A URL to open, for example the approval of a Tailscale SSH check. */
  url?: string
  startedAt: number
  endedAt?: number
}

type MachinesSnapshot = {
  loaded: boolean
  machines: Array<MachineInfo>
  fileError?: string
}

let snapshot: MachinesSnapshot = { loaded: false, machines: [] }
const listeners = new Set<() => void>()
let source: EventSource | undefined

function connect() {
  if (source || typeof EventSource === "undefined") return
  const current = new EventSource(hubUrl("/api/machines/events"))
  source = current
  current.onopen = () => markServerOnline()
  current.onerror = () => {
    checkServerConnection()
    // The browser does not reconnect after an error status, such as a 502
    // from a proxy. Open a new stream when the server answers again.
    if (current.readyState === EventSource.CLOSED && source === current) {
      source = undefined
    }
  }
  current.onmessage = (event: MessageEvent<string>) => {
    let data: { type?: string } & Partial<MachinesSnapshot>
    try {
      data = JSON.parse(event.data) as typeof data
    } catch {
      return
    }
    if (data.type === SERVER_RESTARTING_EVENT) {
      markServerRestarting()
      return
    }
    if (data.type === "ui_show") {
      const show = parseUiShowEvent(data)
      if (show && firstUiShow(show.id)) {
        const { type: _type, ...detail } = show
        emitSmithEvent("smith:ui-show", detail)
      }
      return
    }
    if (data.type === "preview_forwards") {
      notifyForwardsChanged()
      return
    }
    if (data.type !== "machines" || !Array.isArray(data.machines)) return
    snapshot = {
      loaded: true,
      machines: data.machines,
      ...(data.fileError ? { fileError: data.fileError } : {}),
    }
    syncMachineOffline()
    for (const listener of listeners) listener()
  }
}

/** Tell `lib/smith/machine.ts` which remote machines are not online. */
function syncMachineOffline() {
  const labels = new Map<string, string>()
  for (const machine of snapshot.machines) {
    if (isRemoteMachine(machine.id) && machine.state !== "online")
      labels.set(machine.id, machine.label || "This machine")
  }
  setMachineOfflineLabels(labels)
}

onServerReconnect(() => {
  if (listeners.size > 0) connect()
})

function subscribe(listener: () => void) {
  connect()
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** The machines now, outside React. */
export function currentMachines() {
  return snapshot.machines
}

export function useMachines() {
  return React.useSyncExternalStore(
    subscribe,
    () => snapshot,
    () => snapshot
  )
}

/** The machine of this subtree; undefined until the list loads. */
export function useActiveMachine() {
  const { machines } = useMachines()
  const machineId = useMachineId()
  return machines.find((machine) => machine.id === machineId)
}

/**
 * The machine of the page is not online. The page shows its last state and
 * turns off the actions that change it: the composer, git actions, and
 * terminal input.
 */
export function useMachineReadOnly() {
  const { loaded, machines } = useMachines()
  const machineId = useMachineId()
  if (!isRemoteMachine(machineId) || !loaded) return false
  const machine = machines.find((entry) => entry.id === machineId)
  return machine?.state !== "online"
}

/**
 * Whether the server of the page has a feature of its manifest. The local
 * server is the same version as this client. A remote server can be older:
 * the client then hides the controls of features that it does not have.
 */
export function useMachineFeature(feature: string) {
  const { machines } = useMachines()
  const machineId = useMachineId()
  if (!isRemoteMachine(machineId)) return true
  const features = machines.find(
    (machine) => machine.id === machineId
  )?.features
  return !features || features.includes(feature)
}

/** A function that tells whether the server of the page has a feature. */
export function useMachineFeatureCheck() {
  const { machines } = useMachines()
  const machineId = useMachineId()
  const features = isRemoteMachine(machineId)
    ? machines.find((machine) => machine.id === machineId)?.features
    : undefined
  return (feature: string | undefined) =>
    !feature || !features || features.includes(feature)
}

/** Render `children` only when the server of the page has `feature`. */
export function MachineFeatureGate({
  feature,
  children,
}: {
  feature: string | undefined
  children: React.ReactNode
}) {
  const available = useMachineFeature(feature ?? "")
  return !feature || available ? children : null
}

/** The viewer context of this browser; the same on every machine. */
export function viewerContextIdForSummaries() {
  try {
    return window.localStorage.getItem("smith-context-id") ?? ""
  } catch {
    return ""
  }
}
