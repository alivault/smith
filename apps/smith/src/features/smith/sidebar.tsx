import { SmithMark } from "@/components/smith-mark"
import * as React from "react"
import { agentWaitingLabel } from "@/features/smith/agent-waiting"
import {
  AgentContextMenu,
  type AgentMenuActions,
} from "@/features/smith/agent-context-menu"
import { createPortal } from "react-dom"

import {
  ArchiveIcon,
  BotIcon,
  CommandIcon,
  EllipsisIcon,
  ServerIcon,
  SettingsIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ClockIcon,
  FolderPlusIcon,
  FolderXIcon,
  GitForkIcon,
  MessageCircleQuestionIcon,
  SearchIcon,
  SquarePenIcon,
} from "lucide-react"

import type { AgentJob, AgentListEntry } from "@/lib/smith/api"
import { Button } from "@/components/ui/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { TitleTooltip } from "@/components/ui/tooltip"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar"
import { Kbd } from "@/components/ui/kbd"
import { useShowAgentPreviews } from "@/features/smith/sidebar-display-settings"
import { Spinner } from "@/components/ui/spinner"
import {
  PortalContainerProvider,
  usePortalContainer,
} from "@/components/ui/portal-container"
import {
  PINNED_AGENTS_STORAGE_KEY,
  SIDEBAR_PROJECTS_STORAGE_KEY,
  readStoredPinnedAgentKeys,
  readStoredSidebarProjects,
  machineLocalStorageSetItem,
  agentListEntryKey,
} from "@/lib/smith"
import { openJobTerminal, useSmithEvent } from "@/features/smith/agent/events"
import {
  JOB_DOT_CUTOUT_CLASS,
  shownAgentJobs,
  SidebarAgentJobBadge,
  SidebarAgentJobsContext,
  type SidebarAgentJobsActions,
} from "@/features/smith/sidebar-agent-jobs"
import {
  isMachineAgentUnread,
  openMachinesPalette,
  preloadMachinesPalette,
  useMachinesAttention,
} from "@/features/smith/machines"
import {
  viewerContextIdForSummaries,
  type MachineInfo,
  type MachineAgentSummary,
} from "@/features/smith/machine-store"
import {
  archiveOtherMachineAgent,
  OtherMachineArchiveDialog,
  OtherMachineRenameDialog,
  setOtherMachineAgentsUnread,
} from "@/features/smith/other-machine-agent-dialogs"
import {
  workingAgentsMessage,
  workingSubagents,
} from "@/features/smith/archive-agents"
import { toast } from "@/lib/smith/toast"
import {
  refreshSidebarState,
  startSidebarSync,
} from "@/features/smith/sidebar-sync"
import {
  SmithMenuItems,
  useServerUpdateReady,
} from "@/features/smith/server-restart"
import { IconAction } from "@/features/smith/agent/shared"
import { makeMainAgent } from "@/features/smith/main-agent"
import { ProjectIcon } from "@/features/smith/project-icon"
import { useSidebarAgentNumber } from "@/features/smith/sidebar-agent-numbers"
import {
  LOCAL_MACHINE_ID,
  openAgent as openMachineAgent,
  queueMachineAction,
} from "@/lib/smith/machine"
import { formatFolderName } from "@/features/smith/app-shell-common"
import {
  agentNumberShortcut,
  appShortcut,
  commandPaletteShortcut,
  formatShortcutLabel,
} from "@/features/smith/keyboard-shortcuts"
import {
  createSmithStore,
  setStoreState,
  useSelector,
  type SmithStore,
} from "@/features/smith/tanstack-store-utils"
import { cn } from "@/lib/utils"
import { MachineProvider, useMachineId } from "@/lib/smith/machine-context"
import { stripTooltips } from "@/features/smith/sidebar-strip-tooltips"
import { sidebarSlotRef, useSidebarSlot } from "@/features/smith/sidebar-slots"
import {
  agentLists,
  agentRowKey,
  agentRowStatus,
  buildAgentTree,
  subagentsWorkingLabel,
  withPinBefore,
  type AgentRow,
  type AgentTree,
  type SubagentCount as SubagentCountState,
} from "@/features/smith/agent-rows"
import {
  PinDragArea,
  PinDropLine,
  usePinDragRow,
  usePinDrop,
} from "@/features/smith/sidebar-pin-drag"
import { agentPromptTime } from "@/features/smith/agent-order"
import {
  canBeMainAgent,
  projectAgentLists,
  projectOfAgent,
  projectRows,
  projectSummaries,
  type ProjectRow,
  type ProjectSummary,
} from "@/features/smith/project-agents"
import {
  NO_SHOWN_PROJECT,
  type ShownProject,
} from "@/features/smith/shown-project"
import {
  collapsedSectionStore,
  forgetPinPlace,
  pinOrderStore,
} from "@/features/smith/sidebar-view-state"
import { isNoProject, NO_PROJECT } from "@/lib/smith/no-project"

const SIDEBAR_TIME_MIN_DELAY_MS = 1000
const SIDEBAR_TIME_SECOND_MS = 1000
const SIDEBAR_TIME_MINUTE_MS = 60 * SIDEBAR_TIME_SECOND_MS
const SIDEBAR_TIME_HOUR_MS = 60 * SIDEBAR_TIME_MINUTE_MS
const SIDEBAR_TIME_DAY_MS = 24 * SIDEBAR_TIME_HOUR_MS
const SIDEBAR_TIME_WEEK_MS = 7 * SIDEBAR_TIME_DAY_MS
const SIDEBAR_TIME_MONTH_MS = 30 * SIDEBAR_TIME_DAY_MS
const SIDEBAR_TIME_YEAR_MS = 365 * SIDEBAR_TIME_DAY_MS

type AgentClickModifiers = {
  multiSelectKey: boolean
  shiftKey: boolean
}

let altKeyHeldSnapshot = false
const altKeyHeldListeners = new Set<() => void>()

function setAltKeyHeld(next: boolean) {
  if (altKeyHeldSnapshot === next) return
  altKeyHeldSnapshot = next
  for (const listener of altKeyHeldListeners) listener()
}

function handleAltKeyEvent(event: KeyboardEvent) {
  setAltKeyHeld(event.altKey)
}

function handleAltKeyReset() {
  setAltKeyHeld(false)
}

function subscribeAltKeyHeld(listener: () => void) {
  if (altKeyHeldListeners.size === 0) {
    window.addEventListener("keydown", handleAltKeyEvent)
    window.addEventListener("keyup", handleAltKeyEvent)
    window.addEventListener("blur", handleAltKeyReset)
  }
  altKeyHeldListeners.add(listener)
  return () => {
    altKeyHeldListeners.delete(listener)
    if (altKeyHeldListeners.size === 0) {
      window.removeEventListener("keydown", handleAltKeyEvent)
      window.removeEventListener("keyup", handleAltKeyEvent)
      window.removeEventListener("blur", handleAltKeyReset)
      altKeyHeldSnapshot = false
    }
  }
}

function useAltKeyHeld() {
  return React.useSyncExternalStore(
    subscribeAltKeyHeld,
    () => altKeyHeldSnapshot,
    () => false
  )
}
const PINNED_COLLAPSE_KEY = "__smith_pinned_sessions__"
const RECENT_COLLAPSE_KEY = "__smith_recent__"

function isMacPlatform() {
  if (typeof window === "undefined") return false

  const platform = window.navigator.platform || window.navigator.userAgent
  return /mac|iphone|ipad|ipod/i.test(platform)
}

function isSidebarMultiSelectModifier(event: {
  ctrlKey: boolean
  metaKey: boolean
}) {
  return isMacPlatform() ? event.metaKey : event.ctrlKey
}

export function formatSidebarAgentTime(
  value?: string | number,
  now = Date.now()
) {
  if (!value) return ""

  const timestamp = new Date(value).getTime()
  if (Number.isNaN(timestamp)) return ""

  const diffMs = now - timestamp
  const past = diffMs >= 0
  const seconds = Math.max(1, Math.floor(Math.abs(diffMs) / 1000))
  const prefix = past ? "" : "in "

  if (seconds < 60) return `${prefix}${seconds}s`

  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${prefix}${minutes}m`

  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${prefix}${hours}h`

  const days = Math.floor(hours / 24)
  if (days < 7) return `${prefix}${days}d`

  const weeks = Math.floor(days / 7)
  if (weeks < 5) return `${prefix}${weeks}w`

  const months = Math.floor(days / 30)
  if (months < 12) return `${prefix}${Math.max(1, months)}mo`

  const years = Math.floor(days / 365)
  return `${prefix}${Math.max(1, years)}y`
}

function isValidSidebarTimestamp(value?: string) {
  if (!value) return false
  return !Number.isNaN(new Date(value).getTime())
}

function getSidebarAgentTimeInterval(ageMs: number) {
  const seconds = Math.max(1, Math.floor(ageMs / SIDEBAR_TIME_SECOND_MS))

  if (seconds < 60) return SIDEBAR_TIME_SECOND_MS

  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return SIDEBAR_TIME_MINUTE_MS

  const hours = Math.floor(minutes / 60)
  if (hours < 24) return SIDEBAR_TIME_HOUR_MS

  const days = Math.floor(hours / 24)
  if (days < 7) return SIDEBAR_TIME_DAY_MS

  const weeks = Math.floor(days / 7)
  if (weeks < 5) return SIDEBAR_TIME_WEEK_MS

  const months = Math.floor(days / 30)
  if (months < 12) return SIDEBAR_TIME_MONTH_MS

  return SIDEBAR_TIME_YEAR_MS
}

