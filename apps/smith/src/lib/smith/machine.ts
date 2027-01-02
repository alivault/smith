import type { PromptImage } from "@/lib/smith"
import { overviewComposer } from "@/lib/smith/overview-composer"

export const LOCAL_MACHINE_ID = "local"

const MACHINE_ID_PATTERN = /^m_[a-z0-9]{4,32}$/

const HUB_PATHS = [
  "/api/highlight",
  "/api/push/",
  "/api/presence",
  "/api/machines",
  "/api/preview/",
  "/api/browser/extensions",
  "/api/linear/",
  "/api/themes",
]

export function normalizeMachineId(value: string | null | undefined) {
  return value && MACHINE_ID_PATTERN.test(value) ? value : LOCAL_MACHINE_ID
}

export function isRemoteMachine(machineId: string) {
  return machineId !== LOCAL_MACHINE_ID
}

export function isServerPath(path: string) {
  return (
    path.startsWith("/api/") ||
    path === "/events" ||
    path.startsWith("/events?")
  )
}

export function isHubPath(path: string) {
  return HUB_PATHS.some((prefix) => path.startsWith(prefix))
}

export function machineApiUrl(machineId: string, path: string) {
  if (!isServerPath(path)) return path
  const routed =
    machineId === LOCAL_MACHINE_ID || isHubPath(path)
      ? path
      : `/m/${encodeURIComponent(machineId)}${path}`
  return new URL(routed, window.location.origin).toString()
}

export function hubUrl(path: string) {
  if (!isHubPath(path)) {
    throw new Error(`${path} is not hub data. Give the machine of the request.`)
  }
  return path
}

function requestUrl(input: RequestInfo | URL) {
  return typeof input === "string"
    ? new URL(input, window.location.origin)
    : input instanceof URL
      ? input
      : new URL(input.url)
}

export function requestMachineId(input: RequestInfo | URL) {
  const url = requestUrl(input)
  if (url.origin !== window.location.origin) return undefined
  const match = /^\/m\/([^/]+)\//.exec(url.pathname)
  if (match) return decodeURIComponent(match[1]!)
  if (!isServerPath(url.pathname) || isHubPath(url.pathname)) return undefined
  return LOCAL_MACHINE_ID
}

export function isUnaddressedServerPath(input: RequestInfo | URL) {
  if (typeof input !== "string") return false
  return input.startsWith("/") && isServerPath(input) && !isHubPath(input)
}

const offlineLabels = new Map<string, string>()

export function setMachineOfflineLabels(labels: Map<string, string>) {
  offlineLabels.clear()
  for (const [id, label] of labels) offlineLabels.set(id, label)
}

export function machineOfflineLabel(machineId: string) {
  return offlineLabels.get(machineId)
}

function machineOfflineMessage(label: string) {
  return `${label} is offline. Smith sends nothing until it is back.`
}

const offlineMessages = new Set<string>()

export function findMachineOfflineMessage(text: string) {
  for (const label of offlineLabels.values()) {
    const message = machineOfflineMessage(label)
    if (text.includes(message)) return message
  }
  for (const message of offlineMessages) {
    if (text.includes(message)) return message
  }
  return undefined
}

export class MachineOfflineError extends Error {
  constructor(label: string) {
    super(machineOfflineMessage(label))
    offlineMessages.add(this.message)
    this.name = "MachineOfflineError"
  }
}

export function assertMachineWritable(
  input: RequestInfo | URL,
  method: string | undefined
) {
  if (!method || ["GET", "HEAD"].includes(method.toUpperCase())) return
  const machineId = requestMachineId(input)
  if (!machineId) return
  const label = machineOfflineLabel(machineId)
  if (label !== undefined) throw new MachineOfflineError(label)
}

const MACHINE_SCOPED_KEYS = new Set([
  "smith-draft-directory",
  "smith-sidebar-directories",
  "smith-collapsed-directories",
  "smith-pin-order",
  "smith-pinned-sessions",
  "smith-recent-directories",
  "smith-recent-models",
  "smith-terminal-tabs",
  "smith-job-focus-seen",
  "smith-jobs-seen",
  "smith-prompt-drafts",
  "smith-sidebar-state-merged",
  "smith-preview-load-from",
  "smith-right-sidebar-agents",
  "smith-right-sidebar-layouts",
  "smith-right-sidebar-agent-widths",
  "smith-project-tab-shown",
])

