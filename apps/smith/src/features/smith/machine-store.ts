import * as React from "react"

import type { AgentJob } from "@/lib/smith/api"
import { emitSmithEvent } from "@/features/smith/agent/events"
import { notifyThemesChanged } from "@/features/smith/custom-themes"
import { notifyForwardsChanged } from "@/features/smith/forwarded-ports"
import { firstUiShow, parseUiShowEvent } from "@/features/smith/ui-show"
import { useMachineId } from "@/lib/smith/machine-context"
import { NO_PROJECT_FEATURE } from "@/lib/smith/no-project"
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

export type MachineState =
  | "connecting"
  | "online"
  | "offline"
  | "attention"
  | "disabled"

export type MachineAgentSummary = {
  id: string
  family?: string
  title: string
  cwd: string
  project: string
  main?: boolean
  busy: boolean
  needsInput: boolean
  question?: string
  waiting?: string
  jobs?: Array<AgentJob>
  unread?: boolean
  unreadBy?: Array<string>
  parent?: string
  lastMessageAt?: number
  lastUserMessageAt?: number
  worktreeBranch?: string
  lastMessagePreview?: string
  turnStartedAt?: number
}

export type MachineInfo = {
  id: string
  label: string
  defaultLabel?: string
  target: string
  dataDir: string | null
  enabled: boolean
  state: MachineState
  since: number
  downSince?: number
  problem?: {
    kind: "auth" | "stopped" | "update" | "setup" | "error"
    reason?: "tailscale-check" | (string & {})
    message: string
    detail?: string
    url?: string
  }
  retryAt?: number
  version?: string
  features?: Array<string>
  summary?: {
    hostname: string
    version: string
    projects: Array<string>
    agents: Array<MachineAgentSummary>
  }
  update?: MachineUpdateStatus
  localhostForward?: boolean
}

export type MachineUpdateStatus = {
  state: "updating" | "done" | "failed"
  step?: "publishing" | "installing" | "restarting" | "reconnecting"
  from?: string
  target?: string
  version?: string
  via?: "route" | "ssh"
  message?: string
  reason?: "tailscale-check" | (string & {})
  url?: string
  startedAt: number
  endedAt?: number
}

type MachinesSnapshot = {
  loaded: boolean
  machines: Array<MachineInfo>
  fileError?: string
}

export const GIT_FEATURE = "git"
export const GIT_FEATURE_MARKER = "git-plugin"
const MAIN_AGENT_FEATURE = "main-agent"

const REPOSITORY_FEATURES = new Set([GIT_FEATURE, "github-issues"])

export const NoProjectContext = React.createContext(false)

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
    if (data.type === "agent_message") {
      const { machineId, from, to, text } = data as Record<string, unknown>
      if ([machineId, from, to, text].every((part) => typeof part === "string"))
        emitSmithEvent("smith:agent-message", {
          machineId: String(machineId),
          from: String(from),
          to: String(to),
          text: String(text),
        })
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

export function useActiveMachine() {
  const { machines } = useMachines()
  const machineId = useMachineId()
  return machines.find((machine) => machine.id === machineId)
}

export function useMachineReadOnly() {
  const { loaded, machines } = useMachines()
  const machineId = useMachineId()
  if (!isRemoteMachine(machineId) || !loaded) return false
  const machine = machines.find((entry) => entry.id === machineId)
  return machine?.state !== "online"
}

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

export function featuresOf(
  { loaded, machines }: Pick<MachinesSnapshot, "loaded" | "machines">,
  last: Readonly<Record<string, Array<string>>>,
  machineId: string
) {
  const machine = machines.find((entry) => entry.id === machineId)
  if (machine?.features) return machine.features
  return loaded && !isRemoteMachine(machineId) ? undefined : last[machineId]
}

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

export function useMachineFeatureCheck(
  hasNoProject = React.use(NoProjectContext)
) {
  const machinesSnapshot = useMachines()
  const features = featuresOf(machinesSnapshot, lastFeatures, useMachineId())
  return (feature: string | undefined, marker?: string) =>
    !(hasNoProject && feature && REPOSITORY_FEATURES.has(feature)) &&
    hasServerFeature(features, feature, marker)
}

export function useMachineFeature(feature: string, marker?: string) {
  return useMachineFeatureCheck()(feature, marker)
}

export function useOffersMainAgent() {
  return Boolean(
    featuresOf(useMachines(), lastFeatures, useMachineId())?.includes(
      MAIN_AGENT_FEATURE
    )
  )
}

export function offersNoProject(
  features: ReadonlyArray<string> | undefined,
  machineId: string
) {
  return features
    ? features.includes(NO_PROJECT_FEATURE)
    : !isRemoteMachine(machineId)
}

export function useOffersNoProject() {
  const machineId = useMachineId()
  return offersNoProject(
    featuresOf(useMachines(), lastFeatures, machineId),
    machineId
  )
}

export function useGitAvailable() {
  return useMachineFeature(GIT_FEATURE, GIT_FEATURE_MARKER)
}

export function viewerContextIdForSummaries() {
  try {
    return window.localStorage.getItem("smith-context-id") ?? ""
  } catch {
    return ""
  }
}