function getSidebarAgentTimeRefreshDelay(timestamp: number, now = Date.now()) {
  const diffMs = now - timestamp
  const ageMs = Math.abs(diffMs)
  const interval = getSidebarAgentTimeInterval(ageMs)
  const remainder = ageMs % interval
  const delay = diffMs >= 0 ? interval - remainder : remainder || interval

  return Math.max(SIDEBAR_TIME_MIN_DELAY_MS, delay)
}

export function SidebarAgentTime({
  value,
  className,
  ...props
}: { value?: string } & React.ComponentProps<"span">) {
  const timestamp = value ? new Date(value).getTime() : Number.NaN
  const [label, setLabel] = React.useState(() => formatSidebarAgentTime(value))

  React.useEffect(() => {
    if (Number.isNaN(timestamp)) {
      setLabel("")
      return
    }

    let timeoutId: number | undefined
    let cancelled = false

    const updateAndSchedule = () => {
      if (cancelled) return

      const now = Date.now()
      const nextLabel = formatSidebarAgentTime(value, now)
      setLabel(nextLabel)

      timeoutId = window.setTimeout(
        updateAndSchedule,
        getSidebarAgentTimeRefreshDelay(timestamp, now)
      )
    }

    updateAndSchedule()

    return () => {
      cancelled = true
      if (timeoutId !== undefined) {
        window.clearTimeout(timeoutId)
      }
    }
  }, [timestamp, value])

  if (!label) return null

  return (
    <span className={cn("tabular-nums", className)} {...props}>
      {label}
    </span>
  )
}

type MarkAgentsRead = (
  entries: Array<AgentListEntry>,
  options?: { quiet?: boolean }
) => Promise<boolean>

type AppSidebarProps = SidebarAgentActions & {
  onOpenAgentsDialog: () => void
  projects: Array<string>
  projectAgentsStore: ProjectAgentsStore
  selectedAgentKeys: Array<string>
  activeAgentId?: string
  activeAgentKey?: string
  pinnedAgentKeys: Array<string>
  projectActions: SidebarProjectActions
  onCreateAgent: () => void
  archived: ArchivedAgentsAccess
}

type SelectedAgentKeyStore = SmithStore<ReadonlySet<string>> & {
  setKeys: (keys: Array<string>) => void
}

type ActiveSidebarAgentState = {
  agentId: string
  agentKey: string
}

type ActiveSidebarAgentStore = SmithStore<ActiveSidebarAgentState> & {
  setActive: (active: { agentId?: string; agentKey?: string }) => void
}

function sameStringSet(left: ReadonlySet<string>, right: ReadonlySet<string>) {
  if (left.size !== right.size) return false

  for (const key of left) {
    if (!right.has(key)) return false
  }

  return true
}

function createSelectedAgentKeyStore(): SelectedAgentKeyStore {
  const store = createSmithStore<ReadonlySet<string>>(
    new Set(),
    sameStringSet
  ) as SelectedAgentKeyStore

  Object.assign(store, {
    setKeys(keys) {
      setStoreState(store, new Set(keys.filter(Boolean)))
    },
  } satisfies Omit<
    SelectedAgentKeyStore,
    keyof SmithStore<ReadonlySet<string>>
  >)

  return store
}

function normalizeActiveSidebarAgentKey(agentKey: string | undefined) {
  const key = agentKey?.trim() || ""
  if (!key) return ""
  if (key.startsWith("path:") || key.startsWith("id:")) return key
  if (key.includes("/") || key.includes("\\")) {
    return agentListEntryKey({ path: key })
  }
  return key
}

function createActiveSidebarAgentStore(): ActiveSidebarAgentStore {
  const store = createSmithStore<ActiveSidebarAgentState>({
    agentId: "",
    agentKey: "",
  }) as ActiveSidebarAgentStore

  Object.assign(store, {
    setActive(active) {
      const agentId = active.agentId || ""
      const agentKey = normalizeActiveSidebarAgentKey(active.agentKey)
      setStoreState(store, (current) => {
        if (current.agentId === agentId && current.agentKey === agentKey) {
          return current
        }

        return { agentId, agentKey }
      })
    },
  } satisfies Omit<
    ActiveSidebarAgentStore,
    keyof SmithStore<ActiveSidebarAgentState>
  >)

  return store
}

function useSidebarAgentSelected(
  store: SelectedAgentKeyStore,
  entryKey: string
) {
  return useSelector(store, (selectedKeys) =>
    Boolean(entryKey && selectedKeys.has(entryKey))
  )
}

type RowPlace = {
  machineId: string
  store: ProjectAgentsStore
  entryKey: string
  pinnedAgentKeys: Array<string>
}

function agentRowSource(
  machineId: string,
  { state }: ProjectAgentsStore,
  pinnedKeys: Array<string>
) {
  return {
    machineId,
    entries: state.entriesByKey,
    tree: state.agentTree,
    projectByKey: state.projectByKey,
    pinnedKeys,
  }
}

function subscribeAll(
  stores: Array<{
    subscribe: (listener: () => void) => { unsubscribe: () => void }
  }>
) {
  return (listener: () => void) => {
    const subscriptions = stores.map((store) => store.subscribe(listener))
    return () => {
      for (const subscription of subscriptions) subscription.unsubscribe()
    }
  }
}

export function useSidebarAgentActive(
  activeStore: ActiveSidebarAgentStore,
  { machineId, store, entryKey, pinnedAgentKeys }: RowPlace
): "agent" | "project" | "" {
  return React.useSyncExternalStore(
    subscribeAll([activeStore, store, pinOrderStore()]),
    () => {
      const { agentId, agentKey } = activeStore.state
      const { agentTree } = store.state
      const activeKey = agentTree.keyById.get(agentId) ?? agentKey
      if (!activeKey) return ""
      const pins = new Set(pinnedAgentKeys)
      const rowKey = agentRowKey(agentTree, activeKey, pins)
      if (rowKey === entryKey) return "agent"
      const source = agentRowSource(machineId, store, pinnedAgentKeys)
      const project = projectOfAgent(source, activeKey)
      const mainKey =
        project &&
        projectSummaries(source, pinOrderStore().state).get(project)?.mainKey
      if (mainKey !== entryKey) return ""
      return pins.has(rowKey) ? "project" : "agent"
    }
  )
}

export function useAgentShownInTab(
  activeStore: ActiveSidebarAgentStore,
  store: ProjectAgentsStore,
  entryKey: string,
  rowKeys: ReadonlyArray<string>
) {
  return React.useSyncExternalStore(subscribeAll([activeStore, store]), () => {
    const { agentId, agentKey } = activeStore.state
    const { agentTree } = store.state
    const activeKey = agentTree.keyById.get(agentId) ?? agentKey
    return (
      Boolean(activeKey) &&
      agentRowKey(agentTree, activeKey, new Set(rowKeys)) === entryKey
    )
  })
}

export function useMainAgentSummary({
  machineId,
  store,
  entryKey,
  pinnedAgentKeys,
}: RowPlace) {
  const snapshot = React.useSyncExternalStore(
    subscribeAll([store, pinOrderStore()]),
    () => {
      const source = agentRowSource(machineId, store, pinnedAgentKeys)
      const project = source.projectByKey.get(entryKey)
      const summary =
        project && projectSummaries(source, pinOrderStore().state).get(project)
      return summary && summary.mainKey === entryKey
        ? JSON.stringify(summary)
        : ""
    }
  )
  return snapshot ? (JSON.parse(snapshot) as ProjectSummary) : undefined
}

type SidebarAgentItemProps = {
  entryKey: string
  projectAgentsStore: ProjectAgentsStore
  activeAgentStore: ActiveSidebarAgentStore
  selectedAgentKeyStore: SelectedAgentKeyStore
  pinnedAgentKeys: Array<string>
  machineLabel?: string
  moveTargetProjects: Array<string>
  rowProps?: ReturnType<typeof usePinDragRow>
  tab?: { isMain: boolean; rowKeys: ReadonlyArray<string> }
} & SidebarAgentActions

type SidebarAgentActions = AgentMenuActions & {
  onAgentClick?: (entry: AgentListEntry, modifiers: AgentClickModifiers) => void
  onPinAgentBefore?: (entry: AgentListEntry, before?: string) => void
}

export function AgentStatusIcon({
  entry,
  hasJobDot = false,
  subagents,
  className,
}: {
  entry: Pick<AgentListEntry, "needsInput" | "streaming" | "waiting" | "unread">
  hasJobDot?: boolean
  subagents?: Pick<SubagentCountState, "working">
  className?: string
}) {
  const slotClass = cn(
    AGENT_STATUS_ICON_CLASS,
    hasJobDot && JOB_DOT_CUTOUT_CLASS,
    className
  )
  switch (agentRowStatus(entry, subagents)) {
    case "waiting":
      return (
        <TitleTooltip title="The agent waits for your answer" side="right">
          <span className={slotClass}>
            <MessageCircleQuestionIcon
              className="size-3.5 text-amber-500"
              aria-label="The agent waits for your answer"
            />
          </span>
        </TitleTooltip>
      )
    case "working": {
      const label =
        subagents?.working && !entry.streaming
          ? subagentsWorkingLabel(subagents.working)
          : ""
      const icon = (
        <span className={slotClass}>
          <Spinner size="sm" aria-label={label || "Agent working"} />
        </span>
      )
      return label ? (
        <TitleTooltip title={label} side="right">
          {icon}
        </TitleTooltip>
      ) : (
        icon
      )
    }
    case "pending": {
      const label = agentWaitingLabel(entry.waiting ?? "")
      return (
        <TitleTooltip title={label} side="right">
          <span className={slotClass}>
            <ClockIcon
              className="size-3.5 text-sidebar-foreground/70"
              aria-label={label}
            />
          </span>
        </TitleTooltip>
      )
    }
    case "done":
      return (
        <span className={slotClass}>
          <span
            className="size-2 rounded-full bg-primary"
            aria-label="Agent done"
          />
        </span>
      )
    default:
      return null
  }
}