export function isMachineScopedStorageKey(key: string) {
  return MACHINE_SCOPED_KEYS.has(key)
}

export function machineStorageKey(machineId: string, key: string) {
  if (machineId === LOCAL_MACHINE_ID || !MACHINE_SCOPED_KEYS.has(key))
    return key
  return `${key}@${machineId}`
}

export function storageKeyMachine(storageKey: string) {
  const at = storageKey.lastIndexOf("@")
  const key = at < 0 ? storageKey : storageKey.slice(0, at)
  if (!MACHINE_SCOPED_KEYS.has(key)) return undefined
  return {
    key,
    machineId: at < 0 ? LOCAL_MACHINE_ID : storageKey.slice(at + 1),
  }
}

export type AgentRef = { machineId: string; agentId: string }

export function agentRefKey(ref: AgentRef) {
  return ref.machineId === LOCAL_MACHINE_ID
    ? ref.agentId
    : `${ref.agentId}@${ref.machineId}`
}

export function sameAgentRef(
  left: AgentRef | undefined,
  right: AgentRef | undefined
) {
  return (
    left?.machineId === right?.machineId && left?.agentId === right?.agentId
  )
}

export function machinePageUrl(machineId: string, agentId?: string) {
  const query = new URLSearchParams()
  if (machineId !== LOCAL_MACHINE_ID) query.set("machine", machineId)
  if (agentId) query.set("agent", agentId)
  const search = query.toString()
  return search ? `/?${search}` : "/"
}

export const WINDOW_VIEWS = ["overview", "projects", "start"] as const

export type WindowView = (typeof WINDOW_VIEWS)[number]

type MachineNavigator = (
  machineId: string,
  agentId?: string,
  options?: { view?: WindowView }
) => void

let machineNavigator: MachineNavigator | undefined

export function setMachineNavigator(navigator: MachineNavigator | undefined) {
  machineNavigator = navigator
}

export type MachineAction =
  | {
      type: "new-agent"
      project?: string
      draft?: { text: string; images: Array<PromptImage> }
    }
  | { type: "insert-prompt"; text: string }
  | { type: "add-project" }
  | { type: "open-overview"; replace?: boolean }
  | { type: "open-projects" }
  | { type: "open-project"; project: string }
  | { type: "open-settings" }
  | { type: "open-commands" }
  | { type: "open-terminal" }
  | { type: "open-job-terminal"; jobId: string }
  | { type: "open-resources" }
  | { type: "open-archived-agents" }

const DRAFT_ACTIONS: ReadonlySet<MachineAction["type"]> = new Set([
  "new-agent",
  "open-overview",
  "open-projects",
  "open-project",
])

const pendingActions = new Map<string, Array<MachineAction>>()
const actionListeners = new Map<string, Set<() => void>>()

export function queueMachineAction(machineId: string, action: MachineAction) {
  const queue = pendingActions.get(machineId) ?? []
  queue.push(action)
  pendingActions.set(machineId, queue)
  for (const listener of actionListeners.get(machineId) ?? []) listener()
}

export function takeMachineActions(machineId: string) {
  const queue = pendingActions.get(machineId) ?? []
  pendingActions.delete(machineId)
  return queue
}

export function hasPendingNewAgentAction(machineId: string) {
  return (pendingActions.get(machineId) ?? []).some(({ type }) =>
    DRAFT_ACTIONS.has(type)
  )
}

export function onMachineAction(machineId: string, listener: () => void) {
  let listeners = actionListeners.get(machineId)
  if (!listeners) {
    listeners = new Set()
    actionListeners.set(machineId, listeners)
  }
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function viewOfAction({
  agentId,
  action,
}: {
  agentId?: string
  action?: MachineAction
}): WindowView | undefined {
  if (agentId) return undefined
  if (action?.type === "open-project") return "start"
  const staysInOverview =
    action?.type === "new-agent" || action?.type === "add-project"
  return staysInOverview && overviewComposer.isOverviewShown()
    ? "overview"
    : undefined
}

export function openMachine(
  machineId: string,
  options: { agentId?: string; action?: MachineAction } = {}
) {
  const view = viewOfAction(options)
  if (options.action) queueMachineAction(machineId, options.action)
  if (machineNavigator) {
    machineNavigator(machineId, options.agentId, view ? { view } : {})
    return
  }
  window.location.assign(machinePageUrl(machineId, options.agentId))
}

export function openAgent(ref: AgentRef) {
  openMachine(ref.machineId, { agentId: ref.agentId })
}
