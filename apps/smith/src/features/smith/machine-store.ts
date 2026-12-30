import * as React from "react"

import type { AgentJob } from "@/lib/smith/api"
import { emitSmithEvent } from "@/features/smith/agent/events"
import { notifyThemesChanged } from "@/features/smith/custom-themes"
import { notifyForwardsChanged } from "@/features/smith/forwarded-ports"
import { firstUiShow, parseUiShowEvent } from "@/features/smith/ui-show"
import { useMachineId } from "@/lib/smith/machine-context"
import {
  MACHINE_FEATURES_STORAGE_KEY,
  safeLocalStorageGetItem,
  safeLocalStorageSetItem,
} from "@/lib/smith/storage"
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
  /** The start of what the agent asks the user. Not from older servers. */
  question?: string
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
  /**
   * While the machine is not online: when the hub lost it. `since` changes
   * with each new try. Not from older hubs.
   */
  downSince?: number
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
  /**
   * What the server can do (`core/server-features.ts`). Absent for a remote
   * machine that did not connect yet, and for the hub's own machine when the
   * hub is older than this list.
   */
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

/** The Git plugin, and the name that tells that a server has the plugin. */
export const GIT_FEATURE = "git"
export const GIT_FEATURE_MARKER = "git-plugin"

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
    if (data.type === "themes") {
      notifyThemesChanged()
      return
    }
    if (data.type !== "machines" || !Array.isArray(data.machines)) return
    snapshot = {
      loaded: true,
      machines: data.machines,
      ...(data.fileError ? { fileError: data.fileError } : {}),
    }
    rememberFeatures()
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

// The last known features of each machine. A page that starts, and a remote
// machine that connects, use them until the hub sends the real ones: a tab
// of a plugin that is off does not flash, and nothing asks for its data.
let lastFeatures: Readonly<Record<string, Array<string>>> = readFeatures()

function readFeatures(): Record<string, Array<string>> {
  try {
    const stored = JSON.parse(
      safeLocalStorageGetItem(MACHINE_FEATURES_STORAGE_KEY) ?? "null"
    ) as unknown
    if (!stored || typeof stored !== "object") return {}
    return Object.fromEntries(
      Object.entries(stored).filter(
        (entry): entry is [string, Array<string>] =>
          Array.isArray(entry[1]) &&
          entry[1].every((feature) => typeof feature === "string")
      )
    )
  } catch {
    return {}
  }
}

function rememberFeatures() {
  const next = Object.fromEntries(
    snapshot.machines.flatMap((machine) => {
      const features = featuresOf(snapshot, lastFeatures, machine.id)
      return features ? [[machine.id, features] as const] : []
    })
  )
  const text = JSON.stringify(next)
  if (text === JSON.stringify(lastFeatures)) return
  lastFeatures = next
  safeLocalStorageSetItem(MACHINE_FEATURES_STORAGE_KEY, text)
}

/**
 * The features of a machine, or undefined when nobody knows them. A hub that
 * lists its own machine without features is older than this client: what
 * this page remembers of it is then from another version.
 */
export function featuresOf(
  { loaded, machines }: Pick<MachinesSnapshot, "loaded" | "machines">,
  last: Readonly<Record<string, Array<string>>>,
  machineId: string
) {
  const machine = machines.find((entry) => entry.id === machineId)
  if (machine?.features) return machine.features
  return loaded && !isRemoteMachine(machineId) ? undefined : last[machineId]
}

/**
 * Whether a server has a feature. The client of a hub can be newer or older
 * than the server, and a server names only the plugins that are on.
 *
 * `marker` is for a view that Smith had before it was a plugin: each server
 * that has the plugin names the marker, also while the plugin is off. A
 * server without the marker is older, so it has the view.
 */
export function hasServerFeature(
  features: ReadonlyArray<string> | undefined,
  feature: string | undefined,
  marker?: string
) {
  return (
    !feature ||
    !features ||
    features.includes(feature) ||
    (marker !== undefined && !features.includes(marker))
  )
}

/** A function that tells whether the server of the page has a feature. */
export function useMachineFeatureCheck() {
  const machinesSnapshot = useMachines()
  const features = featuresOf(machinesSnapshot, lastFeatures, useMachineId())
  return (feature: string | undefined, marker?: string) =>
    hasServerFeature(features, feature, marker)
}

/**
 * Whether the server of the page has a feature: the client hides the
 * controls of features that an older server, or a server without the plugin,
 * does not have.
 */
export function useMachineFeature(feature: string, marker?: string) {
  return useMachineFeatureCheck()(feature, marker)
}

/** Whether the Git plugin of the machine is on (`plugins/git.tsx`). */
export function useGitAvailable() {
  return useMachineFeature(GIT_FEATURE, GIT_FEATURE_MARKER)
}

/** The viewer context of this browser; the same on every machine. */
export function viewerContextIdForSummaries() {
  try {
    return window.localStorage.getItem("smith-context-id") ?? ""
  } catch {
    return ""
  }
}