const NO_ROW_KEYS: ReadonlyArray<string> = []

const ARCHIVE_BUTTON_CLASS = "hover:bg-sidebar-foreground/10"

const FADE_UNDER_ARCHIVE =
  "group-hover/agent:mask-[linear-gradient(to_left,transparent_var(--archive-width),black_calc(var(--archive-width)+1.75rem))] group-has-[[data-agent-archive]_:focus-visible]/agent:mask-[linear-gradient(to_left,transparent_var(--archive-width),black_calc(var(--archive-width)+1.75rem))] [@media(hover:none)]:mask-none"

function SidebarAgentItem({
  entryKey,
  projectAgentsStore,
  activeAgentStore,
  selectedAgentKeyStore,
  pinnedAgentKeys,
  machineLabel,
  moveTargetProjects,
  rowProps,
  tab,
  ...agentActions
}: SidebarAgentItemProps) {
  const { isMobile, setOpenMobile } = useSidebar()
  const entry = useProjectAgentEntry(projectAgentsStore, entryKey)
  const subagents = useSubagentCount(projectAgentsStore, entryKey)
  const machineId = useMachineId()
  const isSelected = useSidebarAgentSelected(selectedAgentKeyStore, entryKey)
  const place = {
    machineId,
    store: projectAgentsStore,
    entryKey,
    pinnedAgentKeys,
  }
  const shownInSidebar = useSidebarAgentActive(activeAgentStore, place)
  const shownInTab = useAgentShownInTab(
    activeAgentStore,
    projectAgentsStore,
    entryKey,
    tab?.rowKeys ?? NO_ROW_KEYS
  )
  const isActive = tab ? shownInTab : Boolean(shownInSidebar)
  const mainSummary = useMainAgentSummary(place)
  const summary = tab ? undefined : mainSummary
  const showAgentPreviews = useShowAgentPreviews()
  const rowRef = React.useRef<HTMLDivElement | null>(null)
  const agentNumber = useSidebarAgentNumber(rowRef)
  const agentNumberLabel =
    agentNumber > 0 ? formatShortcutLabel(agentNumberShortcut(agentNumber)) : ""

  if (!entry) return null
  const timestamp =
    (entry.streaming && entry.turnStartedAt) ||
    entry.lastMessageAt ||
    entry.modified ||
    entry.lastUserMessageAt
  const hasTimestamp = isValidSidebarTimestamp(timestamp)
  const asker = summary?.asker
  const lastMessagePreview = showAgentPreviews
    ? (asker?.key !== entryKey && asker?.question) ||
      entry.lastMessagePreview?.trim() ||
      ""
    : ""
  const project = entry.cwd?.trim() || entry.path?.trim() || ""
  const isPinned = pinnedAgentKeys.includes(entryKey)
  const hasIcon = tab ? tab.isMain : isPinned
  const folder =
    tab || mainSummary || isNoProject(project) ? "" : formatFolderName(project)
  const placeLabel = [folder, machineLabel].filter(Boolean).join(" · ")
  const subagentsLabel = subagents
    ? [
        subagents.count === 1 ? "1 subagent" : `${subagents.count} subagents`,
        subagents.working && `${subagents.working} working`,
        subagents.asks && "one waits for your answer",
      ]
        .filter(Boolean)
        .join(", ")
    : ""
  const exactTimestamp =
    hasTimestamp && timestamp ? new Date(timestamp).toLocaleString() : undefined
  const showUnread = Boolean(entry.unread) && !entry.streaming
  const { onDeleteAgent } = agentActions
  const status = agentRowStatus(entry, subagents)
  const canArchive = Boolean(
    onDeleteAgent &&
    entry.path &&
    !entry.optimistic &&
    !isMobile &&
    (status === "done" || status === "idle")
  )
  const isOneLine = !placeLabel && !entry.worktreeBranch && !lastMessagePreview
  const fadeUnderArchive =
    canArchive &&
    (entry.worktreeBranch
      ? "[--archive-width:2.75rem]"
      : "[--archive-width:1.25rem]") +
      " " +
      FADE_UNDER_ARCHIVE
  const agentButton = (
    <SidebarMenuButton
      type="button"
      {...(tab
        ? { "data-project-tab-agent": entryKey }
        : {
            "data-sidebar-agent-item": true,
            "data-agent-key": entryKey,
            "data-agent-machine": machineId,
            "data-current-agent": shownInSidebar === "agent" ? "" : undefined,
          })}
      aria-current={tab && isActive ? "page" : undefined}
      isActive={isActive || isSelected}
      className={cn(
        "relative h-auto min-w-0 items-start gap-2 py-2 pr-(--sidebar-item-pad) pl-(--agent-text-left)",
        isActive || isSelected
          ? "bg-sidebar-accent text-sidebar-accent-foreground"
          : "group-hover/agent:bg-sidebar-accent/50 group-hover/agent:text-sidebar-accent-foreground"
      )}
      onClick={(event) => {
        agentActions.onAgentClick?.(entry, {
          multiSelectKey: !tab && isSidebarMultiSelectModifier(event),
          shiftKey: !tab && event.shiftKey,
        })
        if (isMobile) {
          setOpenMobile(false)
        }
      }}
    >
      <AgentStatusIcon
        entry={summary?.mark ?? entry}
        hasJobDot={shownAgentJobs(entry.jobs).length > 0}
        subagents={summary ? undefined : subagents}
      />
      {hasIcon ? (
        <ProjectIcon
          project={project}
          agent={tab || mainSummary ? undefined : entry}
          className="mt-0.5 size-8.5 rounded-[7px]"
        />
      ) : null}
      <span className="flex min-w-0 flex-1 items-start gap-2">
        <span
          className={cn(
            "flex min-w-0 flex-1 flex-col gap-0.5",
            hasIcon && isOneLine && "pt-2"
          )}
        >
          <span className="flex min-w-0 items-center gap-2">
            <span className="min-w-0 flex-1 truncate font-medium">
              {entry.title}
            </span>
            {subagents ? (
              <SubagentCount
                aria-hidden="true"
                count={subagents.count}
                className="invisible"
              />
            ) : null}
            {agentNumber > 0 ? (
              <Kbd aria-hidden="true" className="invisible shrink-0">
                {agentNumberLabel}
              </Kbd>
            ) : hasTimestamp ? (
              <SidebarAgentTime
                aria-hidden="true"
                value={timestamp}
                className="invisible shrink-0 text-[11px] font-normal"
              />
            ) : null}
          </span>
          {placeLabel || entry.worktreeBranch ? (
            <span
              className={cn(
                "flex min-w-0 items-center gap-1 text-[11px] font-normal text-muted-foreground",
                fadeUnderArchive
              )}
            >
              {placeLabel ? (
                <span className="truncate">{placeLabel}</span>
              ) : null}
              {entry.worktreeBranch ? (
                <>
                  <GitForkIcon
                    className={cn("size-3 shrink-0", placeLabel && "ml-1")}
                    aria-label="Worktree"
                  />
                  <span className="truncate">{entry.worktreeBranch}</span>
                </>
              ) : null}
            </span>
          ) : null}
          {lastMessagePreview ? (
            <span className="min-w-0 truncate text-[11px] font-normal text-muted-foreground">
              {lastMessagePreview}
            </span>
          ) : null}
        </span>
      </span>
    </SidebarMenuButton>
  )

  const agentTrailingControls = (
    <span
      className={cn(
        "absolute top-(--sidebar-row-icon-top) right-(--sidebar-item-pad) z-10 flex min-w-4 items-center justify-end gap-2 empty:hidden",
        canArchive &&
          isOneLine &&
          "group-hover/agent:opacity-0 group-has-[[data-agent-archive]_:focus-visible]/agent:opacity-0 [@media(hover:none)]:opacity-100"
      )}
    >
      {subagents ? (
        <TitleTooltip title={subagentsLabel} side="right">
          <SubagentCount
            aria-label={subagentsLabel}
            count={subagents.count}
            className={
              subagents.asks ? "text-amber-500" : "text-muted-foreground"
            }
          />
        </TitleTooltip>
      ) : null}
      {agentNumber > 0 ? (
        <Kbd>{agentNumberLabel}</Kbd>
      ) : hasTimestamp ? (
        <TitleTooltip
          title={isMobile ? undefined : exactTimestamp}
          side="right"
          align="center"
        >
          <SidebarAgentTime
            value={timestamp}
            className="shrink-0 text-[11px] font-normal text-muted-foreground"
          />
        </TitleTooltip>
      ) : null}
    </span>
  )

  return (
    <SidebarMenuItem data-pin-row={tab ? undefined : ""}>
      <AgentContextMenu
        entry={entry}
        pinnedAgentKeys={pinnedAgentKeys}
        moveTargetProjects={moveTargetProjects}
        actions={agentActions}
      >
        <div
          {...rowProps}
          ref={(element) => {
            rowRef.current = element
            rowProps?.ref(element)
          }}
          className={cn("group/agent relative", rowProps?.className)}
          style={
            (hasIcon && isOneLine
              ? CENTERED_ROW_STYLE
              : AGENT_ROW_STYLE) as React.CSSProperties
          }
        >
          {agentButton}
          <SidebarAgentJobBadge
            entry={entry}
            corner={Boolean(
              summary
                ? agentRowStatus(summary.mark, undefined) !== "idle"
                : entry.needsInput ||
                    entry.streaming ||
                    entry.waiting ||
                    showUnread
            )}
          />
          {agentTrailingControls}
          {canArchive ? (
            <span
              data-agent-archive=""
              className={cn(
                "absolute right-0.5 z-10 flex opacity-0 group-hover/agent:opacity-100 has-focus-visible:opacity-100 [@media(hover:none)]:hidden",
                isOneLine
                  ? "top-[calc(var(--sidebar-row-icon-top)-0.25rem)]"
                  : "top-6.5"
              )}
            >
              {entry.worktreeBranch ? (
                <IconAction
                  size="icon-xs"
                  tooltipSide="right"
                  className={ARCHIVE_BUTTON_CLASS}
                  label="Archive and remove worktree…"
                  icon={<FolderXIcon />}
                  onClick={() =>
                    onDeleteAgent?.(entry, { removeWorktree: true })
                  }
                />
              ) : null}
              <IconAction
                size="icon-xs"
                tooltipSide="right"
                className={ARCHIVE_BUTTON_CLASS}
                label="Archive"
                icon={<ArchiveIcon />}
                onClick={() => onDeleteAgent?.(entry)}
              />
            </span>
          ) : null}
        </div>
      </AgentContextMenu>
    </SidebarMenuItem>
  )
}

