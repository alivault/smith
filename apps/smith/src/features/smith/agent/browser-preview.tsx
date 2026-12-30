import * as React from "react"
import {
  ArrowLeftIcon,
  ArrowLeftRightIcon,
  ArrowRightIcon,
  ChevronDownIcon,
  CopyIcon,
  EllipsisIcon,
  ExternalLinkIcon,
  GlobeIcon,
  LaptopIcon,
  MonitorIcon,
  RotateCwIcon,
  RotateCwSquareIcon,
  RulerDimensionLineIcon,
  ServerIcon,
  SmartphoneIcon,
  TabletIcon,
  UnplugIcon,
} from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { TitleTooltip } from "@/components/ui/tooltip"
import { buildRequestUrl, fetchJson } from "@/features/smith/app-shell-utils"
import {
  emitSmithEvent,
  type SmithEventMap,
} from "@/features/smith/agent/events"
import {
  addPreviewServer,
  parsePreviewServers,
  shouldSwitchPreview,
  updatePreviewServers,
  type PreviewAddress,
  type PreviewServer,
} from "@/features/smith/agent/preview-servers"
import {
  canChooseLoadFrom,
  canReach,
  devServerUrl,
  isLoopbackHost,
  localhostUrl,
  parseLoadFrom,
  PREVIEW_LOAD_FROM_STORAGE_KEY,
  remoteLoadLabel,
  usesLocalhost,
  type PreviewLoadFrom,
} from "@/features/smith/agent/preview-origin"
import {
  checkForwardHelper,
  forwardCommand,
  forwardedUrl,
  forwardHelperState,
  helperTabUrl,
  helperUrl,
  useForwardHelper,
  wantsForwardHelper,
} from "@/features/smith/agent/forward-helper"
import {
  acceptsFrameMessage,
  clearHubListenerChoice,
  clientIsMachine,
  clientTabUrl,
  fetchPreviewClient,
  forwardsToClient,
  framesFromClient,
  forwardToClient,
  preferHubListener,
  prefersHubListener,
  previewClientAnswer,
  tabRoute,
  type PreviewClient,
} from "@/features/smith/agent/preview-client"
import {
  BROWSER_ADDRESS_CLASS,
  BROWSER_TOOLBAR_CLASS,
  MEDIUM_UP_CLASS,
  NARROW_UP_CLASS,
  tierBelow,
  useFittedAddress,
  useToolbarTier,
  WIDE_ONLY_CLASS,
} from "@/features/smith/agent/browser-toolbar"
import { previewTunnelChip } from "@/features/smith/agent/preview-tunnel-chip"
import { stopForward } from "@/features/smith/forwarded-ports"
import { openAddMachine } from "@/features/smith/machine-setup-dialog"
import { errorText } from "@/features/smith/agent/shared"
import { useMachineReadOnly, useMachines } from "@/features/smith/machine-store"
import { copyTextToClipboard } from "@/lib/clipboard"
import { toast } from "@/lib/smith/toast"
import { useMachineId } from "@/lib/smith/machine-context"
import { hubUrl } from "@/lib/smith/machine"
import { cn } from "@/lib/utils"
import {
  machineLocalStorageGetItem,
  machineLocalStorageSetItem,
  safeLocalStorageGetItem,
  safeLocalStorageSetItem,
} from "@/lib/smith/storage"

export type BrowserMode = "preview" | "agent"