function SubagentCount({
  count,
  className,
  ...props
}: React.ComponentProps<"span"> & { count: number }) {
  return (
    <span
      {...props}
      data-subagent-count=""
      className={cn(
        "flex shrink-0 items-center gap-0.5 text-[11px] font-normal tabular-nums",
        className
      )}
    >
      <BotIcon aria-hidden="true" className="size-3" />
      {count}
    </span>
  )
}

type ProjectAgentsState = {
  entriesByKey: Map<string, AgentListEntry>
  projectByKey: Map<string, string>
  agentTree: AgentTree
  lastUseByProject: Record<string, number>
  loading: boolean
}

export type ProjectAgentsStore = SmithStore<ProjectAgentsState> & {
  setData: (
    agentsByProject: Record<string, Array<AgentListEntry>>,
    loading: boolean
  ) => void
}

function sameProjectAgentEntry(
  left: AgentListEntry | undefined,
  right: AgentListEntry | undefined
) {
  if (left === right) return true
  if (!left || !right) return false

  return (
    left.path === right.path &&
    left.id === right.id &&
    left.cwd === right.cwd &&
    Boolean(left.main) === Boolean(right.main) &&
    left.name === right.name &&
    left.title === right.title &&
    left.modified === right.modified &&
    left.lastUserMessageAt === right.lastUserMessageAt &&
    left.lastMessageAt === right.lastMessageAt &&
    left.turnStartedAt === right.turnStartedAt &&
    left.lastMessagePreview === right.lastMessagePreview &&
    left.messageCount === right.messageCount &&
    JSON.stringify(left.contextUsage ?? null) ===
      JSON.stringify(right.contextUsage ?? null) &&
    Boolean(left.streaming) === Boolean(right.streaming) &&
    Boolean(left.unread) === Boolean(right.unread) &&
    Boolean(left.needsInput) === Boolean(right.needsInput) &&
    left.question === right.question &&
    left.waiting === right.waiting &&
    sameAgentJobs(left.jobs, right.jobs) &&
    left.parent === right.parent &&
    left.worktreeBranch === right.worktreeBranch &&
    Boolean(left.optimistic) === Boolean(right.optimistic)
  )
}

function sameAgentJobs(
  left: Array<AgentJob> | undefined,
  right: Array<AgentJob> | undefined
) {
  if (left === right) return true
  if (!left || !right || left.length !== right.length) return false
  return left.every((job, index) => {
    const other = right[index]
    return (
      job.id === other.id &&
      job.name === other.name &&
      job.state === other.state &&
      job.endedAt === other.endedAt
    )
  })
}

const AGENT_STATUS_ICON_CLASS =
  "absolute top-(--sidebar-row-icon-top) left-(--agent-slot-left) flex size-(--sidebar-icon) items-center justify-center"

const AGENT_ROW_STYLE = {
  "--agent-slot-left": "var(--sidebar-item-pad)",
  "--agent-text-left":
    "calc(var(--agent-slot-left) + var(--sidebar-icon) + var(--sidebar-gap))",
}

const CENTERED_ROW_STYLE = {
  ...AGENT_ROW_STYLE,
  "--sidebar-row-icon-top": "1.125rem",
}

function buildProjectAgentsState(
  agentsByProject: Record<string, Array<AgentListEntry>>,
  loading: boolean
): ProjectAgentsState {
  const entriesByKey = new Map<string, AgentListEntry>()
  const projectByKey = new Map<string, string>()
  const lastUseByProject: Record<string, number> = {}
  for (const [project, agents] of Object.entries(agentsByProject)) {
    lastUseByProject[project] = Math.max(0, ...agents.map(agentPromptTime))
    for (const entry of agents) {
      const entryKey = agentListEntryKey(entry)
      if (!entryKey || entriesByKey.has(entryKey)) continue
      entriesByKey.set(entryKey, entry)
      projectByKey.set(entryKey, project)
    }
  }
  return {
    entriesByKey,
    projectByKey,
    agentTree: buildAgentTree(entriesByKey.values()),
    lastUseByProject,
    loading,
  }
}

function sameProjectAgentsState(
  left: ProjectAgentsState,
  right: ProjectAgentsState
) {
  if (left.loading !== right.loading) return false
  if (left.entriesByKey.size !== right.entriesByKey.size) return false
  for (const [entryKey, entry] of left.entriesByKey)
    if (
      left.projectByKey.get(entryKey) !== right.projectByKey.get(entryKey) ||
      !sameProjectAgentEntry(entry, right.entriesByKey.get(entryKey))
    )
      return false
  const projects = Object.keys(left.lastUseByProject)
  return (
    projects.length === Object.keys(right.lastUseByProject).length &&
    projects.every(
      (project) =>
        left.lastUseByProject[project] === right.lastUseByProject[project]
    )
  )
}

export function createProjectAgentsStore(
  agentsByProject: Record<string, Array<AgentListEntry>> = {}
): ProjectAgentsStore {
  const store = createSmithStore<ProjectAgentsState>(
    buildProjectAgentsState(agentsByProject, false),
    sameProjectAgentsState
  ) as ProjectAgentsStore

  Object.assign(store, {
    setData(nextAgentsByProject, loading) {
      setStoreState(
        store,
        buildProjectAgentsState(nextAgentsByProject, loading)
      )
    },
  } satisfies Omit<ProjectAgentsStore, keyof SmithStore<ProjectAgentsState>>)

  return store
}

export function useSubagentCount(store: ProjectAgentsStore, entryKey: string) {
  return useSelector(
    store,
    (state) => state.agentTree.subagentsByKey.get(entryKey),
    {
      compare: (left, right) =>
        left?.count === right?.count &&
        left?.working === right?.working &&
        left?.asks === right?.asks,
    }
  )
}

export function useProjectAgentEntry(
  store: ProjectAgentsStore,
  entryKey: string
) {
  return useSelector(store, (state) => state.entriesByKey.get(entryKey), {
    compare: sameProjectAgentEntry,
  })
}

const OLDER_STEP = 20

type AgentListsView = {
  pinned: Array<AgentRow>
  recent: Array<AgentRow>
  olderCount: number
  loading: boolean
}

export function useProjectRows(sources: Array<SidebarAgentSource>) {
  const snapshot = React.useSyncExternalStore(
    subscribeAll([...sources.map(({ store }) => store), pinOrderStore()]),
    () =>
      JSON.stringify({
        rows: projectRows(
          sources.map((source) => ({
            ...rowSourceOf(source),
            projects: source.projects,
          })),
          pinOrderStore().state
        ),
        loading: sources.some(({ store }) => store.state.loading),
      })
  )
  return JSON.parse(snapshot) as { rows: Array<ProjectRow>; loading: boolean }
}

export function useProjectAgentLists(
  source: SidebarAgentSource,
  project: string,
  older: number
) {
  const snapshot = React.useSyncExternalStore(
    subscribeAll([source.store, pinOrderStore()]),
    () => {
      const rowSource = rowSourceOf(source)
      const mainKey = projectSummaries(rowSource, pinOrderStore().state).get(
        project
      )?.mainKey
      return JSON.stringify({
        mainKey,
        ...projectAgentLists(rowSource, project, { mainKey, older }),
      })
    }
  )
  return JSON.parse(snapshot) as ReturnType<typeof projectAgentLists> & {
    mainKey?: string
  }
}

export function mainAgentOf(machineId: string, project: string) {
  const source = sidebarAgentSources.state.get(machineId)
  if (!source) return undefined
  const key = projectSummaries(rowSourceOf(source), pinOrderStore().state).get(
    project
  )?.mainKey
  return key ? source.store.state.entriesByKey.get(key) : undefined
}

export function projectOfAgentId(machineId: string, agentId?: string) {
  const source = sidebarAgentSources.state.get(machineId)
  const key = agentId && source?.store.state.agentTree.keyById.get(agentId)
  const project = source && key && projectOfAgent(rowSourceOf(source), key)
  return project && !isNoProject(project) ? project : ""
}

const NO_STORE = {
  subscribe: (_listener: () => void) => ({ unsubscribe: () => {} }),
}

export function useShownProject({
  machineId,
  agentId,
  agentProject,
  startProject,
}: {
  machineId: string
  agentId: string | undefined
  agentProject: string
  startProject: string
}): ShownProject {
  const source = useSidebarAgentSource(machineId)
  const snapshot = React.useSyncExternalStore(
    subscribeAll([source?.store ?? NO_STORE, pinOrderStore()]),
    () => {
      const project = agentId
        ? projectOfAgentId(machineId, agentId) || agentProject
        : startProject
      if (!project || isNoProject(project)) return ""
      const summary =
        source &&
        projectSummaries(rowSourceOf(source), pinOrderStore().state).get(
          project
        )
      const tree = source?.store.state.agentTree
      const key = agentId && tree?.keyById.get(agentId)
      const entry = key && source?.store.state.entriesByKey.get(key)
      return JSON.stringify({
        project,
        isStart: !agentId && !summary?.mainKey,
        isMain: Boolean(key) && summary?.mainKey === key,
        canBecomeMain: Boolean(entry && !entry.main && canBeMainAgent(entry)),
        hasMain: Boolean(summary?.mainKey),
        hasAgents: Boolean(summary),
      } satisfies ShownProject)
    }
  )
  return snapshot ? (JSON.parse(snapshot) as ShownProject) : NO_SHOWN_PROJECT
}

export function rowSourceOf({
  machineId,
  store,
  pinnedAgentKeys,
}: SidebarAgentSource) {
  return agentRowSource(machineId, store, pinnedAgentKeys)
}

export function useAgentLists(sources: Array<SidebarAgentSource>, older = 0) {
  const snapshot = React.useSyncExternalStore(
    (listener) => {
      const subscriptions = sources.map(({ store }) =>
        store.subscribe(listener)
      )
      subscriptions.push(pinOrderStore().subscribe(listener))
      return () => {
        for (const subscription of subscriptions) subscription.unsubscribe()
      }
    },
    () => {
      const view: AgentListsView = {
        ...agentLists(sources.map(rowSourceOf), {
          now: Date.now(),
          older,
          pinOrder: pinOrderStore().state,
        }),
        loading: sources.some(({ store }) => store.state.loading),
      }
      return JSON.stringify(view)
    }
  )
  return JSON.parse(snapshot) as AgentListsView
}

function AgentListSection({
  title,
  collapseKey,
  rows,
  sources,
  machines,
  children,
}: {
  title: string
  collapseKey: string
  rows: Array<AgentRow>
  sources: Array<SidebarAgentSource>
  machines: Array<MachineInfo>
  children?: React.ReactNode
}) {
  const store = collapsedSectionStore()
  const open = useSelector(store, (state) => !state[collapseKey])
  const { dragging, over, line } = usePinDrop(rows)
  const isPinned = collapseKey === PINNED_COLLAPSE_KEY
  const takesDrop = isPinned && dragging
  if (rows.length === 0 && !takesDrop) return null
  const Chevron = open ? ChevronDownIcon : ChevronRightIcon
  return (
    <Collapsible
      open={open || takesDrop}
      onOpenChange={(next) => store.setCollapsed(collapseKey, !next)}
      data-sidebar-agent-group=""
      data-sidebar-section={title.toLowerCase()}
    >
      <SidebarGroup className="py-1">
        <SidebarGroupLabel>
          <CollapsibleTrigger
            type="button"
            className="group/section flex min-w-0 flex-1 cursor-default items-center gap-1 self-stretch text-left outline-hidden"
          >
            <span className="min-w-0 truncate">{title}</span>
            <Chevron
              className={cn(
                "size-3.5 shrink-0",
                open &&
                  "opacity-0 transition-opacity group-hover/section:opacity-100 group-focus-visible/section:opacity-100"
              )}
            />
          </CollapsibleTrigger>
        </SidebarGroupLabel>
      </SidebarGroup>
      <CollapsibleContent>
        <SidebarGroup className="py-0">
          <SidebarMenu>
            {rows.map(({ machineId, key }, index) => {
              const source = sources.find(
                (item) => item.machineId === machineId
              )
              return source ? (
                <React.Fragment key={`${machineId}\n${key}`}>
                  {takesDrop && line === index ? <PinDropLine /> : null}
                  <FlatAgentRow
                    entryKey={key}
                    source={source}
                    machine={machines.find(({ id }) => id === machineId)}
                  />
                </React.Fragment>
              ) : null
            })}
            {takesDrop && rows.length > 0 && line === rows.length ? (
              <PinDropLine />
            ) : null}
            {takesDrop && rows.length === 0 ? (
              <li
                className={cn(
                  "flex h-12 items-center justify-center rounded-md border border-dashed text-xs text-muted-foreground",
                  over && "border-primary bg-primary/10 text-sidebar-foreground"
                )}
              >
                Drop here to pin
              </li>
            ) : null}
          </SidebarMenu>
          {children}
        </SidebarGroup>
      </CollapsibleContent>
    </Collapsible>
  )
}

function FlatAgentRow({
  entryKey,
  source,
  machine,
}: {
  entryKey: string
  source: SidebarAgentSource
  machine: MachineInfo | undefined
}) {
  const elsewhere = source.machineId !== LOCAL_MACHINE_ID
  const rowProps = usePinDragRow(
    { machineId: source.machineId, key: entryKey },
    Boolean(source.agentActions.onPinAgentBefore)
  )
  return (
    <MachineProvider machineId={source.machineId}>
      <SidebarAgentJobsContext value={source.jobActions}>
        <SidebarAgentItem
          entryKey={entryKey}
          projectAgentsStore={source.store}
          activeAgentStore={source.activeAgentStore}
          selectedAgentKeyStore={source.selectedAgentKeyStore}
          pinnedAgentKeys={source.pinnedAgentKeys}
          machineLabel={elsewhere ? machine?.label : undefined}
          moveTargetProjects={source.moveTargetProjects}
          rowProps={rowProps}
          {...source.agentActions}
        />
      </SidebarAgentJobsContext>
    </MachineProvider>
  )
}

export function ProjectTabAgentRow({
  entryKey,
  source,
  tab,
}: {
  entryKey: string
  source: SidebarAgentSource
  tab: NonNullable<SidebarAgentItemProps["tab"]>
}) {
  return (
    <SidebarAgentJobsContext value={source.jobActions}>
      <SidebarAgentItem
        entryKey={entryKey}
        projectAgentsStore={source.store}
        activeAgentStore={source.activeAgentStore}
        selectedAgentKeyStore={source.selectedAgentKeyStore}
        pinnedAgentKeys={source.pinnedAgentKeys}
        moveTargetProjects={source.moveTargetProjects}
        tab={tab}
        {...source.agentActions}
      />
    </SidebarAgentJobsContext>
  )
}

export function SidebarAgentLists({
  machines,
  shownMachineId,
}: {
  machines: Array<MachineInfo>
  shownMachineId: string
}) {
  const sources = useOrderedAgentSources(machines)
  const [older, setOlder] = React.useState(0)
  const { pinned, recent, olderCount, loading } = useAgentLists(sources, older)
  const altKeyHeld = useAltKeyHeld()
  const showLess = older > 0 && (altKeyHeld || olderCount === 0)
  const lists = { sources, machines }
  if (pinned.length + recent.length === 0) {
    if (sources.length === 0 || loading) return null
    return sources.some((source) => source.projects.length > 0) ? (
      <p className="p-4 text-sm text-muted-foreground">
        Agents without a project appear here.
      </p>
    ) : (
      <AddFirstProjectButton
        onClick={() =>
          queueMachineAction(shownMachineId, { type: "add-project" })
        }
      />
    )
  }
  return (
    <PinDragArea
      pinned={pinned}
      sources={sources}
      onPin={() =>
        collapsedSectionStore().setCollapsed(PINNED_COLLAPSE_KEY, false)
      }
    >
      <AgentListSection
        {...lists}
        title="Pinned"
        collapseKey={PINNED_COLLAPSE_KEY}
        rows={pinned}
      />
      <AgentListSection
        {...lists}
        title="Recent"
        collapseKey={RECENT_COLLAPSE_KEY}
        rows={recent}
      >
        {olderCount > 0 || showLess ? (
          <SidebarRowButton
            className="pl-[calc(var(--sidebar-item-pad)+var(--sidebar-icon)+var(--sidebar-gap))] text-muted-foreground"
            onClick={() => setOlder(showLess ? 0 : older + OLDER_STEP)}
          >
            {showLess ? "Show less" : "Show older"}
          </SidebarRowButton>
        ) : null}
      </AgentListSection>
    </PinDragArea>
  )
}

type ArchivedAgentsAccess = {
  jobAgents: number
  open: () => void
}

function archivedJobsText(agents: number) {
  if (agents === 0) return ""
  return agents === 1 ? "1 runs a job" : `${agents} run jobs`
}

type AppSidebarHeaderProps = {
  onCreateAgent: () => void
  onOpenAgentsDialog: () => void
  archived: ArchivedAgentsAccess
}