export function parsePreviewAddress(text: string) {
  const value = text.trim()
  if (!value) return undefined
  if (/^\d{1,5}$/.test(value)) {
    const port = Number(value)
    return port > 0 && port < 65536 ? { port, path: "/" } : undefined
  }
  let url: URL
  try {
    url = new URL(
      /^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : `http://${value}`
    )
  } catch {
    return undefined
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return undefined
  if (!isLoopbackHost(url.hostname)) return undefined
  const port = Number(url.port || (url.protocol === "https:" ? 443 : 80))
  return { port, path: `${url.pathname}${url.search}${url.hash}` }
}

function formatAddress({ port, path }: { port: number; path: string }) {
  return `localhost:${port}${path === "/" ? "" : path}`
}

const STORAGE_EVENT = "smith:preview-storage"

function subscribeStorage(
  storageKey: string | undefined,
  listener: () => void
) {
  const onStorage = (event: Event) => {
    if (
      storageKey !== undefined &&
      event instanceof StorageEvent &&
      event.key !== storageKey
    )
      return
    listener()
  }
  window.addEventListener("storage", onStorage)
  window.addEventListener(STORAGE_EVENT, onStorage)
  return () => {
    window.removeEventListener("storage", onStorage)
    window.removeEventListener(STORAGE_EVENT, onStorage)
  }
}

function useStoredValue(key: string) {
  return React.useSyncExternalStore(
    (listener) => subscribeStorage(key, listener),
    () => safeLocalStorageGetItem(key) ?? "",
    () => ""
  )
}

function readLoadFrom(machineId: string) {
  return parseLoadFrom(
    machineLocalStorageGetItem(machineId, PREVIEW_LOAD_FROM_STORAGE_KEY)
  )
}

function useLoadFrom(machineId: string): PreviewLoadFrom {
  const stored = React.useSyncExternalStore(
    (listener) => subscribeStorage(undefined, listener),
    () =>
      machineLocalStorageGetItem(machineId, PREVIEW_LOAD_FROM_STORAGE_KEY) ??
      "",
    () => ""
  )
  return parseLoadFrom(stored)
}

function setLoadFrom(machineId: string, value: PreviewLoadFrom) {
  machineLocalStorageSetItem(machineId, PREVIEW_LOAD_FROM_STORAGE_KEY, value)
  window.dispatchEvent(new Event(STORAGE_EVENT))
}

let localhostBlocked = false

export function fetchSameDevice() {
  return fetchPreviewClient().then((client) => client.sameDevice)
}

function usePreviewClient() {
  const [client, setClient] = React.useState<PreviewClient | undefined>(
    previewClientAnswer
  )
  React.useEffect(() => {
    let current = true
    void fetchPreviewClient().then((value) => {
      if (current) setClient(value)
    })
    return () => {
      current = false
    }
  }, [])
  return client
}

export function navigateTab(tab: Window | null, url: string) {
  if (tab) {
    tab.location.href = url
    tab.opener = null
  } else window.open(url, "_blank", "noopener,noreferrer")
}

function clientForwardError(
  client: PreviewClient | undefined,
  port: number,
  error: unknown
) {
  return `Could not open port ${port} at localhost on ${client?.machineLabel ?? "this computer"}: ${errorText(error)}`
}

const reachedHosts = new Set<string>()

async function canReachHost(url: URL) {
  const host = `${url.protocol}//${url.hostname}`
  if (reachedHosts.has(host)) return true
  const reached = await canReach(url.origin)
  if (reached) reachedHosts.add(host)
  return reached
}

async function loadsFromLocalhost(machineId: string) {
  const pageHostname = window.location.hostname
  const loadFrom = readLoadFrom(machineId)
  const needsAnswer =
    canChooseLoadFrom(machineId, pageHostname) && loadFrom === "auto"
  return usesLocalhost({
    machineId,
    pageHostname,
    loadFrom,
    sameDevice: needsAnswer ? await fetchSameDevice() : undefined,
    localhostBlocked,
  })
}

function storeValue(key: string, value: string) {
  safeLocalStorageSetItem(key, value)
  window.dispatchEvent(new Event(STORAGE_EVENT))
}

function previewAddressKey(machineId: string, cwd: string) {
  return `smith-preview-address:${machineId}:${cwd}`
}

function previewAddressByUserKey(machineId: string, cwd: string) {
  return `smith-preview-address-by-user:${machineId}:${cwd}`
}

function previewServersKey(machineId: string, cwd: string) {
  return `smith-preview-servers:${machineId}:${cwd}`
}

function previewViewportKey(machineId: string, cwd: string) {
  return `smith-preview-viewport:${machineId}:${cwd}`
}

function browserModeKey(machineId: string) {
  return `smith-browser-mode:${machineId}`
}

function setPreviewAddress(
  machineId: string,
  cwd: string,
  address: PreviewAddress,
  byUser: boolean
) {
  storeValue(previewAddressKey(machineId, cwd), formatAddress(address))
  storeValue(previewAddressByUserKey(machineId, cwd), byUser ? "1" : "")
}

function rememberPreviewServer(
  machineId: string,
  cwd: string,
  server: PreviewAddress & { label?: string }
) {
  const key = previewServersKey(machineId, cwd)
  const list = parsePreviewServers(safeLocalStorageGetItem(key) ?? "")
  storeValue(key, JSON.stringify(addPreviewServer(list, server, Date.now())))
}

export async function fetchListeningPorts(
  machineId: string,
  ports: readonly number[]
) {
  if (ports.length === 0) return []
  const response = await fetchJson<{ ok: boolean; listening?: number[] }>(
    buildRequestUrl("/api/listening-ports", {
      machineId,
      contextId: "default",
      searchParams: { ports: ports.join(",") },
    })
  )
  return Array.isArray(response.listening) ? response.listening : []
}

const previewDecisions = new Map<string, Promise<void>>()

export function showPreview(detail: SmithEventMap["smith:preview-available"]) {
  const { machineId, cwd } = detail
  rememberPreviewServer(machineId, cwd, detail)
  const project = previewAddressKey(machineId, cwd)
  const decide = async () => {
    const stored = parsePreviewAddress(safeLocalStorageGetItem(project) ?? "")
    const switches = await shouldSwitchPreview({
      stored,
      incoming: detail,
      open: detail.open,
      storedByUser:
        safeLocalStorageGetItem(previewAddressByUserKey(machineId, cwd)) ===
        "1",
      isListening: async (port) =>
        (await fetchListeningPorts(machineId, [port])).includes(port),
    })
    if (switches)
      setPreviewAddress(machineId, cwd, detail, Boolean(detail.open))
    emitSmithEvent("smith:preview-available", detail)
  }
  const next = (previewDecisions.get(project) ?? Promise.resolve())
    .then(decide)
    .catch(() => undefined)
  previewDecisions.set(project, next)
  void next.finally(() => {
    if (previewDecisions.get(project) === next) previewDecisions.delete(project)
  })
}

function usePreviewServers(machineId: string, cwd: string) {
  const stored = useStoredValue(previewServersKey(machineId, cwd))
  return React.useMemo(() => parsePreviewServers(stored), [stored])
}

const PREVIEW_SERVER_CHECK_MS = 15_000

async function refreshPreviewServers(machineId: string, cwd: string) {
  const key = previewServersKey(machineId, cwd)
  const before = parsePreviewServers(safeLocalStorageGetItem(key) ?? "")
  if (before.length === 0) return
  const listening = await fetchListeningPorts(
    machineId,
    before.map((server) => server.port)
  )
  const current = parsePreviewServers(safeLocalStorageGetItem(key) ?? "")
  const next = updatePreviewServers(current, listening, Date.now())
  if (JSON.stringify(next) !== JSON.stringify(current))
    storeValue(key, JSON.stringify(next))
}

function previewServerLabel(server: PreviewServer) {
  return server.label || `Port ${server.port}`
}

export async function previewUrl(
  machineId: string,
  address: { port: number; path: string },
  fromLocalhost = false
) {
  const response = await fetchJson<
    | { ok: true; port: number; url?: string; sameDevice?: boolean }
    | { ok: false; error: string }
  >(hubUrl("/api/preview/open"), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      machineId,
      port: address.port,
      ...(fromLocalhost ? { loadFrom: "localhost" } : {}),
    }),
  })
  if (!response.ok) throw new Error(response.error)
  const pageHostname = window.location.hostname
  const origin =
    fromLocalhost && !isLoopbackHost(pageHostname)
      ? `http://localhost:${response.port}`
      : (response.url ??
        `${window.location.protocol}//${pageHostname}:${response.port}`)
  return `${origin}${address.path}`
}

export function directPreviewUrl(
  machineId: string,
  address: { port: number; path: string }
) {
  const loadFrom = readLoadFrom(machineId)
  const client = previewClientAnswer()
  if (!client) return undefined
  const route = tabRoute({
    targetMachineId: machineId,
    pageHostname: window.location.hostname,
    loadFrom,
    client,
  })
  if (route === "localhost") return localhostUrl(address)
  if (route === "helper")
    return helperUrl({
      state: forwardHelperState(),
      machineId,
      address,
      loadFrom,
    })
  return undefined
}

export async function devServerTabUrl(
  machineId: string,
  address: { port: number; path: string }
) {
  const loadFrom = readLoadFrom(machineId)
  const client = await fetchPreviewClient()
  const route = tabRoute({
    targetMachineId: machineId,
    pageHostname: window.location.hostname,
    loadFrom,
    client,
  })
  if (route === "localhost") return localhostUrl(address)
  if (route === "client") {
    try {
      return `${await forwardToClient(machineId, address.port)}${address.path}`
    } catch (error) {
      toast.error(clientForwardError(client, address.port, error))
      return previewUrl(machineId, address)
    }
  }
  if (route === "helper") {
    const forwarded = helperUrl({
      state: await checkForwardHelper(true),
      machineId,
      address,
      loadFrom: loadFrom === "forward" ? "forward" : "auto",
    })
    if (forwarded) return forwarded
  }
  return previewUrl(machineId, address)
}

export function usePreviewAddress(machineId: string, cwd: string) {
  return useStoredValue(previewAddressKey(machineId, cwd))
}

export function useBrowserMode(machineId: string): BrowserMode | undefined {
  const value = useStoredValue(browserModeKey(machineId))
  return value === "preview" || value === "agent" ? value : undefined
}

export function setBrowserMode(machineId: string, mode: BrowserMode) {
  storeValue(browserModeKey(machineId), mode)
}

type OpenedPreview = {
  src: string
  address: string
  port: number
  localhost?: boolean
  forward?: boolean
  client?: boolean
}

const LOCALHOST_BLOCKED_NOTE =
  "localhost is blocked in this browser; using Tailscale"
const LOCALHOST_FAILED_ERROR =
  "This browser does not load localhost in the Preview. Choose Automatic or Tailscale in Load from."
const LOCALHOST_LOAD_CHECK_MS = 8000

const FORWARD_FAILED_ERROR =
  "This browser does not load localhost from smith forward in the Preview. Choose Automatic or Tailscale in Load from."
const FORWARD_LABEL = "This computer (smith forward)"
const CLIENT_FAILED_ERROR =
  "This browser does not load localhost on this computer in the Preview. Choose Automatic or Tailscale in Load from."

function clientLabel(client: PreviewClient | undefined) {
  return `This computer (${client?.machineLabel ?? "localhost"})`
}

const LOAD_FROM_CHOICES: { value: PreviewLoadFrom; label: string }[] = [
  { value: "auto", label: "Automatic" },
  { value: "localhost", label: "This Mac (localhost)" },
  { value: "client", label: "This computer" },
  { value: "forward", label: FORWARD_LABEL },
  { value: "tailscale", label: "Tailscale" },
]

const LOCATION_MESSAGE = "smith-preview-location"
const COMMAND_MESSAGE = "smith-preview-command"

type LocationKind = "load" | "push" | "replace" | "pop"
type PreviewLocation = { href: string; kind: LocationKind }

const LOCATION_KINDS = new Set<unknown>(["load", "push", "replace", "pop"])

export function pageLocation(
  data: unknown,
  origin: string
): PreviewLocation | undefined {
  if (typeof data !== "object" || data === null) return undefined
  const { type, href, kind } = data as Record<string, unknown>
  if (type !== LOCATION_MESSAGE) return undefined
  if (typeof href !== "string" || href.length > 8192) return undefined
  let url: URL
  try {
    url = new URL(href)
  } catch {
    return undefined
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return undefined
  if (url.origin !== origin) return undefined
  return {
    href: url.href,
    kind: LOCATION_KINDS.has(kind) ? (kind as LocationKind) : "push",
  }
}

type FrameHistory = { key: string; entries: string[]; index: number }

const EMPTY_HISTORY: FrameHistory = { key: "", entries: [], index: -1 }

function nextFrameHistory(
  history: FrameHistory,
  { href, kind }: PreviewLocation,
  pending: -1 | 0 | 1
): FrameHistory {
  const { entries, index } = history
  if (index < 0) return { ...history, entries: [href], index: 0 }
  if (entries[index] === href) return history
  if (kind === "replace") {
    const next = [...entries]
    next[index] = href
    return { ...history, entries: next }
  }
  const steps = pending ? [pending] : kind === "pop" ? [-1, 1] : []
  for (const step of steps)
    if (entries[index + step] === href)
      return { ...history, index: index + step }
  return {
    ...history,
    entries: [...entries.slice(0, index + 1), href],
    index: index + 1,
  }
}

const PENDING_STEP_MS = 5000

function locationAddress(href: string, port: number) {
  const url = new URL(href)
  return formatAddress({
    port,
    path: `${url.pathname}${url.search}${url.hash}`,
  })
}

const DEFAULT_PAGE_BACKGROUND = "#ffffff"
const DARK_PAGE_BACKGROUND = "#121212"

const COLOR_ARGUMENTS = String.raw`(?:[\d\s.,/%+\-e]|deg|none)+`
const PAGE_COLOR = new RegExp(
  [
    String.raw`transparent`,
    String.raw`#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})`,
    String.raw`(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(${COLOR_ARGUMENTS}\)`,
    String.raw`color\(\s*(?:srgb|srgb-linear|display-p3|a98-rgb|prophoto-rgb|rec2020|xyz|xyz-d50|xyz-d65)${COLOR_ARGUMENTS}\)`,
  ]
    .map((form) => `^${form}$`)
    .join("|"),
  "i"
)

export function pageBackground(data: unknown) {
  if (typeof data !== "object" || data === null) return undefined
  const { type, color, colorScheme } = data as Record<string, unknown>
  if (type !== "smith-preview-background") return undefined
  if (typeof color !== "string" || color.length > 120) return undefined
  const value = color.trim()
  if (!PAGE_COLOR.test(value)) return undefined
  if (typeof CSS !== "undefined" && !CSS.supports("background-color", value))
    return undefined
  if (value.toLowerCase() === "transparent")
    return colorScheme === "dark"
      ? DARK_PAGE_BACKGROUND
      : DEFAULT_PAGE_BACKGROUND
  return value
}

type ViewportMode = "fit" | "mobile" | "tablet" | "custom"
type ViewportSize = { width: number; height: number }

type ViewportSetting = {
  mode: ViewportMode
  rotated: boolean
  custom: ViewportSize
}

const VIEWPORT_PRESETS = {
  mobile: { width: 390, height: 844 },
  tablet: { width: 820, height: 1180 },
} satisfies Record<string, ViewportSize>

const VIEWPORT_CHOICES: {
  mode: ViewportMode
  label: string
  icon: typeof MonitorIcon
}[] = [
  { mode: "fit", label: "Fit", icon: MonitorIcon },
  { mode: "mobile", label: "Mobile", icon: SmartphoneIcon },
  { mode: "tablet", label: "Tablet", icon: TabletIcon },
  { mode: "custom", label: "Custom", icon: RulerDimensionLineIcon },
]

const VIEWPORT_MIN = 200
const VIEWPORT_MAX = 3000

const DEFAULT_VIEWPORT: ViewportSetting = {
  mode: "fit",
  rotated: false,
  custom: { width: 1280, height: 800 },
}

function clampViewportLength(value: number) {
  return Math.min(VIEWPORT_MAX, Math.max(VIEWPORT_MIN, Math.round(value)))
}

function parseViewport(text: string): ViewportSetting {
  if (!text) return DEFAULT_VIEWPORT
  try {
    const value = JSON.parse(text) as Partial<ViewportSetting> | null
    const mode = VIEWPORT_CHOICES.some((choice) => choice.mode === value?.mode)
      ? (value?.mode as ViewportMode)
      : "fit"
    const width = Number(value?.custom?.width)
    const height = Number(value?.custom?.height)
    return {
      mode,
      rotated: value?.rotated === true,
      custom:
        Number.isFinite(width) && Number.isFinite(height)
          ? {
              width: clampViewportLength(width),
              height: clampViewportLength(height),
            }
          : DEFAULT_VIEWPORT.custom,
    }
  } catch {
    return DEFAULT_VIEWPORT
  }
}

function viewportSize(setting: ViewportSetting): ViewportSize | undefined {
  if (setting.mode === "fit") return undefined
  if (setting.mode === "custom") return setting.custom
  const size = VIEWPORT_PRESETS[setting.mode]
  return setting.rotated ? { width: size.height, height: size.width } : size
}

function rotateViewport(setting: ViewportSetting): ViewportSetting {
  if (setting.mode === "custom")
    return {
      ...setting,
      custom: { width: setting.custom.height, height: setting.custom.width },
    }
  return { ...setting, rotated: !setting.rotated }
}

function usePreviewViewport(machineId: string, cwd: string) {
  const key = previewViewportKey(machineId, cwd)
  const stored = useStoredValue(key)
  const setting = React.useMemo(() => parseViewport(stored), [stored])
  const setSetting = React.useCallback(
    (next: ViewportSetting) => storeValue(key, JSON.stringify(next)),
    [key]
  )
  return [setting, setSetting] as const
}

function useElementSize() {
  const [element, setElement] = React.useState<HTMLElement | null>(null)
  const [size, setSize] = React.useState<ViewportSize>({ width: 0, height: 0 })
  React.useEffect(() => {
    if (!element) return
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return
      const { width, height } = entry.contentRect
      setSize((current) =>
        current.width === width && current.height === height
          ? current
          : { width, height }
      )
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [element])
  return [setElement, size] as const
}

function ViewportLengthInput({
  label,
  value,
  disabled,
  onCommit,
}: {
  label: string
  value: number
  disabled?: boolean
  onCommit: (value: number) => void
}) {
  const [draft, setDraft] = React.useState(String(value))
  React.useEffect(() => setDraft(String(value)), [value])
  const commit = () => {
    const number = Number(draft)
    if (draft.trim() === "" || !Number.isFinite(number)) {
      setDraft(String(value))
      return
    }
    const next = clampViewportLength(number)
    setDraft(String(next))
    if (next !== value) onCommit(next)
  }
  return (
    <Input
      aria-label={label}
      type="number"
      inputMode="numeric"
      min={VIEWPORT_MIN}
      max={VIEWPORT_MAX}
      className="h-5 w-14 [appearance:textfield] px-1 py-0 text-center text-xs tabular-nums md:text-xs [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
      disabled={disabled}
      value={draft}
      onFocus={(event) => event.currentTarget.select()}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault()
          commit()
        } else if (event.key === "Escape") {
          setDraft(String(value))
          event.currentTarget.blur()
        }
      }}
    />
  )
}