function AppSidebarHeader({
  onCreateAgent,
  onOpenAgentsDialog,
  archived,
}: AppSidebarHeaderProps) {
  const { isMobile } = useSidebar()
  const machineId = useMachineId()
  return (
    <>
      <div className="flex h-12 shrink-0 items-center gap-1 border-b border-border/70 py-(--sidebar-gutter) pr-(--sidebar-gutter) pl-[calc(var(--sidebar-gutter)+var(--sidebar-item-pad))] md:pl-[calc(var(--sidebar-gutter)+2.5rem)]">
        <SmithMark className="h-2.75 w-5 shrink-0 text-sidebar-foreground" />
        <span className="ml-1.5 min-w-0 truncate text-sm font-semibold tracking-wide text-sidebar-foreground">
          Smith
        </span>
        <span className="ml-auto flex shrink-0 items-center gap-1">
          <SearchAgentsButton onOpenAgentsDialog={onOpenAgentsDialog} />
          {isMobile ? <SidebarMoreMenu archived={archived} /> : null}
        </span>
      </div>
      <div className="flex shrink-0 flex-col gap-1 border-b border-border/70 p-(--sidebar-gutter)">
        <SidebarRowButton onClick={onCreateAgent}>
          <SquarePenIcon />
          New agent
        </SidebarRowButton>
        <div
          key={`inbox:${machineId}`}
          ref={sidebarSlotRef("inbox", machineId)}
          className="flex flex-col gap-1"
        />
        <div
          key={`overview:${machineId}`}
          ref={sidebarSlotRef("overview", machineId)}
          className="contents"
        />
        <div
          key={`projects:${machineId}`}
          ref={sidebarSlotRef("projects", machineId)}
          className="contents"
        />
      </div>
    </>
  )
}

export function SidebarRowButton({
  className,
  ...props
}: React.ComponentProps<typeof Button>) {
  return (
    <Button
      variant="ghost"
      className={cn(
        "h-(--sidebar-item-size) w-full justify-start gap-(--sidebar-gap) border-0 px-(--sidebar-item-pad) font-normal text-sidebar-foreground hover:bg-sidebar-accent/50 hover:text-sidebar-accent-foreground",
        className
      )}
      {...props}
    />
  )
}

function SidebarStripButtons({
  onCreateAgent,
  onOpenAgentsDialog,
}: Pick<AppSidebarHeaderProps, "onCreateAgent" | "onOpenAgentsDialog">) {
  const machineId = useMachineId()
  return (
    <>
      <TitleTooltip
        title="New agent"
        group={stripTooltips}
        kbd={formatShortcutLabel(appShortcut("N"))}
      >
        <Button
          variant="ghost"
          size="icon"
          className="hover:bg-sidebar-accent/50 hover:text-sidebar-accent-foreground"
          aria-label="New agent"
          onClick={onCreateAgent}
        >
          <SquarePenIcon />
        </Button>
      </TitleTooltip>
      <div
        key={`strip-inbox:${machineId}`}
        ref={sidebarSlotRef("strip-inbox", machineId)}
        className="flex flex-col gap-1"
      />
      <div
        key={`strip-overview:${machineId}`}
        ref={sidebarSlotRef("strip-overview", machineId)}
        className="contents"
      />
      <div
        key={`strip-projects:${machineId}`}
        ref={sidebarSlotRef("strip-projects", machineId)}
        className="contents"
      />
      <SearchAgentsButton
        onOpenAgentsDialog={onOpenAgentsDialog}
        side="right"
      />
    </>
  )
}

function SearchAgentsButton({
  onOpenAgentsDialog,
  side,
}: Pick<AppSidebarHeaderProps, "onOpenAgentsDialog"> & {
  side?: "right"
}) {
  const { isMobile, setOpenMobile } = useSidebar()
  return (
    <TitleTooltip
      title="Search agents"
      group={side === "right" ? stripTooltips : undefined}
      kbd={formatShortcutLabel(appShortcut("S"))}
    >
      <Button
        variant="ghost"
        size="icon"
        className="hover:bg-sidebar-accent/50 hover:text-sidebar-accent-foreground"
        aria-label="Search agents"
        onClick={() => {
          if (isMobile) setOpenMobile(false)
          onOpenAgentsDialog()
        }}
      >
        <SearchIcon />
      </Button>
    </TitleTooltip>
  )
}

function SidebarButtonMark({ urgent }: { urgent: boolean }) {
  return (
    <span
      aria-hidden="true"
      data-sidebar-button-mark
      className={cn(
        "absolute top-1.5 right-1.5 size-1.5 rounded-full",
        urgent ? "bg-destructive" : "bg-primary"
      )}
    />
  )
}