export function PreviewPanel({
  cwd,
  modeSwitch,
}: {
  cwd: string
  modeSwitch?: React.ReactNode
}) {
  const machineId = useMachineId()
  const readOnly = useMachineReadOnly()
  const savedAddress = usePreviewAddress(machineId, cwd)
  const servers = usePreviewServers(machineId, cwd)
  const serverPorts = servers.map((server) => server.port).join(",")
  React.useEffect(() => {
    if (!serverPorts) return
    const refresh = () =>
      void refreshPreviewServers(machineId, cwd).catch(() => undefined)
    refresh()
    if (!serverPorts.includes(",")) return
    const timer = window.setInterval(refresh, PREVIEW_SERVER_CHECK_MS)
    return () => window.clearInterval(timer)
  }, [cwd, machineId, serverPorts])
  const [address, setAddress] = React.useState(savedAddress)
  const [editingAddress, setEditingAddress] = React.useState(false)
  const [opened, setOpened] = React.useState<OpenedPreview | null>(null)
  const [loading, setLoading] = React.useState(false)
  const [error, setError] = React.useState("")
  const [note, setNote] = React.useState("")
  const pageHostname = window.location.hostname
  const choosesLoadFrom = canChooseLoadFrom(machineId, pageHostname)
  const showsLoadFrom = wantsForwardHelper(pageHostname)
  const client = usePreviewClient()
  const helperAllowed =
    showsLoadFrom && client !== undefined && !clientIsMachine(client)
  const helper = useForwardHelper(helperAllowed)
  const loadFrom = useLoadFrom(machineId)
  const sameDevice = choosesLoadFrom ? client?.sameDevice : undefined
  const toClient = forwardsToClient(client, machineId)
  const remoteLabel = remoteLoadLabel(pageHostname)
  const [viewport, setViewport] = usePreviewViewport(machineId, cwd)
  const fixedSize = viewportSize(viewport)
  const [stageRef, stage] = useElementSize()
  const [toolbarRef, tier] = useToolbarTier()
  const scale =
    fixedSize && stage.width > 0 && stage.height > 0
      ? Math.min(
          1,
          (stage.width - 2) / fixedSize.width,
          (stage.height - 2) / fixedSize.height
        )
      : 1
  const scalePercent = Math.round(scale * 100)
  const viewportChoice =
    VIEWPORT_CHOICES.find((choice) => choice.mode === viewport.mode) ??
    VIEWPORT_CHOICES[0]
  const ViewportIcon = viewportChoice.icon
  const [reloads, setReloads] = React.useState(0)
  const frameKey = opened ? `${opened.src}:${reloads}` : ""
  const frameRef = React.useRef<HTMLIFrameElement>(null)
  const [pageColor, setPageColor] = React.useState({ key: "", color: "" })
  const background =
    pageColor.key === frameKey && pageColor.color
      ? pageColor.color
      : DEFAULT_PAGE_BACKGROUND
  const [storedHistory, setFrameHistory] = React.useState(EMPTY_HISTORY)
  const frameHistory =
    storedHistory.key === frameKey ? storedHistory : EMPTY_HISTORY
  const currentHref = frameHistory.entries[frameHistory.index]
  const canGoBack = frameHistory.index > 0
  const canGoForward =
    frameHistory.index >= 0 &&
    frameHistory.index < frameHistory.entries.length - 1
  const pendingStepRef = React.useRef<{
    key: string
    step: -1 | 1
    until: number
  } | null>(null)
  const frameOrigin = React.useMemo(() => {
    if (!opened) return ""
    try {
      return new URL(opened.src).origin
    } catch {
      return ""
    }
  }, [opened])
  React.useEffect(() => {
    if (!frameKey) return
    const onMessage = (event: MessageEvent) => {
      const frame = frameRef.current?.contentWindow
      if (!acceptsFrameMessage(event, { window: frame, origin: frameOrigin }))
        return
      const color = pageBackground(event.data)
      if (color) {
        setPageColor({ key: frameKey, color })
        return
      }
      const location = frameOrigin
        ? pageLocation(event.data, frameOrigin)
        : undefined
      if (!location) return
      const pending = pendingStepRef.current
      pendingStepRef.current = null
      const step =
        pending && pending.key === frameKey && Date.now() < pending.until
          ? pending.step
          : 0
      setFrameHistory((current) =>
        nextFrameHistory(
          current.key === frameKey
            ? current
            : { ...EMPTY_HISTORY, key: frameKey },
          location,
          step
        )
      )
    }
    window.addEventListener("message", onMessage)
    return () => window.removeEventListener("message", onMessage)
  }, [frameKey, frameOrigin])

  const step = (direction: -1 | 1) => {
    const frame = frameRef.current?.contentWindow
    const href = frameHistory.entries[frameHistory.index + direction]
    if (!frame || !frameOrigin || !href) return
    pendingStepRef.current = {
      key: frameKey,
      step: direction,
      until: Date.now() + PENDING_STEP_MS,
    }
    frame.postMessage(
      {
        type: COMMAND_MESSAGE,
        action: direction < 0 ? "back" : "forward",
        href,
      },
      frameOrigin
    )
  }
  const loadedAddressRef = React.useRef("")

  const open = React.useCallback(
    async (text: string, byUser = false) => {
      const parsed = parsePreviewAddress(text)
      if (!parsed) {
        setError(
          "Enter a port or a local address, as 5173 or localhost:5173. The Preview shows dev servers of this machine."
        )
        return
      }
      const formatted = formatAddress(parsed)
      loadedAddressRef.current = formatted
      setLoading(true)
      setError("")
      setNote("")
      try {
        const hubOnly = prefersHubListener(machineId, parsed.port)
        const wantsHelper = !hubOnly && readLoadFrom(machineId) === "forward"
        const viaHelper = wantsHelper
          ? forwardedUrl(await checkForwardHelper(true), machineId, parsed)
          : undefined
        const wantsClient = !hubOnly && readLoadFrom(machineId) === "client"
        let viaClient: string | undefined
        let clientNote = ""
        const autoClient =
          !hubOnly &&
          !wantsClient &&
          framesFromClient({
            targetMachineId: machineId,
            pageHostname: window.location.hostname,
            loadFrom: readLoadFrom(machineId),
            client: await fetchPreviewClient(),
            localhostBlocked,
          })
        if (autoClient)
          try {
            viaClient = `${await forwardToClient(machineId, parsed.port)}${parsed.path}`
          } catch (caught) {
            clientNote = `${clientForwardError(previewClientAnswer(), parsed.port, caught)}; using ${remoteLoadLabel(window.location.hostname)}`
          }
        if (wantsClient) {
          const client = await fetchPreviewClient()
          if (forwardsToClient(client, machineId))
            try {
              viaClient = `${await forwardToClient(machineId, parsed.port)}${parsed.path}`
            } catch (caught) {
              clientNote = clientForwardError(client, parsed.port, caught)
            }
          else
            clientNote = `This computer does not open dev servers of this machine at localhost; using ${remoteLoadLabel(window.location.hostname)}`
        }
        const viaLocal = viaHelper ?? viaClient
        const choosing = canChooseLoadFrom(machineId, window.location.hostname)
        const fromLocalhost =
          !viaLocal && choosing && (await loadsFromLocalhost(machineId))
        let src =
          viaLocal ?? (await previewUrl(machineId, parsed, fromLocalhost))
        let localhost = Boolean(viaLocal) || fromLocalhost
        if (localhost && !(await canReachHost(new URL(src)))) {
          if (readLoadFrom(machineId) !== "auto")
            throw new Error(
              viaHelper
                ? FORWARD_FAILED_ERROR
                : viaClient
                  ? CLIENT_FAILED_ERROR
                  : LOCALHOST_FAILED_ERROR
            )
          localhostBlocked = true
          src = await previewUrl(machineId, parsed)
          localhost = false
          setNote(LOCALHOST_BLOCKED_NOTE)
        }
        if (wantsHelper && !viaHelper)
          setNote(
            `smith forward does not forward port ${parsed.port} on this computer; using ${remoteLoadLabel(window.location.hostname)}`
          )
        if (clientNote) setNote(clientNote)
        setAddress(formatted)
        if (byUser) {
          setPreviewAddress(machineId, cwd, parsed, true)
          rememberPreviewServer(machineId, cwd, parsed)
        } else storeValue(previewAddressKey(machineId, cwd), formatted)
        setOpened({
          src,
          address: formatted,
          port: parsed.port,
          localhost,
          ...(viaHelper && localhost ? { forward: true } : {}),
          ...(viaClient && localhost ? { client: true } : {}),
        })
        setReloads((count) => count + 1)
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : String(caught))
      } finally {
        setLoading(false)
      }
    },
    [cwd, machineId]
  )

  const projectRef = React.useRef("")
  React.useEffect(() => {
    const project = `${machineId}:${cwd}`
    if (projectRef.current !== project) {
      projectRef.current = project
      loadedAddressRef.current = ""
      setOpened(null)
      setError("")
      setAddress(savedAddress)
    }
    if (savedAddress && savedAddress !== loadedAddressRef.current)
      void open(savedAddress)
  }, [cwd, machineId, open, savedAddress])

  const loadFromRef = React.useRef(loadFrom)
  React.useEffect(() => {
    if (loadFromRef.current === loadFrom) return
    loadFromRef.current = loadFrom
    clearHubListenerChoice(machineId)
    if (loadedAddressRef.current) void open(loadedAddressRef.current)
  }, [loadFrom, machineId, open])

  const frameLoadedRef = React.useRef("")
  const [loadedFrameKey, setLoadedFrameKey] = React.useState("")
  const pageLoading =
    Boolean(opened) && !error && (loading || frameKey !== loadedFrameKey)
  const frameLocalhost = Boolean(opened?.localhost)
  React.useEffect(() => {
    if (!frameKey || !frameLocalhost) return
    const timer = window.setTimeout(() => {
      if (frameLoadedRef.current === frameKey) return
      void canReach(frameOrigin).then((reached) => {
        if (reached || frameLoadedRef.current === frameKey) return
        const url = new URL(frameOrigin)
        reachedHosts.delete(`${url.protocol}//${url.hostname}`)
        if (readLoadFrom(machineId) !== "auto") {
          setError(
            readLoadFrom(machineId) === "forward"
              ? FORWARD_FAILED_ERROR
              : readLoadFrom(machineId) === "client"
                ? CLIENT_FAILED_ERROR
                : LOCALHOST_FAILED_ERROR
          )
          return
        }
        localhostBlocked = true
        if (loadedAddressRef.current)
          void open(loadedAddressRef.current).then(() =>
            setNote(LOCALHOST_BLOCKED_NOTE)
          )
      })
    }, LOCALHOST_LOAD_CHECK_MS)
    return () => window.clearTimeout(timer)
  }, [frameKey, frameLocalhost, frameOrigin, machineId, open])

  const httpsPage =
    window.location.protocol === "https:" &&
    !window.location.hostname.endsWith(".ts.net")

  const pageAddress =
    opened && currentHref && !error
      ? locationAddress(currentHref, opened.port)
      : undefined
  const fullAddress = pageAddress ?? address
  const [addressRef, fittedAddress] = useFittedAddress(fullAddress)
  const shownAddress = editingAddress ? address : fittedAddress
  const shownSrc = currentHref ?? opened?.src
  const newTabSrc =
    opened && shownSrc
      ? (helperTabUrl({
          state: helper,
          machineId,
          port: opened.port,
          src: shownSrc,
          loadFrom,
        }) ?? devServerUrl(shownSrc, opened.port))
      : shownSrc
  const loadChoices = LOAD_FROM_CHOICES.filter(
    (choice) =>
      (choice.value !== "localhost" || choosesLoadFrom) &&
      (choice.value !== "client" || toClient || loadFrom === "client") &&
      (choice.value !== "forward" || helper.running || loadFrom === "forward")
  )
  const candidate = clientIsMachine(client) ? undefined : client?.candidate
  const helperCommand = forwardCommand(window.location.origin)
  const { machines } = useMachines()
  const tunnel = previewTunnelChip({
    opened,
    clientLabel: client?.machineLabel,
    targetLabel:
      machines.find((machine) => machine.id === machineId)?.label ?? machineId,
    cwd,
  })
  const stopTunnel = async () => {
    if (!opened || !tunnel) return
    if (tunnel.kind === "client" && client?.machineId)
      try {
        await stopForward(client.machineId, opened.port)
      } catch (caught) {
        toast.error(`Could not stop forwarding: ${errorText(caught)}`)
        return
      }
    preferHubListener(machineId, opened.port)
    const current = loadedAddressRef.current
    if (current)
      void open(current).then(() =>
        setNote(
          `Port ${opened.port} loads from ${remoteLabel} now. Choose Load from to forward it again.`
        )
      )
  }

  const loadFromTitle = `Load from: ${
    loadFrom === "auto"
      ? `Automatic (${
          opened
            ? opened.localhost
              ? "localhost"
              : remoteLabel
            : sameDevice && choosesLoadFrom
              ? "this Mac"
              : remoteLabel
        })`
      : loadFrom === "localhost" && choosesLoadFrom
        ? "This Mac (localhost)"
        : loadFrom === "forward"
          ? FORWARD_LABEL
          : loadFrom === "client"
            ? clientLabel(client)
            : remoteLabel
  }`
  const LoadFromIcon = (
    opened
      ? opened.localhost
      : (sameDevice && choosesLoadFrom) ||
        loadFrom === "forward" ||
        loadFrom === "client"
  )
    ? LaptopIcon
    : GlobeIcon
  const onLoadFromOpenChange = (menuOpen: boolean) => {
    if (menuOpen && helperAllowed) void checkForwardHelper(true)
  }
  const loadFromItems = (
    <>
      <DropdownMenuRadioGroup
        value={loadFrom}
        onValueChange={(value) =>
          setLoadFrom(machineId, parseLoadFrom(String(value)))
        }
      >
        {loadChoices.map((choice) => (
          <DropdownMenuRadioItem
            key={choice.value}
            value={choice.value}
            closeOnClick
          >
            {choice.value === "tailscale"
              ? remoteLabel
              : choice.value === "client"
                ? clientLabel(client)
                : choice.label}
            {choice.value === "auto" ? (
              <span className="ml-auto text-xs text-muted-foreground">
                {sameDevice && choosesLoadFrom
                  ? "This Mac"
                  : toClient
                    ? "This computer"
                    : remoteLabel}
              </span>
            ) : null}
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
      {candidate ? (
        <>
          <DropdownMenuSeparator />
          <div className="px-2 py-1.5 text-xs text-muted-foreground">
            Open dev servers at localhost on this computer
          </div>
          <DropdownMenuItem
            onClick={() =>
              openAddMachine(
                candidate.user
                  ? `${candidate.user}@${candidate.host}`
                  : candidate.host
              )
            }
          >
            <LaptopIcon />
            Add {candidate.host}…
          </DropdownMenuItem>
        </>
      ) : null}
      {helper.running || clientIsMachine(client) ? null : (
        <>
          <DropdownMenuSeparator />
          <div className="px-2 py-1.5 text-xs text-muted-foreground">
            {candidate ? "Or run" : "Run"}{" "}
            <code className="font-mono">smith forward</code> on this computer to
            open dev servers at localhost.
          </div>
          <DropdownMenuItem
            onClick={() => {
              void copyTextToClipboard(helperCommand).then(
                () => toast.success("Copied the command"),
                () => toast.error("Could not copy the command")
              )
            }}
          >
            <CopyIcon />
            <span className="truncate font-mono text-xs">{helperCommand}</span>
          </DropdownMenuItem>
        </>
      )}
    </>
  )
  const viewportItems = (
    <>
      <DropdownMenuRadioGroup
        value={viewport.mode}
        onValueChange={(value) =>
          setViewport({ ...viewport, mode: value as ViewportMode })
        }
      >
        {VIEWPORT_CHOICES.map((choice) => {
          const size =
            choice.mode === "fit"
              ? undefined
              : viewportSize({ ...viewport, mode: choice.mode })
          return (
            <DropdownMenuRadioItem
              key={choice.mode}
              value={choice.mode}
              closeOnClick
            >
              <choice.icon />
              {choice.label}
              {size ? (
                <span className="ml-auto text-xs whitespace-nowrap text-muted-foreground tabular-nums">
                  {size.width} × {size.height}
                </span>
              ) : null}
            </DropdownMenuRadioItem>
          )
        })}
      </DropdownMenuRadioGroup>
      <DropdownMenuSeparator />
      <DropdownMenuItem
        disabled={!fixedSize}
        onClick={() => setViewport(rotateViewport(viewport))}
      >
        <RotateCwSquareIcon />
        Rotate
      </DropdownMenuItem>
    </>
  )
  const serverItems = (
    <DropdownMenuRadioGroup
      value={opened ? String(opened.port) : ""}
      onValueChange={(value) => {
        const server = servers.find((item) => String(item.port) === value)
        if (server) void open(formatAddress(server), true)
      }}
    >
      {servers.map((server) => (
        <DropdownMenuRadioItem
          key={server.port}
          value={String(server.port)}
          closeOnClick
          className={cn(server.downSince && "opacity-50")}
        >
          <span
            aria-label={server.downSince ? "Not listening" : "Listening"}
            className={cn(
              "size-1.5 shrink-0 rounded-full",
              server.downSince ? "bg-muted-foreground/60" : "bg-emerald-500"
            )}
          />
          <span className="truncate">{previewServerLabel(server)}</span>
          <span className="ml-auto truncate text-xs text-muted-foreground tabular-nums">
            {server.label ? `:${server.port}` : ""}
            {server.path === "/" ? "" : server.path}
          </span>
        </DropdownMenuRadioItem>
      ))}
    </DropdownMenuRadioGroup>
  )
  const reload = () => {
    if (opened && shownSrc && shownSrc !== opened.src)
      setOpened({ ...opened, src: shownSrc })
    setReloads((count) => count + 1)
  }
  const openInNewTab = () => {
    if (!newTabSrc) return
    if (!opened || !shownSrc || opened.localhost) {
      window.open(newTabSrc, "_blank", "noopener")
      return
    }
    const tab = window.open("", "_blank")
    void (async () => {
      const info = await fetchPreviewClient()
      const route = tabRoute({
        targetMachineId: machineId,
        pageHostname: window.location.hostname,
        loadFrom,
        client: info,
      })
      let url = newTabSrc
      if (route === "localhost") url = clientTabUrl(opened.port, shownSrc)
      else if (route === "client")
        try {
          await forwardToClient(machineId, opened.port)
          url = clientTabUrl(opened.port, shownSrc)
        } catch (caught) {
          toast.error(clientForwardError(info, opened.port, caught))
        }
      else if (route === "helper" && showsLoadFrom)
        url =
          helperTabUrl({
            state: await checkForwardHelper(true),
            machineId,
            port: opened.port,
            src: shownSrc,
            loadFrom: loadFrom === "forward" ? "forward" : "auto",
          }) ?? newTabSrc
      navigateTab(tab, url)
    })()
  }
  const copyUrl = (url: string, what: string) => {
    void copyTextToClipboard(url).then(
      () => toast.success(`Copied the ${what}`),
      () => toast.error("Could not copy the URL")
    )
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div ref={toolbarRef} className={BROWSER_TOOLBAR_CLASS}>
        {modeSwitch}
        <TitleTooltip title="Back">
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="Back"
            disabled={!opened || !canGoBack || readOnly}
            onClick={() => step(-1)}
          >
            <ArrowLeftIcon />
          </Button>
        </TitleTooltip>
        <TitleTooltip title="Forward">
          <Button
            size="icon-sm"
            variant="ghost"
            className={MEDIUM_UP_CLASS}
            aria-label="Forward"
            disabled={!opened || !canGoForward || readOnly}
            onClick={() => step(1)}
          >
            <ArrowRightIcon />
          </Button>
        </TitleTooltip>
        <span role="status" className="sr-only">
          {pageLoading ? "Loading the page" : ""}
        </span>
        <TitleTooltip title="Reload">
          <Button
            size="icon-sm"
            variant="ghost"
            className={NARROW_UP_CLASS}
            aria-label="Reload"
            disabled={!opened || readOnly}
            onClick={reload}
          >
            {pageLoading ? <Spinner /> : <RotateCwIcon />}
          </Button>
        </TitleTooltip>
        <form
          className={BROWSER_ADDRESS_CLASS}
          onSubmit={(event) => {
            event.preventDefault()
            void open(address, true)
            const field = event.currentTarget.elements.namedItem("address")
            if (field instanceof HTMLInputElement) field.blur()
          }}
        >
          <TitleTooltip
            title={
              opened && frameOrigin && !editingAddress
                ? `Loaded from ${frameOrigin}`
                : undefined
            }
          >
            <Input
              aria-label="Dev server address"
              name="address"
              placeholder="Port of a dev server, as 5173"
              className={cn(
                "h-7 w-full text-xs text-ellipsis md:text-xs",
                tunnel && "pl-6",
                servers.length > 1 && "pr-6 @max-[320px]/browser:pr-2.5"
              )}
              disabled={readOnly}
              ref={addressRef}
              value={shownAddress}
              onFocus={(event) => {
                setAddress(fullAddress)
                setEditingAddress(true)
                event.currentTarget.select()
              }}
              onBlur={() => setEditingAddress(false)}
              onChange={(event) => setAddress(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") event.currentTarget.blur()
              }}
            />
          </TitleTooltip>
          {tunnel ? (
            <DropdownMenu>
              <TitleTooltip title={tunnel.title}>
                <DropdownMenuTrigger
                  render={
                    <button
                      type="button"
                      aria-label={`Tunnel: ${tunnel.title}`}
                      className="absolute top-1/2 left-0.5 flex size-5 -translate-y-1/2 items-center justify-center rounded-sm text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 data-[popup-open]:bg-muted data-[popup-open]:text-foreground"
                    />
                  }
                >
                  <ArrowLeftRightIcon className="size-3.5" />
                </DropdownMenuTrigger>
              </TitleTooltip>
              <DropdownMenuContent align="start" className="w-64">
                <div className="px-2 py-1.5 text-xs break-words text-muted-foreground">
                  {tunnel.title}
                </div>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  disabled={readOnly}
                  onClick={() => void stopTunnel()}
                >
                  {tunnel.kind === "client" ? <UnplugIcon /> : <ServerIcon />}
                  {tunnel.kind === "client"
                    ? "Stop forwarding"
                    : "Load from the hub instead"}
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() =>
                    copyUrl(shownSrc ?? opened?.src ?? "", "localhost URL")
                  }
                >
                  <CopyIcon />
                  Copy localhost URL
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
          {servers.length > 1 ? (
            <DropdownMenu
              onOpenChange={(menuOpen) => {
                if (menuOpen)
                  void refreshPreviewServers(machineId, cwd).catch(
                    () => undefined
                  )
              }}
            >
              <TitleTooltip title="Dev servers">
                <DropdownMenuTrigger
                  render={
                    <button
                      type="button"
                      aria-label="Dev servers"
                      disabled={readOnly}
                      className="absolute top-1/2 right-0.5 flex size-5 -translate-y-1/2 items-center justify-center rounded-sm text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 data-[popup-open]:bg-muted data-[popup-open]:text-foreground @max-[320px]/browser:hidden"
                    />
                  }
                >
                  <ChevronDownIcon className="size-3.5" />
                </DropdownMenuTrigger>
              </TitleTooltip>
              <DropdownMenuContent align="end" className="w-64">
                {serverItems}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
        </form>
        {showsLoadFrom ? (
          <DropdownMenu onOpenChange={onLoadFromOpenChange}>
            <TitleTooltip title={loadFromTitle}>
              <DropdownMenuTrigger
                render={
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost"
                    className={WIDE_ONLY_CLASS}
                    aria-label="Load from"
                  />
                }
              >
                <LoadFromIcon />
              </DropdownMenuTrigger>
            </TitleTooltip>
            <DropdownMenuContent align="end" className="w-64">
              {loadFromItems}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
        <DropdownMenu>
          <TitleTooltip title={`Viewport: ${viewportChoice.label}`}>
            <DropdownMenuTrigger
              render={
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  className={WIDE_ONLY_CLASS}
                  aria-label={`Viewport: ${viewportChoice.label}`}
                />
              }
            >
              <ViewportIcon />
            </DropdownMenuTrigger>
          </TitleTooltip>
          <DropdownMenuContent align="end" className="w-52">
            {viewportItems}
          </DropdownMenuContent>
        </DropdownMenu>
        <TitleTooltip title="Open in a new tab">
          <Button
            size="icon-sm"
            variant="ghost"
            className={MEDIUM_UP_CLASS}
            aria-label="Open in a new tab"
            disabled={!opened}
            onClick={openInNewTab}
          >
            <ExternalLinkIcon />
          </Button>
        </TitleTooltip>
        <DropdownMenu
          onOpenChange={(menuOpen) => {
            if (tierBelow(tier, "wide") && showsLoadFrom)
              onLoadFromOpenChange(menuOpen)
          }}
        >
          <TitleTooltip title="More">
            <DropdownMenuTrigger
              render={
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  aria-label="More"
                />
              }
            >
              {pageLoading && tier === "tiny" ? <Spinner /> : <EllipsisIcon />}
            </DropdownMenuTrigger>
          </TitleTooltip>
          <DropdownMenuContent align="end" className="w-56">
            {tierBelow(tier, "medium") ? (
              <DropdownMenuItem
                disabled={!opened || !canGoForward || readOnly}
                onClick={() => step(1)}
              >
                <ArrowRightIcon />
                Forward
              </DropdownMenuItem>
            ) : null}
            {tier === "tiny" ? (
              <DropdownMenuItem disabled={!opened || readOnly} onClick={reload}>
                <RotateCwIcon />
                Reload
              </DropdownMenuItem>
            ) : null}
            {tierBelow(tier, "medium") ? (
              <DropdownMenuItem disabled={!opened} onClick={openInNewTab}>
                <ExternalLinkIcon />
                Open in a new tab
              </DropdownMenuItem>
            ) : null}
            {tier === "tiny" && servers.length > 1 ? (
              <DropdownMenuSub
                onOpenChange={(menuOpen) => {
                  if (menuOpen)
                    void refreshPreviewServers(machineId, cwd).catch(
                      () => undefined
                    )
                }}
              >
                <DropdownMenuSubTrigger disabled={readOnly}>
                  <ServerIcon />
                  Dev servers
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent className="w-64">
                  {serverItems}
                </DropdownMenuSubContent>
              </DropdownMenuSub>
            ) : null}
            <DropdownMenuItem
              disabled={!newTabSrc}
              onClick={() => copyUrl(newTabSrc ?? "", "URL")}
            >
              <CopyIcon />
              Copy URL
            </DropdownMenuItem>
            {tierBelow(tier, "wide") ? (
              <>
                <DropdownMenuSeparator />
                {showsLoadFrom ? (
                  <DropdownMenuSub>
                    <DropdownMenuSubTrigger>
                      <LoadFromIcon />
                      Load from
                    </DropdownMenuSubTrigger>
                    <DropdownMenuSubContent className="w-64">
                      {loadFromItems}
                    </DropdownMenuSubContent>
                  </DropdownMenuSub>
                ) : null}
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger>
                    <ViewportIcon />
                    <span className="flex-1">Viewport</span>
                    <span className="text-xs text-muted-foreground">
                      {viewportChoice.label}
                    </span>
                  </DropdownMenuSubTrigger>
                  <DropdownMenuSubContent className="w-52">
                    {viewportItems}
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
              </>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {opened && fixedSize ? (
        <div className="flex h-7 shrink-0 items-center justify-center gap-1 border-b border-border/70 px-2 text-xs text-muted-foreground tabular-nums">
          {viewport.mode === "custom" ? (
            <>
              <ViewportLengthInput
                label="Viewport width"
                value={fixedSize.width}
                disabled={readOnly}
                onCommit={(width) =>
                  setViewport({
                    ...viewport,
                    custom: { ...viewport.custom, width },
                  })
                }
              />
              <span>×</span>
              <ViewportLengthInput
                label="Viewport height"
                value={fixedSize.height}
                disabled={readOnly}
                onCommit={(height) =>
                  setViewport({
                    ...viewport,
                    custom: { ...viewport.custom, height },
                  })
                }
              />
            </>
          ) : (
            <span>
              {fixedSize.width} × {fixedSize.height}
            </span>
          )}
          {scalePercent < 100 ? <span>· {scalePercent}%</span> : null}
          <TitleTooltip title="Rotate">
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              aria-label="Rotate"
              onClick={() => setViewport(rotateViewport(viewport))}
            >
              <RotateCwSquareIcon />
            </Button>
          </TitleTooltip>
        </div>
      ) : null}
      <div className="relative flex min-h-0 flex-1 flex-col bg-muted/30">
        {opened ? (
          <div
            ref={stageRef}
            className={
              fixedSize
                ? "flex min-h-0 flex-1 items-center justify-center overflow-hidden p-3"
                : "flex min-h-0 flex-1 flex-col"
            }
          >
            <div
              className={
                fixedSize
                  ? "box-content shrink-0 overflow-hidden rounded-md border border-border shadow-sm"
                  : "flex min-h-0 flex-1 flex-col"
              }
              style={
                fixedSize
                  ? {
                      width: fixedSize.width * scale,
                      height: fixedSize.height * scale,
                      backgroundColor: background,
                    }
                  : undefined
              }
            >
              <iframe
                key={frameKey}
                ref={frameRef}
                src={opened.src}
                title={`Preview of ${opened.address}`}
                className={
                  fixedSize
                    ? "block origin-top-left border-0"
                    : "min-h-0 w-full flex-1 border-0"
                }
                style={
                  fixedSize
                    ? {
                        width: fixedSize.width,
                        height: fixedSize.height,
                        transform: scale < 1 ? `scale(${scale})` : undefined,
                        backgroundColor: background,
                      }
                    : { backgroundColor: background }
                }
                allow="clipboard-read; clipboard-write; fullscreen"
                onLoad={() => {
                  frameLoadedRef.current = frameKey
                  setLoadedFrameKey(frameKey)
                }}
              />
            </div>
          </div>
        ) : loading ? (
          <div className="flex flex-1 items-center justify-center">
            <Spinner />
          </div>
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 p-4 text-center text-sm text-muted-foreground">
            <MonitorIcon className="size-6" />
            <span className="max-w-xs">
              Enter the port of a dev server on this machine to see your app, as
              5173 or localhost:3000.
            </span>
            {httpsPage ? (
              <span className="max-w-xs text-xs">
                This page uses HTTPS, so the browser can block a preview over
                HTTP. Open Smith over HTTP to use the Preview.
              </span>
            ) : null}
          </div>
        )}
        {error ? (
          <div className="absolute inset-x-2 bottom-2 rounded-md bg-destructive/10 px-2 py-1 text-xs text-destructive">
            {error}
          </div>
        ) : note ? (
          <button
            type="button"
            className="absolute inset-x-2 bottom-2 rounded-md bg-muted px-2 py-1 text-left text-xs text-muted-foreground shadow-sm"
            title="Hide"
            onClick={() => setNote("")}
          >
            {note}
          </button>
        ) : null}
      </div>
    </div>
  )
}