function SidebarMoreMenu({
  archived,
  inFooter = false,
  side,
}: Pick<AppSidebarHeaderProps, "archived"> & {
  inFooter?: boolean
  side?: "right" | "top"
}) {
  const machineId = useMachineId()
  const updateReady = useServerUpdateReady(machineId)
  const machinesAttention = useMachinesAttention()
  const attention = inFooter ? undefined : machinesAttention
  const news = [attention, updateReady && "update ready"]
    .filter(Boolean)
    .join(", ")
  const opensPaletteRef = React.useRef(false)
  return (
    <DropdownMenu>
      <TitleTooltip
        title={news ? `More: ${news}` : "More"}
        side={side}
        group={side === "right" ? stripTooltips : undefined}
      >
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              size="icon"
              aria-label={news ? `More, ${news}` : "More"}
              className="relative hover:bg-sidebar-accent/50 hover:text-sidebar-accent-foreground"
            />
          }
        >
          <EllipsisIcon />
          {news ? <SidebarButtonMark urgent={Boolean(attention)} /> : null}
        </DropdownMenuTrigger>
      </TitleTooltip>
      <DropdownMenuContent
        side={side}
        align={side === "top" ? "start" : "end"}
        className="w-56"
        finalFocus={() => {
          const opensPalette = opensPaletteRef.current
          opensPaletteRef.current = false
          return !opensPalette
        }}
      >
        {inFooter ? null : (
          <SidebarFooterMenuItems
            archived={archived}
            machinesAttention={machinesAttention}
            onOpenMachines={() => {
              opensPaletteRef.current = true
            }}
          />
        )}
        <SmithMenuItems />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function SidebarFooterMenuItems({
  archived,
  machinesAttention,
  onOpenMachines,
}: Pick<AppSidebarHeaderProps, "archived"> & {
  machinesAttention: string | undefined
  onOpenMachines: () => void
}) {
  const { isMobile, setOpenMobile } = useSidebar()
  const machineId = useMachineId()
  const closeSheet = () => {
    if (isMobile) setOpenMobile(false)
  }
  return (
    <>
      <DropdownMenuItem
        onClick={() => {
          closeSheet()
          archived.open()
        }}
      >
        <ArchiveIcon />
        Archived agents
        {archived.jobAgents > 0 ? (
          <span className="ml-auto flex items-center gap-1.5 text-xs text-muted-foreground">
            <span className="size-1.5 rounded-full bg-success" />
            {archivedJobsText(archived.jobAgents)}
          </span>
        ) : null}
      </DropdownMenuItem>
      <DropdownMenuItem
        aria-label={["Machines", machinesAttention].filter(Boolean).join(", ")}
        data-machines-button
        onPointerEnter={preloadMachinesPalette}
        onClick={() => {
          onOpenMachines()
          closeSheet()
          openMachinesPalette()
        }}
      >
        <ServerIcon />
        Machines
        {machinesAttention ? (
          <span
            aria-hidden="true"
            className="size-2 rounded-full bg-destructive"
          />
        ) : null}
        <DropdownMenuShortcut>
          {formatShortcutLabel(appShortcut("U"))}
        </DropdownMenuShortcut>
      </DropdownMenuItem>
      <DropdownMenuItem
        onClick={() => {
          closeSheet()
          queueMachineAction(machineId, { type: "open-commands" })
        }}
      >
        <CommandIcon />
        Commands
        <DropdownMenuShortcut>
          {formatShortcutLabel(commandPaletteShortcut)}
        </DropdownMenuShortcut>
      </DropdownMenuItem>
      <DropdownMenuItem
        onClick={() => {
          closeSheet()
          queueMachineAction(machineId, { type: "open-settings" })
        }}
      >
        <SettingsIcon />
        Settings
        <DropdownMenuShortcut>
          {formatShortcutLabel(appShortcut(","))}
        </DropdownMenuShortcut>
      </DropdownMenuItem>
      <DropdownMenuSeparator />
    </>
  )
}

function SidebarFooterButtons({
  archived,
}: Pick<AppSidebarHeaderProps, "archived">) {
  const archivedJobs = archivedJobsText(archived.jobAgents)
  const machinesAttention = useMachinesAttention()
  const machineId = useMachineId()
  return (
    <span className="flex items-center gap-1">
      <SidebarFooterButton
        title={["Archived agents", archivedJobs].filter(Boolean).join(", ")}
        tooltip={
          archivedJobs ? `Archived agents: ${archivedJobs}` : "Archived agents"
        }
        onClick={archived.open}
      >
        <ArchiveIcon />
        {archivedJobs ? (
          <span
            aria-hidden="true"
            className="absolute top-1.5 right-1.5 size-1.5 rounded-full bg-success"
          />
        ) : null}
      </SidebarFooterButton>
      <SidebarFooterButton
        title={["Machines", machinesAttention].filter(Boolean).join(", ")}
        tooltip={
          machinesAttention ? `Machines: ${machinesAttention}` : "Machines"
        }
        kbd={formatShortcutLabel(appShortcut("U"))}
        data-machines-button
        onPointerEnter={preloadMachinesPalette}
        onClick={() => openMachinesPalette()}
      >
        <ServerIcon />
        {machinesAttention ? <SidebarButtonMark urgent /> : null}
      </SidebarFooterButton>
      <SidebarFooterButton
        title="Commands"
        kbd={formatShortcutLabel(commandPaletteShortcut)}
        onClick={() => queueMachineAction(machineId, { type: "open-commands" })}
      >
        <CommandIcon />
      </SidebarFooterButton>
      <SidebarFooterButton
        title="Settings"
        kbd={formatShortcutLabel(appShortcut(","))}
        onClick={() => queueMachineAction(machineId, { type: "open-settings" })}
      >
        <SettingsIcon />
      </SidebarFooterButton>
      <SidebarMoreMenu archived={archived} inFooter side="top" />
    </span>
  )
}

function SidebarFooterButton({
  title,
  tooltip = title,
  kbd,
  ...props
}: Omit<React.ComponentProps<typeof Button>, "title"> & {
  title: string
  tooltip?: string
  kbd?: string
}) {
  return (
    <TitleTooltip title={tooltip} side="top" kbd={kbd}>
      <Button
        variant="ghost"
        size="icon"
        className="relative hover:bg-sidebar-accent/50 hover:text-sidebar-accent-foreground"
        aria-label={title}
        {...props}
      />
    </TitleTooltip>
  )
}

const NO_MOVE_TARGET_PROJECTS: Array<string> = []

export function machineSummaryEntry(
  agent: MachineAgentSummary
): AgentListEntry {
  return {
    id: agent.id,
    path: `smith:${agent.id}`,
    ...(agent.family ? { family: agent.family } : {}),
    cwd: agent.project || agent.cwd,
    ...(agent.main ? { main: true } : {}),
    title: agent.title,
    ...(agent.lastMessageAt
      ? { lastMessageAt: new Date(agent.lastMessageAt).toISOString() }
      : {}),
    ...(agent.lastUserMessageAt
      ? {
          lastUserMessageAt: new Date(agent.lastUserMessageAt).toISOString(),
        }
      : {}),
    streaming: agent.busy,
    needsInput: agent.needsInput,
    ...(agent.question ? { question: agent.question } : {}),
    ...(agent.waiting ? { waiting: agent.waiting } : {}),
    ...(agent.jobs ? { jobs: agent.jobs } : {}),
    unread: isMachineAgentUnread(agent),
    ...(agent.parent ? { parent: agent.parent } : {}),
    ...(agent.worktreeBranch ? { worktreeBranch: agent.worktreeBranch } : {}),
    ...(agent.lastMessagePreview
      ? { lastMessagePreview: agent.lastMessagePreview }
      : {}),
    ...(agent.turnStartedAt
      ? { turnStartedAt: new Date(agent.turnStartedAt).toISOString() }
      : {}),
  }
}

function groupMachineAgents(
  machine: MachineInfo,
  projects = machine.summary?.projects ?? []
) {
  const summary = machine.summary
  const agentsByProject: Record<string, Array<AgentListEntry>> = {}
  for (const project of [...projects, NO_PROJECT]) agentsByProject[project] = []
  for (const agent of summary?.agents ?? []) {
    const project = agent.project || agent.cwd
    agentsByProject[project]?.push(machineSummaryEntry(agent))
  }
  return { projects, agentsByProject }
}

export function summaryAgentsByProject(
  summary: MachineInfo["summary"]
): Record<string, Array<AgentListEntry>> {
  const agentsByProject: Record<string, Array<AgentListEntry>> = {}
  for (const agent of summary?.agents ?? []) {
    const project = agent.project || agent.cwd
    ;(agentsByProject[project] ??= []).push(machineSummaryEntry(agent))
  }
  return agentsByProject
}

function readStoredMachineProjects(machineId: string) {
  const stored = readStoredSidebarProjects(machineId)
  return stored.hasStoredValue ? stored.projects : null
}

function useOtherMachineStoredSidebar(machineId: string, online: boolean) {
  const [keys, setKeys] = React.useState(() =>
    readStoredPinnedAgentKeys(machineId)
  )
  const [projects, setProjects] = React.useState(() =>
    readStoredMachineProjects(machineId)
  )

  React.useEffect(() => {
    if (!online) return
    const contextId = viewerContextIdForSummaries()
    if (contextId) startSidebarSync(machineId, contextId)
    refreshSidebarState(machineId)
    const refresh = () => {
      if (document.visibilityState === "visible") refreshSidebarState(machineId)
    }
    window.addEventListener("focus", refresh)
    document.addEventListener("visibilitychange", refresh)
    return () => {
      window.removeEventListener("focus", refresh)
      document.removeEventListener("visibilitychange", refresh)
    }
  }, [machineId, online])

  useSmithEvent(
    "smith:sidebar-state",
    ({ machineId: changedMachine, changed }) => {
      if (changedMachine !== machineId) return
      if (changed.includes("pinnedAgentKeys"))
        setKeys(readStoredPinnedAgentKeys(machineId))
      if (changed.includes("projects"))
        setProjects(readStoredMachineProjects(machineId))
    }
  )

  const change = (update: (current: Array<string>) => Array<string>) => {
    const next = update(readStoredPinnedAgentKeys(machineId))
    machineLocalStorageSetItem(
      machineId,
      PINNED_AGENTS_STORAGE_KEY,
      JSON.stringify(next)
    )
    setKeys(next)
  }

  const setStoredProjects = (next: Array<string>) => {
    machineLocalStorageSetItem(
      machineId,
      SIDEBAR_PROJECTS_STORAGE_KEY,
      JSON.stringify(next)
    )
    setProjects(next)
  }

  return {
    pinnedAgentKeys: keys,
    changePinnedKeys: change,
    storedProjects: projects,
    setStoredProjects,
  }
}

function useOtherMachineSidebar(machine: MachineInfo) {
  const { isMobile, setOpenMobile } = useSidebar()
  const {
    pinnedAgentKeys: storedPinnedKeys,
    changePinnedKeys,
    storedProjects,
    setStoredProjects,
  } = useOtherMachineStoredSidebar(machine.id, machine.state === "online")
  const projectList = storedProjects ?? machine.summary?.projects ?? []
  const grouped = groupMachineAgents(machine, projectList)
  const [stores] = React.useState(() => ({
    agents: createProjectAgentsStore(grouped.agentsByProject),
    active: createActiveSidebarAgentStore(),
    selected: createSelectedAgentKeyStore(),
  }))

  React.useEffect(() => {
    stores.agents.setData(grouped.agentsByProject, false)
  }, [grouped, stores])

  const online = machine.state === "online"
  const knownAgentKeys = new Set(
    Object.values(grouped.agentsByProject)
      .flat()
      .map((entry) => agentListEntryKey(entry))
  )
  const pinnedAgentKeys = storedPinnedKeys.filter((key) =>
    knownAgentKeys.has(key)
  )
  const [renameEntry, setRenameEntry] = React.useState<AgentListEntry>()
  const [archiveRequest, setArchiveRequest] = React.useState<{
    entry: AgentListEntry
    subagents: Array<AgentListEntry>
    removeWorktree: boolean
  }>()
  const archiveAgent = (
    entry: AgentListEntry,
    { removeWorktree = false }: { removeWorktree?: boolean } = {}
  ) => {
    if (entry.streaming) {
      toast.error(workingAgentsMessage([entry]))
      return
    }
    const subagents = workingSubagents(
      [entry],
      Object.values(grouped.agentsByProject).flat()
    )
    if (removeWorktree || subagents.length > 0) {
      setArchiveRequest({ entry, subagents, removeWorktree })
      return
    }
    void archiveOtherMachineAgent(machine.id, entry)
  }
  const openAgent = (entry: AgentListEntry) => {
    if (entry.id) openMachineAgent({ machineId: machine.id, agentId: entry.id })
  }
  const agentActions: SidebarAgentActions = online
    ? {
        onAgentClick: openAgent,
        onRenameAgent: setRenameEntry,
        onDeleteAgent: archiveAgent,
        onSetAgentUnread: (entry, unread) => {
          void setOtherMachineAgentsUnread(machine.id, [entry], unread)
        },
        onTogglePinnedAgent: (entry: AgentListEntry) => {
          const key = agentListEntryKey(entry)
          forgetPinPlace(machine.id, key)
          changePinnedKeys((current) =>
            current.includes(key)
              ? current.filter((other) => other !== key)
              : [key, ...current]
          )
        },
        onMakeMainAgent: (entry) => void makeMainAgent(machine.id, entry),
        onPinAgentBefore: (entry, before) =>
          changePinnedKeys((current) =>
            withPinBefore(current, agentListEntryKey(entry), before)
          ),
      }
    : { onAgentClick: openAgent }
  const jobActions: SidebarAgentJobsActions = {
    machineId: machine.id,
    openJob: (entry: AgentListEntry) => {
      if (isMobile) setOpenMobile(false)
      openAgent(entry)
    },
  }
  const projectActions: SidebarProjectActions = online
    ? {
        onMarkAgentsRead: (entries) =>
          setOtherMachineAgentsUnread(machine.id, entries, false),
        onAddProject: (project) =>
          setStoredProjects([
            project,
            ...projectList.filter((entry) => entry !== project),
          ]),
        onRemoveProject: (project) =>
          setStoredProjects(projectList.filter((entry) => entry !== project)),
      }
    : {}
  const dialogs = (
    <>
      <OtherMachineRenameDialog
        machineId={machine.id}
        machineLabel={machine.label}
        entry={renameEntry}
        onOpenChange={(open) => {
          if (!open) setRenameEntry(undefined)
        }}
      />
      <OtherMachineArchiveDialog
        machineId={machine.id}
        machineLabel={machine.label}
        entry={archiveRequest?.entry}
        subagents={archiveRequest?.subagents ?? []}
        removeWorktree={archiveRequest?.removeWorktree ?? false}
        onOpenChange={(open) => {
          if (!open) setArchiveRequest(undefined)
        }}
      />
    </>
  )

  return {
    grouped,
    stores,
    pinnedAgentKeys,
    agentActions,
    projectActions,
    jobActions,
    dialogs,
  }
}

function AddFirstProjectButton({ onClick }: { onClick: () => void }) {
  const { isMobile, setOpenMobile } = useSidebar()
  return (
    <SidebarGroup>
      <SidebarRowButton
        onClick={() => {
          if (isMobile) setOpenMobile(false)
          onClick()
        }}
      >
        <FolderPlusIcon />
        Add project…
      </SidebarRowButton>
    </SidebarGroup>
  )
}

type SidebarProjectActions = {
  onMarkAgentsRead?: MarkAgentsRead
  onAddProject?: (project: string) => void
  onRemoveProject?: (project: string) => void
}

const AGENT_ACTION_NAMES = [
  "onAgentClick",
  "onRenameAgent",
  "onDeleteAgent",
  "onSetAgentUnread",
  "onMoveAgent",
  "onMoveAgentAnyProject",
  "onTogglePinnedAgent",
  "onMakeMainAgent",
  "onPinAgentBefore",
] as const satisfies ReadonlyArray<keyof SidebarAgentActions>

const PROJECT_ACTION_NAMES = [
  "onMarkAgentsRead",
  "onAddProject",
  "onRemoveProject",
] as const satisfies ReadonlyArray<keyof SidebarProjectActions>

export type SidebarAgentSource = {
  machineId: string
  store: ProjectAgentsStore
  activeAgentStore: ActiveSidebarAgentStore
  selectedAgentKeyStore: SelectedAgentKeyStore
  projects: Array<string>
  pinnedAgentKeys: Array<string>
  moveTargetProjects: Array<string>
  agentActions: SidebarAgentActions
  projectActions: SidebarProjectActions
  jobActions: SidebarAgentJobsActions
}

const sidebarAgentSources = createSmithStore<
  ReadonlyMap<string, SidebarAgentSource>
>(new Map())

type AnyAction = (...args: Array<never>) => unknown

function stableActions<T extends Partial<Record<string, AnyAction>>>(
  names: ReadonlyArray<keyof T & string>,
  current: T,
  latest: () => T
): T {
  const result: Partial<Record<string, AnyAction>> = {}
  for (const name of names) {
    if (!current[name]) continue
    result[name] = (...args: Array<never>) =>
      (latest()[name] as AnyAction | undefined)?.(...args)
  }
  return result as T
}

function actionNames(actions: Record<string, unknown>) {
  return Object.keys(actions)
    .filter((name) => Boolean(actions[name]))
    .sort()
    .join()
}

function useRegisterSidebarAgentSource(source: SidebarAgentSource) {
  const latestRef = React.useRef(source)
  React.useLayoutEffect(() => {
    latestRef.current = source
  })
  const signature = [
    source.machineId,
    source.projects.join("\n"),
    source.pinnedAgentKeys.join("\n"),
    source.moveTargetProjects.join("\n"),
    actionNames(source.agentActions),
    actionNames(source.projectActions),
  ].join("\0")
  const { store, activeAgentStore, selectedAgentKeyStore } = source
  React.useLayoutEffect(() => {
    const current = latestRef.current
    const registered: SidebarAgentSource = {
      ...current,
      store,
      activeAgentStore,
      selectedAgentKeyStore,
      agentActions: stableActions(
        AGENT_ACTION_NAMES,
        current.agentActions,
        () => latestRef.current.agentActions
      ),
      projectActions: stableActions(
        PROJECT_ACTION_NAMES,
        current.projectActions,
        () => latestRef.current.projectActions
      ),
      jobActions: {
        machineId: current.machineId,
        openJob: (entry, job) =>
          latestRef.current.jobActions.openJob(entry, job),
      },
    }
    setStoreState(sidebarAgentSources, (sources) =>
      new Map(sources).set(registered.machineId, registered)
    )
    return () => {
      setStoreState(sidebarAgentSources, (sources) => {
        if (sources.get(registered.machineId) !== registered) return sources
        const next = new Map(sources)
        next.delete(registered.machineId)
        return next
      })
    }
  }, [signature, store, activeAgentStore, selectedAgentKeyStore])
}

export function useOrderedAgentSources(machines: Array<MachineInfo>) {
  const sources = useSelector(sidebarAgentSources, (value) => value)
  const order = machines.map((machine) => machine.id)
  return [
    ...order.flatMap((id) => {
      const source = sources.get(id)
      return source ? [source] : []
    }),
    ...[...sources.values()].filter(
      (source) => !order.includes(source.machineId)
    ),
  ]
}

export function useSidebarAgentSource(machineId: string) {
  return useSelector(sidebarAgentSources, (sources) => sources.get(machineId))
}

export function OtherMachineAgentSource({ machine }: { machine: MachineInfo }) {
  const {
    grouped,
    stores,
    pinnedAgentKeys,
    agentActions,
    projectActions,
    jobActions,
    dialogs,
  } = useOtherMachineSidebar(machine)
  useRegisterSidebarAgentSource({
    machineId: machine.id,
    store: stores.agents,
    activeAgentStore: stores.active,
    selectedAgentKeyStore: stores.selected,
    projects: grouped.projects,
    pinnedAgentKeys,
    moveTargetProjects: NO_MOVE_TARGET_PROJECTS,
    agentActions,
    projectActions,
    jobActions,
  })
  return dialogs
}

export function AppSidebar(props: AppSidebarProps) {
  return useAppSidebarView(props)
}

function useAppSidebarView({
  onOpenAgentsDialog,
  projects,
  projectAgentsStore,
  selectedAgentKeys,
  activeAgentId,
  activeAgentKey,
  pinnedAgentKeys,
  projectActions,
  onAgentClick,
  onRenameAgent: renameAgent,
  onDeleteAgent: deleteAgent,
  onSetAgentUnread,
  onMoveAgent,
  onMoveAgentAnyProject: moveAgentAnyProject,
  onTogglePinnedAgent,
  onMakeMainAgent,
  onPinAgentBefore,
  onCreateAgent,
  archived,
}: AppSidebarProps) {
  const machineId = useMachineId()
  const { isMobile, setOpenMobile } = useSidebar()
  const closingSheet = <Args extends Array<unknown>>(
    action: (...args: Args) => void
  ) => {
    return (...args: Args) => {
      if (isMobile) setOpenMobile(false)
      action(...args)
    }
  }
  const [selectedAgentKeyStore] = React.useState(createSelectedAgentKeyStore)
  const [activeAgentStore] = React.useState(createActiveSidebarAgentStore)

  React.useLayoutEffect(() => {
    selectedAgentKeyStore.setKeys(selectedAgentKeys)
  }, [selectedAgentKeyStore, selectedAgentKeys])

  React.useLayoutEffect(() => {
    activeAgentStore.setActive({
      agentId: activeAgentId,
      agentKey: activeAgentKey,
    })
  }, [activeAgentId, activeAgentKey, activeAgentStore])

  const topSlot = useSidebarSlot("top", machineId)
  const bottomSlot = useSidebarSlot("bottom", machineId)
  const stripTopSlot = useSidebarSlot("strip-top", machineId)
  const stripBottomSlot = useSidebarSlot("strip-bottom", machineId)
  useRegisterSidebarAgentSource({
    machineId,
    store: projectAgentsStore,
    activeAgentStore,
    selectedAgentKeyStore,
    projects,
    pinnedAgentKeys,
    moveTargetProjects: projects,
    agentActions: {
      onAgentClick,
      onRenameAgent: renameAgent && closingSheet(renameAgent),
      onDeleteAgent: deleteAgent && closingSheet(deleteAgent),
      onSetAgentUnread,
      onMoveAgent,
      onMoveAgentAnyProject:
        moveAgentAnyProject && closingSheet(moveAgentAnyProject),
      onTogglePinnedAgent,
      onMakeMainAgent,
      onPinAgentBefore,
    },
    projectActions,
    jobActions: {
      machineId,
      openJob: (entry: AgentListEntry, job: AgentJob) => {
        onAgentClick?.(entry, { multiSelectKey: false, shiftKey: false })
        if (isMobile) setOpenMobile(false)
        openJobTerminal(job.id, entry.id)
      },
    },
  })
  const portalsSlot = useSidebarSlot("portals", machineId)
  const shellPortalContainer = usePortalContainer()

  return (
    <PortalContainerProvider
      value={portalsSlot ?? shellPortalContainer ?? null}
    >
      {topSlot
        ? createPortal(
            <AppSidebarHeader
              onCreateAgent={onCreateAgent}
              onOpenAgentsDialog={onOpenAgentsDialog}
              archived={archived}
            />,
            topSlot
          )
        : null}
      {bottomSlot
        ? createPortal(<SidebarFooterButtons archived={archived} />, bottomSlot)
        : null}
      {stripTopSlot
        ? createPortal(
            <SidebarStripButtons
              onCreateAgent={onCreateAgent}
              onOpenAgentsDialog={onOpenAgentsDialog}
            />,
            stripTopSlot
          )
        : null}
      {stripBottomSlot
        ? createPortal(
            <SidebarMoreMenu archived={archived} side="right" />,
            stripBottomSlot
          )
        : null}
    </PortalContainerProvider>
  )
}
