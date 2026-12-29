import { SmithMark } from "@/components/smith-mark"
import * as React from "react"
import { useDragSensors } from "@/features/smith/drag-sensors"
import {
  agentWaitingLabel,
  PENDING_AGENTS_LABEL,
} from "@/features/smith/agent-waiting"
import { copyAgentId } from "@/features/smith/copy-agent-id"
import { createPortal } from "react-dom"

import {
  closestCenter,
  DndContext,
  DragOverlay,
  useDraggable,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
} from "@dnd-kit/core"
import {
  SortableContext,
  arrayMove,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable"
import { CSS } from "@dnd-kit/utilities"
import {
  ArchiveIcon,
  CommandIcon,
  EllipsisIcon,
  SettingsIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ClockIcon,
  EllipsisVerticalIcon,
  FolderIcon,
  FolderPlusIcon,
  GitForkIcon,
  MessageCircleQuestionIcon,
  PinIcon,
  SearchIcon,
  SquarePenIcon,
} from "lucide-react"

import { useMachinesAttention } from "@/features/smith/machines-page-state"
import {
  useWindowPage,
  useWindowPages,
  WINDOW_PAGES,
  type WindowPage,
} from "@/features/smith/window-pages"
import type { AgentJob, AgentListEntry } from "@/lib/smith/api"
import { Button } from "@/components/ui/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { TitleTooltip } from "@/components/ui/tooltip"
import {
  Empty,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from "@/components/ui/context-menu"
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
  SidebarGroupContent,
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
  PROJECT_AGENT_LOAD_MORE_COUNT,
  INITIAL_PROJECT_AGENT_RENDER_COUNT,
  PINNED_AGENTS_STORAGE_KEY,
  SIDEBAR_PROJECTS_STORAGE_KEY,
  readStoredPinnedAgentKeys,
  readStoredSidebarProjects,
  machineLocalStorageSetItem,
  agentListEntryKey,
} from "@/lib/smith"
import {
  collapsedProjectStoreFor,
  nextRenderCount,
  useGroupRenderCount,
  useGroupStatusFilter,
  type CollapsedProjectStore,
} from "@/features/smith/sidebar-view-state"
import {
  emitSmithEvent,
  openJobTerminal,
  useSmithEvent,
} from "@/features/smith/agent/events"
import {
  SidebarAgentJobBadge,
  SidebarAgentJobsContext,
  type SidebarAgentJobsActions,
} from "@/features/smith/sidebar-agent-jobs"
import {
  isAltChange,
  isMachineAgentUnread,
  useHasMachineGroups,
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
import { copyTextToClipboard } from "@/lib/clipboard"
import { toast } from "@/lib/smith/toast"
import {
  refreshSidebarState,
  startSidebarSync,
} from "@/features/smith/sidebar-sync"
import {
  SmithMenuItems,
  useServerUpdateReady,
} from "@/features/smith/server-restart"
import { ProjectIcon } from "@/features/smith/project-icon"
import { useSidebarAgentNumber } from "@/features/smith/sidebar-agent-numbers"
import {
  openMachine,
  openAgent as openMachineAgent,
  queueMachineAction,
} from "@/lib/smith/machine"
import {
  formatDisplayPath,
  formatFolderName,
} from "@/features/smith/app-shell-common"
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
import { useMachineId } from "@/lib/smith/machine-context"
import { stripTooltips } from "@/features/smith/sidebar-strip-tooltips"
import { sidebarSlotRef, useSidebarSlot } from "@/features/smith/sidebar-slots"
import { sortSidebarAgents } from "@/features/smith/agent-order"
import {
  buildAgentTree,
  pinnedAgentRows,
  pinnedAgentTreeKeys,
  samePinnedAgentRows,
  type AgentTree,
} from "@/features/smith/pinned-agent-tree"
import {
  filterProjectAgentsByStatus,
  agentMatchesStatusFilter,
  BUSY_STATUS_FILTERS,
  withBusyAgents,
  type AgentStatusFilter,
  type AgentStatusFilters,
  useAgentStatusFilter,
} from "@/features/smith/agent-status-filter"

const SIDEBAR_LOADING_SPINNER_DELAY_MS = 250
const SIDEBAR_TIME_MIN_DELAY_MS = 1000
const SIDEBAR_TIME_SECOND_MS = 1000
const SIDEBAR_TIME_MINUTE_MS = 60 * SIDEBAR_TIME_SECOND_MS
const SIDEBAR_TIME_HOUR_MS = 60 * SIDEBAR_TIME_MINUTE_MS
const SIDEBAR_TIME_DAY_MS = 24 * SIDEBAR_TIME_HOUR_MS
const SIDEBAR_TIME_WEEK_MS = 7 * SIDEBAR_TIME_DAY_MS
const SIDEBAR_TIME_MONTH_MS = 30 * SIDEBAR_TIME_DAY_MS
const SIDEBAR_TIME_YEAR_MS = 365 * SIDEBAR_TIME_DAY_MS

function useDelayedTrue(value: boolean, delayMs: number) {
  const [delayedValue, setDelayedValue] = React.useState(false)

  React.useEffect(() => {
    if (!value) {
      setDelayedValue(false)
      return
    }

    const timeoutId = window.setTimeout(() => {
      setDelayedValue(true)
    }, delayMs)

    return () => {
      window.clearTimeout(timeoutId)
    }
  }, [delayMs, value])

  return delayedValue
}

function ProjectPathLabel({ path }: { path: string }) {
  const folderName = formatFolderName(path) || path

  return (
    <span className="block min-w-0 truncate text-sm font-medium text-sidebar-foreground">
      {folderName}
    </span>
  )
}

type AgentClickModifiers = {
  multiSelectKey: boolean
  shiftKey: boolean
}

const EMPTY_PROJECT_AGENT_KEYS: Array<string> = []

// One shared set of window listeners tracks whether Option (Alt) is held.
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
// Stored name: do not change.
const PINNED_AGENT_GROUP_COLLAPSE_KEY = "__smith_pinned_sessions__"
// Stored name: do not change.
const PROJECTS_AGENT_GROUP_COLLAPSE_KEY = "__smith_directories__"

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

function formatSidebarAgentTime(value?: string, now = Date.now()) {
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

function projectOrderEqual(left: Array<string>, right: Array<string>) {
  return (
    left.length === right.length &&
    left.every((project, index) => project === right[index])
  )
}

function useProjectCollapsed(
  store: CollapsedProjectStore,
  project: string,
  searchActive: boolean
) {
  return useSelector(store, (collapsedProjects) =>
    searchActive ? false : Boolean(collapsedProjects[project])
  )
}

/** Gives false when an agent is still unread. `quiet`: no message at the end. */
type MarkAgentsRead = (
  entries: Array<AgentListEntry>,
  options?: { quiet?: boolean }
) => Promise<boolean>

type AppSidebarProps = {
  agentSearch: string
  onOpenAgentsDialog: () => void
  visibleProjects: Array<string>
  /** Also the projects that a state filter hides. */
  allProjects: Array<string>
  projectAgentsStore: ProjectAgentsStore
  matchingAgentCount: number
  selectedAgentKeys: Array<string>
  activeAgentId?: string
  activeAgentKey?: string
  pinnedAgentKeys: Array<string>
  emptyStateText: string
  /** The agents show only one state (a count in the machine heading). */
  statusFilterActive?: boolean
  onOpenAddProjectDialog: () => void
  onAgentClick?: (entry: AgentListEntry, modifiers: AgentClickModifiers) => void
  onRenameAgent?: (entry: AgentListEntry) => void
  onDeleteAgent?: (
    entry: AgentListEntry,
    options?: { removeWorktree?: boolean }
  ) => void
  onSetAgentUnread?: (entry: AgentListEntry, unread: boolean) => void
  onMoveAgent?: (entry: AgentListEntry, project: string) => void
  onMoveAgentAnyProject?: (entry: AgentListEntry) => void
  onTogglePinnedAgent?: (entry: AgentListEntry) => void
  onCreateAgentInProject?: (project: string) => void
  onDeleteOldAgentsInProject?: (project: string) => void
  onMarkAgentsRead?: MarkAgentsRead
  onRemoveProject?: (project: string) => void
  /** Move the project folder to a new path (`move-project-dialog.tsx`). */
  onMoveProject?: (project: string) => void
  onReorderProjects?: (nextProjects: Array<string>) => void
  /** Create an agent in the default project. */
  onCreateAgent: () => void
  onOpenArchivedAgents?: () => void
  /** Archived agents with a running job, by project. */
  archivedJobAgents?: Record<string, number>
  /** Show the archived agents of a project that run jobs. */
  onOpenArchivedJobs?: (project: string) => void
}

type SortableProjectGroupProps = {
  id: string
  disabled: boolean
  children: (args: {
    attributes: Record<string, unknown>
    listeners: Record<string, unknown>
    isDragging: boolean
  }) => React.ReactNode
}

function SortableProjectGroup({
  id,
  disabled,
  children,
}: SortableProjectGroupProps) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id,
    data: { type: "project", project: id },
  })

  return (
    <div
      ref={setNodeRef}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
      }}
    >
      {children({
        attributes: disabled
          ? {}
          : (attributes as unknown as Record<string, unknown>),
        listeners: disabled
          ? {}
          : (listeners as unknown as Record<string, unknown>),
        isDragging: disabled ? false : isDragging,
      })}
    </div>
  )
}

type SelectedAgentKeyStore = SmithStore<ReadonlySet<string>> & {
  setKeys: (keys: Array<string>) => void
}

/** The agent of the shown machine that is on the screen, if any. */
type ActiveSidebarAgentState = {
  agentId: string
  agentKey: string
  /** A page of the window is in front of the agent; the rest is empty. */
  covered: boolean
}

type ActiveSidebarAgentStore = SmithStore<ActiveSidebarAgentState> & {
  setActive: (active: {
    agentId?: string
    agentKey?: string
    covered?: boolean
  }) => void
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
    covered: false,
  }) as ActiveSidebarAgentStore

  Object.assign(store, {
    setActive(active) {
      const agentId = active.agentId || ""
      const agentKey = normalizeActiveSidebarAgentKey(active.agentKey)
      const covered = active.covered ?? false
      setStoreState(store, (current) => {
        if (
          current.agentId === agentId &&
          current.agentKey === agentKey &&
          current.covered === covered
        ) {
          return current
        }

        return { agentId, agentKey, covered }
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

function useSidebarAgentActive(
  store: ActiveSidebarAgentStore,
  entryKey: string,
  agentId: string | undefined
) {
  return useSelector(store, (active) => {
    if (active.agentKey && entryKey === active.agentKey) return true
    return Boolean(active.agentId && agentId === active.agentId)
  })
}

type SidebarAgentItemProps = {
  entryKey: string
  /** The row is in a project or the pinned group, under its line. */
  inProject?: boolean
  projectAgentsStore: ProjectAgentsStore
  activeAgentStore: ActiveSidebarAgentStore
  selectedAgentKeyStore: SelectedAgentKeyStore
  isPinned: boolean
  /**
   * The subagent depth of the row in its group. Without it, the depth in
   * its project. The Pinned group gives the depth under the pinned agent.
   */
  depth?: number
  isMobile: boolean
  overlay: boolean
  /** False for an agent of another machine: it cannot move here. */
  agentDraggable?: boolean
  moveTargetProjects: Array<string>
  setOpenMobile: (open: boolean) => void
  onAgentClick?: (entry: AgentListEntry, modifiers: AgentClickModifiers) => void
  onRenameAgent?: (entry: AgentListEntry) => void
  onDeleteAgent?: (
    entry: AgentListEntry,
    options?: { removeWorktree?: boolean }
  ) => void
  onSetAgentUnread?: (entry: AgentListEntry, unread: boolean) => void
  onMoveAgent?: (entry: AgentListEntry, project: string) => void
  onMoveAgentAnyProject?: (entry: AgentListEntry) => void
  onTogglePinnedAgent?: (entry: AgentListEntry) => void
}

/** The state of an agent, in the status slot of its row (`agentTreeStyle`). */
export function AgentStatusIcon({
  entry,
}: {
  entry: Pick<AgentListEntry, "needsInput" | "streaming" | "waiting" | "unread">
}) {
  return entry.needsInput ? (
    <TitleTooltip title="The agent waits for your answer" side="right">
      <span className={AGENT_STATUS_ICON_CLASS}>
        <MessageCircleQuestionIcon
          className="size-3.5 text-amber-500"
          aria-label="The agent waits for your answer"
        />
      </span>
    </TitleTooltip>
  ) : entry.streaming ? (
    <span className={AGENT_STATUS_ICON_CLASS}>
      <Spinner size="sm" aria-label="Agent working" />
    </span>
  ) : entry.waiting ? (
    <TitleTooltip title={agentWaitingLabel(entry.waiting)} side="right">
      <span className={AGENT_STATUS_ICON_CLASS}>
        {/* A clock: the agent is not done. It goes on when the job
            ends. The job's green dot is on this icon. */}
        <ClockIcon
          className="size-3.5 text-sidebar-foreground/70"
          aria-label={agentWaitingLabel(entry.waiting)}
        />
      </span>
    </TitleTooltip>
  ) : entry.unread ? (
    <span className={AGENT_STATUS_ICON_CLASS}>
      <span
        className="size-2 rounded-full bg-primary"
        aria-label="Agent done"
      />
    </span>
  ) : null
}

function SidebarAgentItem({
  entryKey,
  inProject = false,
  projectAgentsStore,
  activeAgentStore,
  selectedAgentKeyStore,
  isPinned,
  depth,
  isMobile,
  overlay,
  agentDraggable = true,
  moveTargetProjects,
  setOpenMobile,
  onAgentClick,
  onRenameAgent,
  onDeleteAgent,
  onSetAgentUnread,
  onMoveAgent,
  onMoveAgentAnyProject,
  onTogglePinnedAgent,
}: SidebarAgentItemProps) {
  const entry = useProjectAgentEntry(projectAgentsStore, entryKey)
  const projectDepth = useSelector(
    projectAgentsStore,
    (state) => state.depthByKey.get(entryKey) ?? 0
  )
  const subagentDepth = depth ?? projectDepth
  // An agent in a project is one level in, under the project's line.
  const nestingDepth = (inProject ? 1 : 0) + subagentDepth
  const isSelected = useSidebarAgentSelected(selectedAgentKeyStore, entryKey)
  const isActive = useSidebarAgentActive(activeAgentStore, entryKey, entry?.id)
  const showAgentPreviews = useShowAgentPreviews()
  const dragDisabled = !agentDraggable || isMobile || overlay || !entry?.path
  const draggable = useDraggable({
    id: `agent:${entryKey}`,
    disabled: dragDisabled,
    data: {
      type: "agent",
      entry,
      entryKey,
      sourceProject: entry?.cwd || "",
    },
  })
  const rowRef = React.useRef<HTMLDivElement | null>(null)
  const { setNodeRef: setDraggableNodeRef } = draggable
  const setRowRef = (node: HTMLDivElement | null) => {
    rowRef.current = node
    setDraggableNodeRef(node)
  }
  // While Alt is held, the row shows its Alt+1…9 number in
  // place of its timestamp.
  const agentNumber = useSidebarAgentNumber(rowRef)
  const agentNumberLabel =
    agentNumber > 0 ? formatShortcutLabel(agentNumberShortcut(agentNumber)) : ""

  if (!entry) return null
  // While the agent works, the time counts up from the start of its run.
  // Otherwise it is the time since the last message.
  const timestamp =
    (entry.streaming && entry.turnStartedAt) ||
    entry.lastMessageAt ||
    entry.modified ||
    entry.lastUserMessageAt
  const hasTimestamp = isValidSidebarTimestamp(timestamp)
  const lastMessagePreview = showAgentPreviews
    ? entry.lastMessagePreview?.trim() || ""
    : ""
  // A subagent row does not repeat the project: its parent shows it.
  const projectLabel =
    isPinned && subagentDepth === 0
      ? formatFolderName(entry.cwd?.trim() || entry.path?.trim() || "")
      : ""
  const exactTimestamp =
    hasTimestamp && timestamp ? new Date(timestamp).toLocaleString() : undefined
  const showUnread = Boolean(entry.unread) && !entry.streaming
  const isOptimisticAgent = Boolean(
    entry.optimistic || (entry.id?.startsWith("optimistic:") && !entry.path)
  )
  const availableMoveTargetProjects = moveTargetProjects.filter(
    (project) => project && project !== entry.cwd
  )
  const canMoveAnyProject = Boolean(entry.path && onMoveAgentAnyProject)
  const hasMoveTargets =
    Boolean(entry.path && onMoveAgent) && availableMoveTargetProjects.length > 0
  const hasMoveActions = hasMoveTargets || canMoveAnyProject
  const hasAgentActions =
    Boolean(
      (!isOptimisticAgent && onTogglePinnedAgent) ||
      (entry.path && (onRenameAgent || onDeleteAgent || onSetAgentUnread)) ||
      (entry.id && !isOptimisticAgent) ||
      hasMoveActions
    ) && !overlay

  const agentButton = (
    <SidebarMenuButton
      type="button"
      data-sidebar-agent-item
      data-agent-key={entryKey}
      data-current-agent={isActive ? "" : undefined}
      isActive={isActive || isSelected}
      className={cn(
        "relative h-auto min-w-0 items-start gap-2 py-2 pr-(--sidebar-item-pad) pl-(--agent-text-left)",
        (isActive || isSelected) && "text-sidebar-accent-foreground",
        (isActive || isSelected) && nestingDepth === 0 && "bg-sidebar-accent",
        // The hover state uses the whole row (with the trailing controls),
        // so the highlight stays when the pointer is on the timestamp.
        !(isActive || isSelected) &&
          "group-hover/agent:text-sidebar-accent-foreground",
        !(isActive || isSelected) &&
          nestingDepth === 0 &&
          "group-hover/agent:bg-sidebar-accent/50",
        // A subagent row draws its highlight in an inset layer, so the tree
        // lines stay clear. The click area stays the full row width.
        nestingDepth > 0 &&
          "isolate not-data-active:hover:bg-transparent! active:bg-transparent! not-data-active:data-open:hover:bg-transparent! data-active:bg-transparent!"
      )}
      onClick={(event) => {
        onAgentClick?.(entry, {
          multiSelectKey: isSidebarMultiSelectModifier(event),
          shiftKey: event.shiftKey,
        })
        if (isMobile) {
          setOpenMobile(false)
        }
      }}
    >
      {nestingDepth > 0 ? (
        <span
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute inset-y-0 right-0 left-(--agent-highlight-start) -z-10 rounded-md",
            isActive || isSelected
              ? "bg-sidebar-accent"
              : "bg-transparent group-hover/agent:bg-sidebar-accent/50"
          )}
        />
      ) : null}
      <AgentStatusIcon entry={entry} />
      <span className="flex min-w-0 flex-1 items-start gap-2">
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex min-w-0 items-center gap-2">
            <span className="min-w-0 flex-1 truncate font-medium">
              {entry.title}
            </span>
            {/* An invisible copy of the timestamp (or of the number)
                keeps space for the real one, which sits on top of the row. */}
            {agentNumber > 0 && !overlay ? (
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
          {entry.worktreeBranch ? (
            <span className="flex min-w-0 items-center gap-1 text-[11px] font-normal text-sidebar-foreground/50">
              <GitForkIcon className="size-3 shrink-0" aria-label="Worktree" />
              <span className="truncate">{entry.worktreeBranch}</span>
            </span>
          ) : null}
          {lastMessagePreview ? (
            <span className="min-w-0 truncate text-[11px] font-normal text-sidebar-foreground/50">
              {lastMessagePreview}
            </span>
          ) : null}
          {projectLabel ? (
            <span className="flex min-w-0 items-center gap-1 text-[11px] font-normal text-sidebar-foreground/50">
              {/* The project's favicon, as on the project headings. */}
              {entry.cwd?.trim() ? (
                <ProjectIcon project={entry.cwd.trim()} className="size-3" />
              ) : (
                <FolderIcon className="size-3 shrink-0" aria-label="Folder" />
              )}
              <span className="truncate">{projectLabel}</span>
            </span>
          ) : null}
        </span>
      </span>
    </SidebarMenuButton>
  )

  const agentTrailingControls = (
    <span className="absolute top-(--sidebar-row-icon-top) right-(--sidebar-item-pad) z-10 flex min-w-4 items-center justify-end gap-2 empty:hidden">
      {agentNumber > 0 && !overlay ? (
        <Kbd>{agentNumberLabel}</Kbd>
      ) : hasTimestamp ? (
        <TitleTooltip
          title={isMobile ? undefined : exactTimestamp}
          side="right"
          align="center"
        >
          <SidebarAgentTime
            value={timestamp}
            className="shrink-0 text-[11px] font-normal text-sidebar-foreground/50"
          />
        </TitleTooltip>
      ) : null}
    </span>
  )

  const agentRow = (
    <div
      ref={setRowRef}
      className={cn(
        "group/agent relative",
        draggable.isDragging && !overlay && "opacity-40"
      )}
      style={
        {
          ...agentTreeStyle(nestingDepth),
        } as React.CSSProperties
      }
      // A row that cannot move (an agent of another machine) has no drag
      // attributes: they would mark the row as disabled (`aria-disabled`).
      {...(dragDisabled ? {} : draggable.attributes)}
      {...draggable.listeners}
    >
      {agentButton}
      {/* A subagent draws the lines of its parents' levels. Rows of one
          subtree follow each other, so their lines join into one. */}
      {Array.from({ length: subagentDepth }, (_, index) => (
        <SidebarTreeLine
          key={index}
          level={nestingDepth - subagentDepth + index}
        />
      ))}
      {overlay ? null : (
        <SidebarAgentJobBadge
          entry={entry}
          corner={Boolean(
            entry.needsInput || entry.streaming || entry.waiting || showUnread
          )}
        />
      )}
      {agentTrailingControls}
    </div>
  )

  return (
    <SidebarMenuItem>
      {hasAgentActions ? (
        <ContextMenu>
          <ContextMenuTrigger render={agentRow} />
          <ContextMenuContent className="w-44">
            {onTogglePinnedAgent && !isOptimisticAgent ? (
              <ContextMenuItem onClick={() => onTogglePinnedAgent(entry)}>
                {isPinned ? "Unpin" : "Pin to sidebar"}
              </ContextMenuItem>
            ) : null}
            {onSetAgentUnread && entry.path ? (
              <ContextMenuItem
                onClick={() => onSetAgentUnread(entry, !entry.unread)}
              >
                {entry.unread ? "Mark as read" : "Mark as unread"}
              </ContextMenuItem>
            ) : null}
            {hasMoveActions ? (
              <ContextMenuSub>
                <ContextMenuSubTrigger>Move to…</ContextMenuSubTrigger>
                <ContextMenuSubContent className="w-72">
                  {availableMoveTargetProjects.map((project) => (
                    <ContextMenuItem
                      key={project}
                      onClick={() => onMoveAgent?.(entry, project)}
                    >
                      <span className="truncate">
                        {formatDisplayPath(project)}
                      </span>
                    </ContextMenuItem>
                  ))}
                  {canMoveAnyProject ? (
                    <ContextMenuItem
                      onClick={() => onMoveAgentAnyProject?.(entry)}
                    >
                      Other project…
                    </ContextMenuItem>
                  ) : null}
                </ContextMenuSubContent>
              </ContextMenuSub>
            ) : null}
            {onRenameAgent && entry.path ? (
              <ContextMenuItem onClick={() => onRenameAgent(entry)}>
                Rename
              </ContextMenuItem>
            ) : null}
            {entry.id && !isOptimisticAgent ? (
              <ContextMenuItem
                onClick={() => {
                  if (entry.id) void copyAgentId(entry.id)
                }}
              >
                Copy agent ID
              </ContextMenuItem>
            ) : null}
            {onDeleteAgent && entry.path ? (
              <ContextMenuItem
                variant="destructive"
                onClick={() => onDeleteAgent(entry)}
              >
                Archive
              </ContextMenuItem>
            ) : null}
            {onDeleteAgent && entry.path && entry.worktreeBranch ? (
              <ContextMenuItem
                variant="destructive"
                onClick={() => onDeleteAgent(entry, { removeWorktree: true })}
              >
                Archive and remove worktree…
              </ContextMenuItem>
            ) : null}
          </ContextMenuContent>
        </ContextMenu>
      ) : (
        agentRow
      )}
    </SidebarMenuItem>
  )
}

type ProjectAgentsSnapshot = {
  agentKeys: Array<string>
  isLoadingAgents: boolean
}

type ProjectAgentsState = {
  agentKeysByProject: Record<string, Array<string>>
  entriesByKey: Map<string, AgentListEntry>
  /** Also the agents that a state filter hides, for the pages of the window. */
  allEntriesByKey: Map<string, AgentListEntry>
  allAgentKeysByProject: Record<string, Array<string>>
  /** Nesting depth per subagent; see `buildAgentDepths`. */
  depthByKey: Map<string, number>
  /** The subagents of each agent, for the Pinned group. */
  agentTree: AgentTree
  loadingByProject: Record<string, boolean>
}

export type ProjectAgentsStore = SmithStore<ProjectAgentsState> & {
  setData: (
    agentsByProject: Record<string, Array<AgentListEntry>>,
    loadingByProject: Record<string, boolean>,
    /** The agents without the state filter, when one is on. */
    allAgentsByProject?: Record<string, Array<AgentListEntry>>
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

function buildProjectAgentEntryMap(
  agentsByProject: Record<string, Array<AgentListEntry>>
) {
  const entriesByKey = new Map<string, AgentListEntry>()

  for (const agents of Object.values(agentsByProject)) {
    for (const entry of agents) {
      const entryKey = agentListEntryKey(entry)
      if (!entryKey || entriesByKey.has(entryKey)) continue
      entriesByKey.set(entryKey, entry)
    }
  }

  return entriesByKey
}

/** Agents with each subagent after its parent, in list order. */
function nestSubagents(agents: Array<AgentListEntry>) {
  const ids = new Set(agents.flatMap((entry) => (entry.id ? [entry.id] : [])))
  const subagentsOf = new Map<string, Array<AgentListEntry>>()
  const roots: Array<AgentListEntry> = []
  for (const entry of agents) {
    if (entry.parent && entry.parent !== entry.id && ids.has(entry.parent)) {
      const siblings = subagentsOf.get(entry.parent) ?? []
      siblings.push(entry)
      subagentsOf.set(entry.parent, siblings)
    } else {
      roots.push(entry)
    }
  }
  if (subagentsOf.size === 0) return agents
  const ordered: Array<AgentListEntry> = []
  const seen = new Set<AgentListEntry>()
  const visit = (entry: AgentListEntry) => {
    if (seen.has(entry)) return
    seen.add(entry)
    ordered.push(entry)
    for (const subagent of subagentsOf.get(entry.id ?? "") ?? [])
      visit(subagent)
  }
  for (const root of roots) visit(root)
  for (const entry of agents) visit(entry)
  return ordered
}

const MAX_AGENT_NESTING_DEPTH = 4

/**
 * The nesting depth of each subagent, in nested list order: 1 for a
 * subagent of a top-level agent, 2 for its subagent, and so on. Top-level
 * agents have no entry.
 */
function buildAgentDepths(
  agentsByProject: Record<string, Array<AgentListEntry>>
) {
  const depthByKey = new Map<string, number>()

  for (const agents of Object.values(agentsByProject)) {
    const ids = new Set(agents.flatMap((entry) => (entry.id ? [entry.id] : [])))
    const byId = new Map<string, AgentListEntry>()
    for (const entry of agents) {
      if (entry.id && !byId.has(entry.id)) byId.set(entry.id, entry)
    }
    for (const entry of agents) {
      const key = agentListEntryKey(entry)
      if (!key || depthByKey.has(key)) continue
      let depth = 0
      let current: AgentListEntry | undefined = entry
      const seen = new Set<AgentListEntry>()
      while (current && depth < MAX_AGENT_NESTING_DEPTH) {
        if (seen.has(current)) break
        seen.add(current)
        const parent: string | undefined = current.parent
        if (!parent || parent === current.id || !ids.has(parent)) break
        depth += 1
        current = byId.get(parent)
      }
      if (depth > 0) depthByKey.set(key, depth)
    }
  }

  return depthByKey
}

/** Status icon slot of an agent row, on the sidebar icon column. */
const AGENT_STATUS_ICON_CLASS =
  "absolute top-(--sidebar-row-icon-top) left-(--agent-slot-left) flex size-(--sidebar-icon) items-center justify-center"

/**
 * CSS variables for an agent row at a nesting depth (1 for an agent in a
 * project, more for subagents). The row padding, status icon, and
 * indented highlight read them.
 *
 *   --agent-slot-left        x of the status slot: one gap after the
 *                              highlight edge
 *   --agent-text-left        x of the title: one gap after the slot
 *   --agent-highlight-start  x where the highlight starts: just after the
 *                              row's innermost line
 */
export function agentTreeStyle(depth: number) {
  return {
    "--agent-slot-left":
      depth === 0
        ? "var(--sidebar-agent-gap)"
        : `calc(var(--sidebar-item-pad) + ${depth} * var(--sidebar-tree-step))`,
    "--agent-text-left":
      "calc(var(--agent-slot-left) + var(--sidebar-icon) + var(--sidebar-agent-gap))",
    "--agent-highlight-start": `calc(${agentTreeLineLeft(Math.max(depth - 1, 0))} + 0.25rem)`,
  }
}

/**
 * x of the line at a level: level 0 is under the project icon, level 1
 * under the status icon of a top-level agent, and so on.
 */
function agentTreeLineLeft(level: number) {
  return `calc(var(--sidebar-item-pad) + var(--sidebar-icon) / 2 + ${level} * var(--sidebar-tree-step))`
}

/** A straight line at a level, over the full height of its box. */
function SidebarTreeLine({ level }: { level: number }) {
  return (
    <span
      aria-hidden="true"
      className="pointer-events-none absolute inset-y-0 w-px bg-sidebar-border"
      style={{ left: agentTreeLineLeft(level) }}
    />
  )
}

function buildProjectAgentKeys(
  agentsByProject: Record<string, Array<AgentListEntry>>
) {
  const agentKeysByProject: Record<string, Array<string>> = {}

  for (const [project, agents] of Object.entries(agentsByProject)) {
    agentKeysByProject[project] = nestSubagents(
      sortSidebarAgents(agents)
    ).flatMap((entry) => {
      const key = agentListEntryKey(entry)
      return key ? [key] : []
    })
  }

  return agentKeysByProject
}

function buildProjectAgentsState(
  agentsByProject: Record<string, Array<AgentListEntry>>,
  loadingByProject: Record<string, boolean>,
  allAgentsByProject = agentsByProject
): ProjectAgentsState {
  const entriesByKey = buildProjectAgentEntryMap(agentsByProject)
  const agentKeysByProject = buildProjectAgentKeys(agentsByProject)
  return {
    agentKeysByProject,
    entriesByKey,
    allAgentKeysByProject:
      allAgentsByProject === agentsByProject
        ? agentKeysByProject
        : buildProjectAgentKeys(allAgentsByProject),
    allEntriesByKey:
      allAgentsByProject === agentsByProject
        ? entriesByKey
        : buildProjectAgentEntryMap(allAgentsByProject),
    depthByKey: buildAgentDepths(agentsByProject),
    agentTree: buildAgentTree(entriesByKey.values()),
    loadingByProject,
  }
}

/**
 * The keys that the Pinned group draws: the pinned agents and their
 * subagent trees. The project groups do not show them.
 */
function usePinnedAgentTreeKeys(
  store: ProjectAgentsStore,
  pinnedAgentKeys: Array<string>
) {
  const rows = useSelector(
    store,
    (state) => pinnedAgentRows(state.agentTree, pinnedAgentKeys),
    { compare: samePinnedAgentRows }
  )
  return new Set([...pinnedAgentKeys, ...rows.map((row) => row.key)])
}

function sameProjectAgentsSnapshot(
  left: ProjectAgentsSnapshot,
  right: ProjectAgentsSnapshot
) {
  return (
    left.isLoadingAgents === right.isLoadingAgents &&
    projectOrderEqual(left.agentKeys, right.agentKeys)
  )
}

function sameProjectAgentsState(
  left: ProjectAgentsState,
  right: ProjectAgentsState
) {
  const projects = new Set([
    ...Object.keys(left.agentKeysByProject),
    ...Object.keys(left.loadingByProject),
    ...Object.keys(right.agentKeysByProject),
    ...Object.keys(right.loadingByProject),
  ])

  for (const project of projects) {
    if (
      !projectOrderEqual(
        left.agentKeysByProject[project] ?? EMPTY_PROJECT_AGENT_KEYS,
        right.agentKeysByProject[project] ?? EMPTY_PROJECT_AGENT_KEYS
      ) ||
      Boolean(left.loadingByProject[project]) !==
        Boolean(right.loadingByProject[project])
    ) {
      return false
    }
  }

  return (
    sameProjectAgentEntries(left.entriesByKey, right.entriesByKey) &&
    ((left.allEntriesByKey === left.entriesByKey &&
      right.allEntriesByKey === right.entriesByKey) ||
      sameProjectAgentEntries(left.allEntriesByKey, right.allEntriesByKey))
  )
}

function sameProjectAgentEntries(
  left: Map<string, AgentListEntry>,
  right: Map<string, AgentListEntry>
) {
  if (left.size !== right.size) return false
  for (const [entryKey, entry] of left)
    if (!sameProjectAgentEntry(entry, right.get(entryKey))) return false
  return true
}

export function createProjectAgentsStore(
  agentsByProject: Record<string, Array<AgentListEntry>>,
  loadingByProject: Record<string, boolean>
): ProjectAgentsStore {
  const store = createSmithStore<ProjectAgentsState>(
    buildProjectAgentsState(agentsByProject, loadingByProject),
    sameProjectAgentsState
  ) as ProjectAgentsStore

  Object.assign(store, {
    setData(nextAgentsByProject, nextLoadingByProject, allAgentsByProject) {
      setStoreState(
        store,
        buildProjectAgentsState(
          nextAgentsByProject,
          nextLoadingByProject,
          allAgentsByProject
        )
      )
    },
  } satisfies Omit<ProjectAgentsStore, keyof SmithStore<ProjectAgentsState>>)

  return store
}

function useProjectAgents(store: ProjectAgentsStore, project: string) {
  return useSelector(
    store,
    (state) => ({
      agentKeys: state.agentKeysByProject[project] ?? EMPTY_PROJECT_AGENT_KEYS,
      isLoadingAgents: Boolean(state.loadingByProject[project]),
    }),
    { compare: sameProjectAgentsSnapshot }
  )
}

function useProjectAgentEntry(store: ProjectAgentsStore, entryKey: string) {
  return useSelector(store, (state) => state.allEntriesByKey.get(entryKey), {
    compare: sameProjectAgentEntry,
  })
}

type ProjectAgentGroupProps = {
  project: string
  projectAgentsStore: ProjectAgentsStore
  collapsedProjectStore: CollapsedProjectStore
  /** The groups that an Option-click expands or collapses together. */
  collapseAllKeys: Array<string>
  searchActive: boolean
  moveTargetProjects: Array<string>
  activeAgentStore: ActiveSidebarAgentStore
  selectedAgentKeyStore: SelectedAgentKeyStore
  pinnedAgentKeys: Array<string>
  isMobile: boolean
  setOpenMobile: (open: boolean) => void
  /** False for the agents of another machine. */
  agentsDraggable?: boolean
  isDragging?: boolean
  isAgentDropTarget?: boolean
  overlay?: boolean
  attributes?: Record<string, unknown>
  listeners?: Record<string, unknown>
  onAgentClick?: (entry: AgentListEntry, modifiers: AgentClickModifiers) => void
  onRenameAgent?: (entry: AgentListEntry) => void
  onDeleteAgent?: (
    entry: AgentListEntry,
    options?: { removeWorktree?: boolean }
  ) => void
  onSetAgentUnread?: (entry: AgentListEntry, unread: boolean) => void
  onMoveAgent?: (entry: AgentListEntry, project: string) => void
  onMoveAgentAnyProject?: (entry: AgentListEntry) => void
  onTogglePinnedAgent?: (entry: AgentListEntry) => void
  onCreateAgentInProject?: (project: string) => void
  onDeleteOldAgentsInProject?: (project: string) => void
  onMarkAgentsRead?: MarkAgentsRead
  onRemoveProject?: (project: string) => void
  /** Move the project folder to a new path (`move-project-dialog.tsx`). */
  onMoveProject?: (project: string) => void
  /** Archived agents of the project with a running job. */
  archivedJobAgents?: number
  onOpenArchivedJobs?: (project: string) => void
}

function projectUnreadAgents(state: ProjectAgentsState, project: string) {
  const entries: Array<AgentListEntry> = []
  for (const entryKey of state.agentKeysByProject[project] ?? []) {
    const entry = state.entriesByKey.get(entryKey)
    if (entry?.unread && entry.path) entries.push(entry)
  }
  return entries
}

type ProjectStatusCounts = {
  working: number
  pending: number
  waiting: number
  done: number
  live: number
}

/**
 * The same counts as the machine heading, for some agents. A project
 * heading skips the agents that the Pinned group shows.
 */
function agentStatusCounts(
  state: ProjectAgentsState,
  agentKeys: Iterable<string>,
  skipKeys?: ReadonlySet<string>
): ProjectStatusCounts {
  const counts = { working: 0, pending: 0, waiting: 0, done: 0, live: 0 }
  for (const entryKey of agentKeys) {
    if (skipKeys?.has(entryKey)) continue
    const entry = state.entriesByKey.get(entryKey)
    if (!entry) continue
    if (agentMatchesStatusFilter(entry, "working")) counts.working++
    if (agentMatchesStatusFilter(entry, "pending")) counts.pending++
    if (agentMatchesStatusFilter(entry, "waiting")) counts.waiting++
    if (agentMatchesStatusFilter(entry, "done")) counts.done++
    if (agentMatchesStatusFilter(entry, "live")) counts.live++
  }
  return counts
}

/** The status counts of all agents of a project, also the pinned ones. */
export function useProjectStatusCounts(
  store: ProjectAgentsStore,
  project: string
) {
  return useSelector(
    store,
    (state) =>
      agentStatusCounts(
        state,
        state.agentKeysByProject[project] ?? EMPTY_PROJECT_AGENT_KEYS
      ),
    { compare: sameProjectStatusCounts }
  )
}

/** All agents of a project, each subagent after its parent. */
export function useProjectAgentKeys(
  store: ProjectAgentsStore,
  project: string
) {
  return useSelector(
    store,
    (state) => state.agentKeysByProject[project] ?? EMPTY_PROJECT_AGENT_KEYS,
    { compare: projectOrderEqual }
  )
}

function sameProjectStatusCounts(
  left: ProjectStatusCounts,
  right: ProjectStatusCounts
) {
  return (
    left.working === right.working &&
    left.pending === right.pending &&
    left.waiting === right.waiting &&
    left.done === right.done &&
    left.live === right.live
  )
}

/**
 * A count in a project heading. Like the counts in the machine heading, a
 * click turns its state on or off; more than one can be on. The project
 * shows only its agents with a state that is on.
 */
function ProjectCountButton({
  project,
  filter,
  count,
  activeFilter,
  disabled,
  title,
  className,
  onToggle,
  children,
}: {
  project: string
  filter: AgentStatusFilter
  count: number
  activeFilter: AgentStatusFilters | null
  disabled: boolean
  title: string
  className?: string
  onToggle: (filter: AgentStatusFilter) => void
  children: React.ReactNode
}) {
  const active = Boolean(activeFilter?.includes(filter))
  // The active filter keeps its button at 0, so you can remove it.
  if (count === 0 && !active) return null
  return (
    <TitleTooltip
      title={active ? `Show all agents` : `Show only ${title.toLowerCase()}`}
    >
      <Button
        variant="ghost"
        size="sm"
        disabled={disabled}
        aria-pressed={active}
        aria-label={`${count} ${title.toLowerCase()} in ${project}`}
        className={cn(
          "h-6 shrink-0 gap-1 px-1.5 text-[11px] font-normal text-sidebar-foreground/50 hover:bg-sidebar-accent hover:text-sidebar-foreground disabled:opacity-100",
          active &&
            "bg-sidebar-accent text-sidebar-foreground ring-1 ring-sidebar-border",
          className
        )}
        onClick={() => onToggle(filter)}
      >
        {children}
        {count}
      </Button>
    </TitleTooltip>
  )
}

function ProjectCounts({
  project,
  counts,
  activeFilter,
  disabled,
  onToggle,
}: {
  project: string
  counts: ProjectStatusCounts
  activeFilter: AgentStatusFilters | null
  disabled: boolean
  onToggle: (filter: AgentStatusFilter) => void
}) {
  const shared = { project, activeFilter, disabled, onToggle }
  return (
    <span className="flex shrink-0 items-center">
      <ProjectCountButton
        {...shared}
        filter="waiting"
        count={counts.waiting}
        title="Waiting for you"
        className="text-amber-500 hover:text-amber-500"
      >
        <MessageCircleQuestionIcon className="size-3" />
      </ProjectCountButton>
      <ProjectCountButton
        {...shared}
        filter="working"
        count={counts.working}
        title="Working"
      >
        <Spinner size="xs" />
      </ProjectCountButton>
      <ProjectCountButton
        {...shared}
        filter="pending"
        count={counts.pending}
        title={PENDING_AGENTS_LABEL}
      >
        <ClockIcon className="size-3" />
      </ProjectCountButton>
      <ProjectCountButton
        {...shared}
        filter="done"
        count={counts.done}
        title="Done"
      >
        <span className="size-2 rounded-full bg-primary" />
      </ProjectCountButton>
      <ProjectCountButton
        {...shared}
        filter="live"
        count={counts.live}
        title="Agents with running jobs"
      >
        <span className="size-1.5 rounded-full bg-success" />
      </ProjectCountButton>
    </span>
  )
}

type ProjectAgentRowsProps = Pick<
  ProjectAgentGroupProps,
  | "project"
  | "projectAgentsStore"
  | "activeAgentStore"
  | "selectedAgentKeyStore"
  | "pinnedAgentKeys"
  | "moveTargetProjects"
  | "agentsDraggable"
  | "isMobile"
  | "setOpenMobile"
> &
  SidebarAgentActions & {
    agentKeys: Array<string>
    /** No "Show N more", for example for the results of a search. */
    showAll?: boolean
  }

/**
 * The agent rows of a project with "Show N more". The project's line runs
 * down them.
 */
export function ProjectAgentRows({
  project,
  agentKeys,
  showAll = false,
  projectAgentsStore,
  activeAgentStore,
  selectedAgentKeyStore,
  pinnedAgentKeys,
  moveTargetProjects,
  agentsDraggable,
  isMobile,
  setOpenMobile,
  ...agentActions
}: ProjectAgentRowsProps) {
  // Shared with the other drawing of the machine (see `sidebar-view-state.ts`).
  const machineId = useMachineId()
  const [renderCount, setRenderCount] = useGroupRenderCount(
    machineId,
    `project:${project}`
  )
  // Agents that work or wait for an answer always show, with the agents
  // above them (a subagent shows under its parent); "Show N more" only
  // hides idle agents.
  const busyAgentKeys = useSelector(
    projectAgentsStore,
    (state) => {
      const keys =
        state.allAgentKeysByProject[project] ?? EMPTY_PROJECT_AGENT_KEYS
      const keyById = new Map<string, string>()
      for (const entryKey of keys) {
        const id = state.allEntriesByKey.get(entryKey)?.id
        if (id) keyById.set(id, entryKey)
      }
      const busy = new Set<string>()
      for (const entryKey of keys) {
        let entry = state.allEntriesByKey.get(entryKey)
        if (!entry || !agentMatchesStatusFilter(entry, BUSY_STATUS_FILTERS))
          continue
        let key: string | undefined = entryKey
        while (key && entry && !busy.has(key)) {
          busy.add(key)
          key = entry.parent ? keyById.get(entry.parent) : undefined
          entry = key ? state.allEntriesByKey.get(key) : undefined
        }
      }
      return keys.filter((entryKey) => busy.has(entryKey))
    },
    { compare: projectOrderEqual }
  )
  const visibleCount = showAll
    ? agentKeys.length
    : Math.min(agentKeys.length, renderCount)
  const visibleAgentKeys = showAll
    ? agentKeys
    : withBusyAgents(agentKeys, visibleCount, busyAgentKeys)
  const hiddenAgentCount = agentKeys.length - visibleAgentKeys.length
  const hasMoreAgents = hiddenAgentCount > 0
  const altKeyHeld = useAltKeyHeld()
  // Holding Option turns "Show N more" into "Show less".
  const showLess =
    altKeyHeld && !showAll && visibleCount > INITIAL_PROJECT_AGENT_RENDER_COUNT
  return (
    <div className="relative flex flex-col">
      <SidebarTreeLine level={0} />
      <SidebarMenu>
        {visibleAgentKeys.map((entryKey) => (
          <SidebarAgentItem
            key={entryKey}
            entryKey={entryKey}
            inProject
            projectAgentsStore={projectAgentsStore}
            activeAgentStore={activeAgentStore}
            selectedAgentKeyStore={selectedAgentKeyStore}
            isPinned={pinnedAgentKeys.includes(entryKey)}
            isMobile={isMobile}
            overlay={false}
            agentDraggable={agentsDraggable}
            moveTargetProjects={moveTargetProjects}
            setOpenMobile={setOpenMobile}
            {...agentActions}
          />
        ))}
      </SidebarMenu>

      {hasMoreAgents || showLess ? (
        <div
          className="flex flex-col"
          style={agentTreeStyle(1) as React.CSSProperties}
        >
          <Button
            variant="ghost"
            className="h-8 justify-start pl-(--agent-text-left) text-sidebar-foreground/60 hover:bg-sidebar-accent/50 hover:text-sidebar-accent-foreground"
            onClick={() =>
              setRenderCount(
                nextRenderCount(renderCount, agentKeys.length, showLess)
              )
            }
          >
            {showLess
              ? "Show less"
              : `Show ${Math.min(
                  PROJECT_AGENT_LOAD_MORE_COUNT,
                  hiddenAgentCount
                )} more`}
          </Button>
        </div>
      ) : null}
    </div>
  )
}

type ProjectMenuItemProps = {
  disabled?: boolean
  variant?: "destructive"
  onClick?: () => void
  children: React.ReactNode
}

/**
 * The actions of a project, for a dropdown menu and a context menu (`Item`
 * is the item of the menu): the same in the sidebar, in its icon strip and on
 * the Projects page.
 */
export function ProjectMenuItems({
  Item,
  project,
  store,
  actions: {
    onCreateAgentInProject,
    onDeleteOldAgentsInProject,
    onMarkAgentsRead,
    onRemoveProject,
    onMoveProject,
  },
  children,
}: {
  Item: React.ComponentType<ProjectMenuItemProps>
  project: string
  store: ProjectAgentsStore
  actions: SidebarProjectActions
  /** More items, after New agent. */
  children?: React.ReactNode
}) {
  const hasUnreadAgents = useSelector(
    store,
    (state) => projectUnreadAgents(state, project).length > 0
  )
  return (
    <>
      {onCreateAgentInProject ? (
        <Item onClick={() => onCreateAgentInProject(project)}>New agent</Item>
      ) : null}
      {children}
      {onDeleteOldAgentsInProject ? (
        <Item onClick={() => onDeleteOldAgentsInProject(project)}>
          Archive old agents…
        </Item>
      ) : null}
      {onMarkAgentsRead ? (
        <Item
          disabled={!hasUnreadAgents}
          onClick={() =>
            void onMarkAgentsRead(projectUnreadAgents(store.state, project))
          }
        >
          Mark all as read
        </Item>
      ) : null}
      {onMoveProject ? (
        <Item onClick={() => onMoveProject(project)}>Move project…</Item>
      ) : null}
      <Item
        onClick={() =>
          void copyTextToClipboard(project).then(
            () => toast.success("Path copied"),
            () => toast.error("Could not copy the path")
          )
        }
      >
        Copy path
      </Item>
      {onRemoveProject ? (
        <Item variant="destructive" onClick={() => onRemoveProject(project)}>
          Remove from sidebar
        </Item>
      ) : null}
    </>
  )
}

const ProjectAgentGroup = React.memo(function ProjectAgentGroup({
  project,
  projectAgentsStore,
  collapsedProjectStore,
  collapseAllKeys,
  searchActive,
  moveTargetProjects,
  activeAgentStore,
  selectedAgentKeyStore,
  pinnedAgentKeys,
  isMobile,
  setOpenMobile,
  agentsDraggable,
  isDragging,
  isAgentDropTarget,
  overlay = false,
  attributes,
  listeners,
  onAgentClick,
  onRenameAgent,
  onDeleteAgent,
  onSetAgentUnread,
  onMoveAgent,
  onMoveAgentAnyProject,
  onTogglePinnedAgent,
  onCreateAgentInProject,
  onDeleteOldAgentsInProject,
  onMarkAgentsRead,
  onRemoveProject,
  onMoveProject,
  archivedJobAgents = 0,
  onOpenArchivedJobs,
}: ProjectAgentGroupProps) {
  const machineId = useMachineId()
  const { isLoadingAgents, agentKeys: allAgentKeys } = useProjectAgents(
    projectAgentsStore,
    project
  )
  const [statusFilter, toggleProjectStatusFilter] = useGroupStatusFilter(
    machineId,
    `project:${project}`
  )
  const agentKeys = useSelector(
    projectAgentsStore,
    (state) => {
      const keys = state.agentKeysByProject[project] ?? EMPTY_PROJECT_AGENT_KEYS
      if (!statusFilter) return keys
      return keys.filter((entryKey) => {
        const entry = state.entriesByKey.get(entryKey)
        return entry ? agentMatchesStatusFilter(entry, statusFilter) : false
      })
    },
    { compare: projectOrderEqual }
  )
  const collapsed = useProjectCollapsed(
    collapsedProjectStore,
    project,
    searchActive
  )
  const pinnedAgentKeySet = usePinnedAgentTreeKeys(
    projectAgentsStore,
    pinnedAgentKeys
  )
  // The Pinned group shows the states of its agents, so they do not count here.
  const statusCounts = useSelector(
    projectAgentsStore,
    (state) =>
      agentStatusCounts(
        state,
        state.agentKeysByProject[project] ?? EMPTY_PROJECT_AGENT_KEYS,
        pinnedAgentKeySet
      ),
    { compare: sameProjectStatusCounts }
  )
  const unpinnedAgentKeys = agentKeys.filter(
    (entryKey) => !pinnedAgentKeySet.has(entryKey)
  )
  const showLoadingSpinner = useDelayedTrue(
    isLoadingAgents,
    SIDEBAR_LOADING_SPINNER_DELAY_MS
  )
  const showLoadingState = isLoadingAgents && allAgentKeys.length === 0
  const showHeaderLoadingSpinner =
    showLoadingSpinner && unpinnedAgentKeys.length === 0 && collapsed
  const hasProjectActions =
    !overlay &&
    Boolean(
      onCreateAgentInProject ||
      onDeleteOldAgentsInProject ||
      onMarkAgentsRead ||
      onRemoveProject ||
      onMoveProject
    )

  const menu = {
    project,
    store: projectAgentsStore,
    actions: {
      onCreateAgentInProject,
      onDeleteOldAgentsInProject,
      onMarkAgentsRead,
      onRemoveProject,
      onMoveProject,
    },
  }

  const projectHeader = (
    // Left item-pad puts the folder icon on the sidebar icon column. The
    // new-agent button stays flush right: its item-size box already holds
    // the item-pad, so its icon ends on the right content edge.
    <div className="group/project-row flex items-center gap-2 rounded-lg pl-(--sidebar-item-pad)">
      <CollapsibleTrigger
        type="button"
        className={cn(
          "group/project-label flex min-w-0 flex-1 cursor-default items-center gap-2 text-left text-sm text-sidebar-foreground"
        )}
        disabled={searchActive || overlay}
        {...(attributes ?? {})}
        {...(listeners ?? {})}
      >
        <ProjectIcon project={project} />
        <span className="max-w-full min-w-0">
          <ProjectPathLabel path={project} />
        </span>
        {!searchActive && !overlay ? (
          collapsed ? (
            <ChevronRightIcon className="size-4 shrink-0 opacity-0 transition-opacity group-hover/project-label:opacity-100 group-focus-visible/project-label:opacity-100" />
          ) : (
            <ChevronDownIcon className="size-4 shrink-0 opacity-0 transition-opacity group-hover/project-label:opacity-100 group-focus-visible/project-label:opacity-100" />
          )
        ) : null}
        {showHeaderLoadingSpinner ? (
          <Spinner size="xs" className="shrink-0" />
        ) : null}
      </CollapsibleTrigger>

      {/* An open project shows its agents; the counts summarize a closed
          one. They stay while a filter is on, so it can be turned off. */}
      {collapsed || statusFilter?.length ? (
        <ProjectCounts
          project={project}
          counts={statusCounts}
          activeFilter={statusFilter}
          disabled={overlay}
          onToggle={(filter) => {
            collapsedProjectStore.setCollapsed(project, false)
            toggleProjectStatusFilter(filter)
          }}
        />
      ) : null}

      {archivedJobAgents > 0 && onOpenArchivedJobs && !overlay ? (
        <TitleTooltip
          title={`${archivedJobAgents} archived agent${archivedJobAgents === 1 ? "" : "s"} with running jobs`}
        >
          <Button
            variant="ghost"
            size="sm"
            aria-label={`${archivedJobAgents} archived agents with running jobs in ${project}`}
            className="h-6 shrink-0 gap-1 px-1.5 text-[11px] font-normal text-sidebar-foreground/50 hover:bg-sidebar-accent hover:text-sidebar-foreground"
            onClick={() => onOpenArchivedJobs(project)}
          >
            <ArchiveIcon className="size-3" />
            <span className="size-1.5 rounded-full bg-success" />
            {archivedJobAgents}
          </Button>
        </TitleTooltip>
      ) : null}

      {onCreateAgentInProject && !overlay && !isMobile ? (
        <ProjectNewAgentButton
          project={project}
          onClick={() => onCreateAgentInProject(project)}
        />
      ) : null}

      {hasProjectActions && isMobile ? (
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                size="icon"
                variant="ghost"
                className="shrink-0 hover:bg-sidebar-accent/50 hover:text-sidebar-accent-foreground"
                aria-label={`Project actions for ${project}`}
              />
            }
          >
            <EllipsisVerticalIcon className="size-4" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-48">
            <ProjectMenuItems Item={DropdownMenuItem} {...menu} />
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </div>
  )

  return (
    <Collapsible
      data-sidebar-agent-group={overlay ? undefined : ""}
      // `ui_show` finds, scrolls to, and highlights the section.
      data-sidebar-project={overlay ? undefined : project}
      data-sidebar-machine={overlay ? undefined : machineId}
      open={!collapsed}
      onOpenChange={(open, details) => {
        if (searchActive || overlay) return
        if (isAltChange(details)) {
          collapsedProjectStore.setAll(collapseAllKeys, !open)
          return
        }
        collapsedProjectStore.setCollapsed(project, !open)
      }}
      className={cn(
        "rounded-lg py-1 transition-colors duration-500 data-ui-show-highlight:bg-sidebar-accent",
        overlay && "bg-sidebar shadow-lg ring-1 ring-sidebar-border/70",
        isAgentDropTarget &&
          !overlay &&
          "bg-sidebar-accent/40 ring-1 ring-sidebar-ring/50",
        isDragging && !overlay && "opacity-0"
      )}
    >
      <SidebarGroup className="px-0 py-0">
        {hasProjectActions && !isMobile ? (
          <ContextMenu>
            <ContextMenuTrigger render={projectHeader} />
            <ContextMenuContent className="w-48">
              <ProjectMenuItems Item={ContextMenuItem} {...menu} />
            </ContextMenuContent>
          </ContextMenu>
        ) : (
          projectHeader
        )}

        {!overlay ? (
          <CollapsibleContent>
            <SidebarGroupContent>
              {showLoadingState ? (
                <div className="flex items-center gap-2 p-2 text-sm text-sidebar-foreground/70">
                  {showLoadingSpinner ? (
                    <Spinner size="xs" />
                  ) : (
                    <span className="size-4" aria-hidden="true" />
                  )}
                  Loading agents…
                </div>
              ) : unpinnedAgentKeys.length > 0 ? (
                <ProjectAgentRows
                  project={project}
                  agentKeys={unpinnedAgentKeys}
                  showAll={searchActive}
                  projectAgentsStore={projectAgentsStore}
                  activeAgentStore={activeAgentStore}
                  selectedAgentKeyStore={selectedAgentKeyStore}
                  pinnedAgentKeys={pinnedAgentKeys}
                  moveTargetProjects={moveTargetProjects}
                  agentsDraggable={agentsDraggable}
                  isMobile={isMobile}
                  setOpenMobile={setOpenMobile}
                  onAgentClick={onAgentClick}
                  onRenameAgent={onRenameAgent}
                  onDeleteAgent={onDeleteAgent}
                  onSetAgentUnread={onSetAgentUnread}
                  onMoveAgent={onMoveAgent}
                  onMoveAgentAnyProject={onMoveAgentAnyProject}
                  onTogglePinnedAgent={onTogglePinnedAgent}
                />
              ) : (
                <div className="p-2 text-sm text-sidebar-foreground/70">
                  {/* "Unpinned" only when agents are pinned. */}
                  {pinnedAgentKeys.length === 0
                    ? searchActive || statusFilter
                      ? "No matching agents."
                      : "No agents."
                    : searchActive || statusFilter
                      ? "No matching unpinned agents."
                      : "No unpinned agents."}
                </div>
              )}
            </SidebarGroupContent>
          </CollapsibleContent>
        ) : null}
      </SidebarGroup>
    </Collapsible>
  )
})

type PinnedAgentGroupProps = {
  pinnedAgentKeys: Array<string>
  /** The group is inside another sidebar group that already adds the side gutter. */
  nested?: boolean
  projectAgentsStore: ProjectAgentsStore
  collapsedProjectStore: CollapsedProjectStore
  /** The groups that an Option-click expands or collapses together. */
  collapseAllKeys: Array<string>
  searchActive: boolean
  activeAgentStore: ActiveSidebarAgentStore
  selectedAgentKeyStore: SelectedAgentKeyStore
  isMobile: boolean
  moveTargetProjects: Array<string>
  setOpenMobile: (open: boolean) => void
  /** False for the agents of another machine. */
  agentsDraggable?: boolean
  onAgentClick?: (entry: AgentListEntry, modifiers: AgentClickModifiers) => void
  onRenameAgent?: (entry: AgentListEntry) => void
  onDeleteAgent?: (
    entry: AgentListEntry,
    options?: { removeWorktree?: boolean }
  ) => void
  onSetAgentUnread?: (entry: AgentListEntry, unread: boolean) => void
  onMoveAgent?: (entry: AgentListEntry, project: string) => void
  onMoveAgentAnyProject?: (entry: AgentListEntry) => void
  onTogglePinnedAgent?: (entry: AgentListEntry) => void
}

function PinnedAgentGroup({
  pinnedAgentKeys,
  nested = false,
  projectAgentsStore,
  collapsedProjectStore,
  collapseAllKeys,
  searchActive,
  activeAgentStore,
  selectedAgentKeyStore,
  isMobile,
  moveTargetProjects,
  setOpenMobile,
  agentsDraggable,
  onAgentClick,
  onRenameAgent,
  onDeleteAgent,
  onSetAgentUnread,
  onMoveAgent,
  onMoveAgentAnyProject,
  onTogglePinnedAgent,
}: PinnedAgentGroupProps) {
  const collapsed = useProjectCollapsed(
    collapsedProjectStore,
    PINNED_AGENT_GROUP_COLLAPSE_KEY,
    searchActive
  )
  const [statusFilter, togglePinnedStatusFilter] = useGroupStatusFilter(
    useMachineId(),
    "pinned"
  )
  // Each pinned agent with its subagent tree.
  const allRows = useSelector(
    projectAgentsStore,
    (state) => pinnedAgentRows(state.agentTree, pinnedAgentKeys),
    { compare: samePinnedAgentRows }
  )
  const rows = useSelector(
    projectAgentsStore,
    (state) => {
      if (!statusFilter) return allRows
      return allRows.filter(({ key }) => {
        const entry = state.entriesByKey.get(key)
        return entry ? agentMatchesStatusFilter(entry, statusFilter) : false
      })
    },
    { compare: samePinnedAgentRows }
  )
  const statusCounts = useSelector(
    projectAgentsStore,
    (state) =>
      agentStatusCounts(
        state,
        allRows.map((row) => row.key)
      ),
    { compare: sameProjectStatusCounts }
  )
  const pinnedAgentKeySet = new Set(pinnedAgentKeys)

  if (pinnedAgentKeys.length === 0) return null

  return (
    <Collapsible
      data-sidebar-agent-group=""
      open={!collapsed}
      onOpenChange={(open, details) => {
        if (searchActive) return
        if (isAltChange(details)) {
          collapsedProjectStore.setAll(collapseAllKeys, !open)
          return
        }
        collapsedProjectStore.setCollapsed(
          PINNED_AGENT_GROUP_COLLAPSE_KEY,
          !open
        )
      }}
    >
      <SidebarGroup className={cn("py-1", nested && "px-0")}>
        {/* Same header shape as a project, so the icon sits on the
            sidebar icon column and the line starts under it. */}
        <div className="flex h-(--sidebar-item-size) items-center gap-2 rounded-lg pl-(--sidebar-item-pad)">
          <CollapsibleTrigger
            type="button"
            className="group/pinned-label flex min-w-0 flex-1 cursor-default items-center gap-2 text-left text-sm text-sidebar-foreground"
            disabled={searchActive}
          >
            <PinIcon className="size-4 shrink-0 text-sidebar-foreground/50" />
            <span className="min-w-0 truncate">Pinned</span>
            {!searchActive ? (
              collapsed ? (
                <ChevronRightIcon className="size-4 shrink-0 opacity-0 transition-opacity group-hover/pinned-label:opacity-100 group-focus-visible/pinned-label:opacity-100" />
              ) : (
                <ChevronDownIcon className="size-4 shrink-0 opacity-0 transition-opacity group-hover/pinned-label:opacity-100 group-focus-visible/pinned-label:opacity-100" />
              )
            ) : null}
          </CollapsibleTrigger>
          {collapsed || statusFilter?.length ? (
            <ProjectCounts
              project="Pinned"
              counts={statusCounts}
              activeFilter={statusFilter}
              disabled={false}
              onToggle={(filter) => {
                collapsedProjectStore.setCollapsed(
                  PINNED_AGENT_GROUP_COLLAPSE_KEY,
                  false
                )
                togglePinnedStatusFilter(filter)
              }}
            />
          ) : null}
        </div>
        <CollapsibleContent>
          <SidebarGroupContent>
            {rows.length === 0 ? (
              <div className="p-2 text-sm text-sidebar-foreground/70">
                No matching pinned agents.
              </div>
            ) : null}
            <div className="relative flex flex-col">
              {rows.length > 0 ? <SidebarTreeLine level={0} /> : null}
              <SidebarMenu>
                {rows.map(({ key: entryKey, depth }) => (
                  <SidebarAgentItem
                    key={entryKey}
                    entryKey={entryKey}
                    inProject
                    projectAgentsStore={projectAgentsStore}
                    activeAgentStore={activeAgentStore}
                    selectedAgentKeyStore={selectedAgentKeyStore}
                    isPinned={pinnedAgentKeySet.has(entryKey)}
                    depth={depth}
                    isMobile={isMobile}
                    overlay={false}
                    agentDraggable={agentsDraggable}
                    moveTargetProjects={moveTargetProjects}
                    setOpenMobile={setOpenMobile}
                    onAgentClick={onAgentClick}
                    onRenameAgent={onRenameAgent}
                    onDeleteAgent={onDeleteAgent}
                    onSetAgentUnread={onSetAgentUnread}
                    onMoveAgent={onMoveAgent}
                    onMoveAgentAnyProject={onMoveAgentAnyProject}
                    onTogglePinnedAgent={onTogglePinnedAgent}
                  />
                ))}
              </SidebarMenu>
            </div>
          </SidebarGroupContent>
        </CollapsibleContent>
      </SidebarGroup>
    </Collapsible>
  )
}

/**
 * New agent on a project row. It shows while the pointer is on the row, on
 * keyboard focus, and always on a touch screen. It keeps its space, so the
 * row does not move.
 */
function ProjectNewAgentButton({
  onClick,
  project,
}: {
  onClick: () => void
  project: string
}) {
  return (
    <TitleTooltip title={`Create an agent in ${project}`}>
      <Button
        size="icon"
        variant="ghost"
        aria-label={`Create an agent in ${project}`}
        className="shrink-0 text-sidebar-foreground/70 opacity-0 group-hover/project-row:opacity-100 hover:bg-sidebar-accent/50 hover:text-sidebar-accent-foreground focus-visible:opacity-100 [@media(hover:none)]:opacity-100"
        onClick={onClick}
      >
        <SquarePenIcon className="size-4" />
      </Button>
    </TitleTooltip>
  )
}

type AppSidebarHeaderProps = {
  onCreateAgent: () => void
  onOpenAgentsDialog: () => void
  onOpenArchivedAgents?: () => void
}

/**
 * The top of the sidebar: a row with the app's mark, its name and Search
 * agents, then New agent and the pages of the window, each as wide as the
 * sidebar. On a phone, the first row also has More, which is at the bottom on
 * the desktop. They cover all machines, so they are here, above the machines.
 * The first row has the height of the conversation header, so their bottom
 * borders meet. The rows are at the same height as in the icon strip.
 */
function AppSidebarHeader({
  onCreateAgent,
  onOpenAgentsDialog,
  onOpenArchivedAgents,
}: AppSidebarHeaderProps) {
  const { isMobile } = useSidebar()
  const machineId = useMachineId()
  return (
    <>
      {/* On the desktop, the window's sidebar button is over the start of
          the row (see `WindowSidebar`). */}
      <div className="flex h-12 shrink-0 items-center gap-1 border-b border-border/70 py-(--sidebar-gutter) pr-(--sidebar-gutter) pl-[calc(var(--sidebar-gutter)+var(--sidebar-item-pad))] md:pl-[calc(var(--sidebar-gutter)+2.5rem)]">
        <SmithMark className="h-2.75 w-5 shrink-0 text-sidebar-foreground" />
        <span className="ml-1.5 min-w-0 truncate text-sm font-semibold tracking-wide text-sidebar-foreground">
          Smith
        </span>
        <span className="ml-auto flex shrink-0 items-center gap-1">
          <SearchAgentsButton onOpenAgentsDialog={onOpenAgentsDialog} />
          {isMobile ? (
            <SidebarMoreMenu onOpenArchivedAgents={onOpenArchivedAgents} />
          ) : null}
        </span>
      </div>
      <div className="flex shrink-0 flex-col gap-1 border-b border-border/70 p-(--sidebar-gutter)">
        <TitleTooltip
          title="New agent"
          side="right"
          kbd={formatShortcutLabel(appShortcut("N"))}
        >
          <SidebarRowButton onClick={onCreateAgent}>
            <SquarePenIcon />
            New agent
          </SidebarRowButton>
        </TitleTooltip>
        {/* The window draws the buttons of its pages here. */}
        <div
          key={`pages:${machineId}`}
          ref={sidebarSlotRef("pages", machineId)}
          className="flex flex-col gap-1"
        />
      </div>
    </>
  )
}

/**
 * A button as wide as the sidebar. Its icon and text are in line with those
 * of the project rows.
 */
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

/** The top of the icon strip: New agent, the pages, and Search agents. */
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
        key={`strip-pages:${machineId}`}
        ref={sidebarSlotRef("strip-pages", machineId)}
        className="flex flex-col gap-1"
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
  /** The side of the tooltip. */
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
          // On mobile, the sidebar sheet covers the search dialog.
          if (isMobile) setOpenMobile(false)
          onOpenAgentsDialog()
        }}
      >
        <SearchIcon />
      </Button>
    </TitleTooltip>
  )
}

/** The mark of a button for what is wrong, or for news. */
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

/**
 * About Smith: updates, what is new, and GitHub. In the icon strip and on a
 * phone, the buttons of the footer have no room, so they come first here.
 */
function SidebarMoreMenu({
  onOpenArchivedAgents,
  inFooter = false,
  side,
}: Pick<AppSidebarHeaderProps, "onOpenArchivedAgents"> & {
  /** The other items have their own buttons beside this menu. */
  inFooter?: boolean
  /** The side of the tooltip and the menu. */
  side?: "right" | "top"
}) {
  const machineId = useMachineId()
  const updateReady = useServerUpdateReady(machineId)
  const machinesAttention = useMachinesAttention()
  // Machines is then in this menu, so its button has the mark for them.
  const attention = inFooter ? undefined : machinesAttention
  const opensPageRef = React.useRef(false)
  return (
    <DropdownMenu>
      <TitleTooltip
        title={attention ? `More: ${attention}` : "More"}
        side={side}
        group={side === "right" ? stripTooltips : undefined}
      >
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              size="icon"
              aria-label={["More", attention, updateReady && "update ready"]
                .filter(Boolean)
                .join(", ")}
              className="relative hover:bg-sidebar-accent/50 hover:text-sidebar-accent-foreground"
            />
          }
        >
          <EllipsisIcon />
          {attention || updateReady ? (
            <SidebarButtonMark urgent={Boolean(attention)} />
          ) : null}
        </DropdownMenuTrigger>
      </TitleTooltip>
      <DropdownMenuContent
        side={side}
        align={side === "top" ? "start" : "end"}
        className="w-56"
        // A page takes the focus itself.
        finalFocus={() => {
          const opensPage = opensPageRef.current
          opensPageRef.current = false
          return !opensPage
        }}
      >
        {inFooter ? null : (
          <SidebarFooterMenuItems
            onOpenArchivedAgents={onOpenArchivedAgents}
            onOpenPage={() => {
              opensPageRef.current = true
            }}
          />
        )}
        <SmithMenuItems />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** The buttons of the footer as items of the More menu. */
function SidebarFooterMenuItems({
  onOpenArchivedAgents,
  onOpenPage,
}: Pick<AppSidebarHeaderProps, "onOpenArchivedAgents"> & {
  onOpenPage: () => void
}) {
  const { isMobile, setOpenMobile } = useSidebar()
  const machineId = useMachineId()
  const pages = useWindowPages()
  const closeSheet = () => {
    if (isMobile) setOpenMobile(false)
  }
  return (
    <>
      {onOpenArchivedAgents ? (
        <DropdownMenuItem
          onClick={() => {
            closeSheet()
            onOpenArchivedAgents()
          }}
        >
          <ArchiveIcon />
          Archived agents
        </DropdownMenuItem>
      ) : null}
      {FOOTER_PAGES.map((page) => (
        <WindowPageMenuItem
          key={page.id}
          page={page}
          onOpen={(byKeyboard) => {
            onOpenPage()
            pages.open(page.id, { byKeyboard })
            closeSheet()
          }}
        />
      ))}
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

const FOOTER_PAGES = WINDOW_PAGES.filter((page) => page.inFooter)
const noAttention = () => undefined

/** A page of the footer in the More menu. */
function WindowPageMenuItem({
  page,
  onOpen,
}: {
  page: WindowPage
  onOpen: (byKeyboard: boolean) => void
}) {
  const isCurrent = useWindowPage() === page.id
  const usePageAttention = page.useAttention ?? noAttention
  const attention = usePageAttention()
  const Icon = page.icon
  return (
    <DropdownMenuItem
      aria-label={[page.title, attention].filter(Boolean).join(", ")}
      aria-current={isCurrent ? "page" : undefined}
      data-window-page-button={page.id}
      // A click without a pointer is a key.
      onClick={(event) => onOpen(event.detail === 0)}
      onPointerEnter={() => void page.preload()}
    >
      <Icon />
      {page.title}
      {attention ? (
        <span
          aria-hidden="true"
          data-window-page-attention
          className="size-2 rounded-full bg-destructive"
        />
      ) : null}
      <DropdownMenuShortcut>
        {formatShortcutLabel(appShortcut(page.shortcutKey))}
      </DropdownMenuShortcut>
    </DropdownMenuItem>
  )
}

/**
 * The bottom of the open sidebar on the desktop: buttons, then More. In the
 * icon strip and on a phone, the buttons are items of More, in this order.
 */
function SidebarFooterButtons({
  onOpenArchivedAgents,
}: Pick<AppSidebarHeaderProps, "onOpenArchivedAgents">) {
  const machineId = useMachineId()
  return (
    <span className="flex items-center gap-1">
      {onOpenArchivedAgents ? (
        <SidebarFooterButton
          title="Archived agents"
          onClick={onOpenArchivedAgents}
        >
          <ArchiveIcon />
        </SidebarFooterButton>
      ) : null}
      {FOOTER_PAGES.map((page) => (
        <WindowPageFooterButton key={page.id} page={page} />
      ))}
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
      <SidebarMoreMenu inFooter side="top" />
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
        className="relative hover:bg-sidebar-accent/50 hover:text-sidebar-accent-foreground aria-[current]:bg-sidebar-accent aria-[current]:text-sidebar-accent-foreground"
        aria-label={title}
        {...props}
      />
    </TitleTooltip>
  )
}

function WindowPageFooterButton({ page }: { page: WindowPage }) {
  const pages = useWindowPages()
  const isCurrent = useWindowPage() === page.id
  const usePageAttention = page.useAttention ?? noAttention
  const attention = usePageAttention()
  const Icon = page.icon
  return (
    <SidebarFooterButton
      title={[page.title, attention].filter(Boolean).join(", ")}
      tooltip={attention ? `${page.title}: ${attention}` : page.title}
      kbd={formatShortcutLabel(appShortcut(page.shortcutKey))}
      aria-current={isCurrent ? "page" : undefined}
      data-window-page-button={page.id}
      // A click without a pointer is a key.
      onClick={(event) =>
        pages.open(page.id, { byKeyboard: event.detail === 0 })
      }
      onPointerEnter={() => void page.preload()}
    >
      <Icon />
      {attention ? <SidebarButtonMark urgent /> : null}
    </SidebarFooterButton>
  )
}

type AppSidebarProjectsHeaderProps = {
  agentSearch: string
  matchingAgentCount: number
  collapsed: boolean
  hasProjects: boolean
  onOpenAddProjectDialog: () => void
}

function AppSidebarProjectsHeader({
  agentSearch,
  matchingAgentCount,
  collapsed,
  hasProjects,
  onOpenAddProjectDialog,
}: AppSidebarProjectsHeaderProps) {
  const searchActive = agentSearch.trim().length > 0

  return (
    // pr-0: the item-size icon buttons already hold the item-pad, so their
    // icons end on the right content edge, with the search Kbd.
    <SidebarGroupLabel className="group/heading justify-between gap-3 pr-0">
      <CollapsibleTrigger
        type="button"
        className="group/projects-label flex min-w-0 flex-1 items-center gap-2 text-left outline-hidden"
      >
        <span className="min-w-0 truncate">
          {searchActive
            ? `${matchingAgentCount} matching agent${matchingAgentCount === 1 ? "" : "s"}`
            : "Projects"}
        </span>
        {!searchActive ? (
          collapsed ? (
            <ChevronRightIcon className="size-4 shrink-0 text-sidebar-foreground/60" />
          ) : (
            <ChevronDownIcon className="size-4 shrink-0 text-sidebar-foreground/60" />
          )
        ) : null}
      </CollapsibleTrigger>
      <ProjectActions
        alwaysVisible={!hasProjects}
        onOpenAddProjectDialog={onOpenAddProjectDialog}
      />
    </SidebarGroupLabel>
  )
}

/**
 * Add project. It is on the "Projects" heading, or on each machine heading
 * when the sidebar has a group for each machine. The shortcut adds a
 * project on the machine that shows, so only its button shows the key.
 */
/**
 * Add project, in the heading of the projects or of a machine. As the New
 * agent button of a project row, it shows only on hover or keyboard focus,
 * and always on a touch screen.
 */
export function ProjectActions({
  onOpenAddProjectDialog,
  title = "Add project",
  showShortcut = true,
  alwaysVisible = false,
}: {
  onOpenAddProjectDialog: () => void
  title?: string
  showShortcut?: boolean
  /** Without projects, nothing else shows how to add one. */
  alwaysVisible?: boolean
}) {
  return (
    <span className="flex items-center gap-1">
      <TitleTooltip
        title={title}
        kbd={showShortcut ? formatShortcutLabel(appShortcut("D")) : undefined}
      >
        <Button
          variant="ghost"
          size="icon"
          className={cn(
            "hover:bg-sidebar-accent/50 hover:text-sidebar-accent-foreground",
            !alwaysVisible &&
              "opacity-0 group-hover/heading:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100"
          )}
          onClick={onOpenAddProjectDialog}
          aria-label={title}
        >
          <FolderPlusIcon />
        </Button>
      </TitleTooltip>
    </span>
  )
}

const NO_MOVE_TARGET_PROJECTS: Array<string> = []

/** An agent of another machine, from its summary, as a sidebar entry. */
function machineSummaryEntry(agent: MachineAgentSummary): AgentListEntry {
  return {
    id: agent.id,
    // The agent path of a Smith server. With it, the rename and archive
    // routes find the agent, and the key of the row matches the pinned
    // agent keys of that machine.
    path: `smith:${agent.id}`,
    cwd: agent.project || agent.cwd,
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

/**
 * The sidebar projects of a machine with their agents, as the machine
 * shows them when it is the machine of the page. `projects` is the
 * project list of this browser's copy of the machine's sidebar state, as
 * the shell of the machine reads it; without a copy, the summary's list.
 */
function groupMachineAgents(
  machine: MachineInfo,
  projects = machine.summary?.projects ?? []
) {
  const summary = machine.summary
  const agentsByProject: Record<string, Array<AgentListEntry>> = {}
  for (const project of projects) agentsByProject[project] = []
  for (const agent of summary?.agents ?? []) {
    const project = agent.project || agent.cwd
    agentsByProject[project]?.push(machineSummaryEntry(agent))
  }
  return { projects, agentsByProject }
}

/**
 * The agents of a machine summary by project, as sidebar entries. The shell
 * of a machine shows them in a project until its own list of the project
 * loads, so the rows stay when the machine opens.
 */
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

/** The stored project list of a machine, or null when this browser has none. */
function readStoredMachineProjects(machineId: string) {
  const stored = readStoredSidebarProjects(machineId)
  return stored.hasStoredValue ? stored.projects : null
}

/**
 * The project list and the pinned agent keys of another machine, from the
 * same local copy of the machine's sidebar state that its shell reads, so
 * the machine shows the same projects in the same order when it opens.
 * The machine's server keeps the shared state, so this starts the sidebar
 * sync of that machine. The sync keeps the local copy and sends changes to
 * it.
 */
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
    // Only the shown machine gets the changes of other devices on its event
    // stream. Read the shared state again when the machine stops showing,
    // and when the window comes back.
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

  const toggle = (key: string) => {
    const current = readStoredPinnedAgentKeys(machineId)
    const next = current.includes(key)
      ? current.filter((entry) => entry !== key)
      : [key, ...current]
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
    togglePinnedKey: toggle,
    storedProjects: projects,
    setStoredProjects,
  }
}

/** The content of the group of another machine of the hub. */
export function OtherMachineProjects({ machine }: { machine: MachineInfo }) {
  // The window keeps the data of the machine (`OtherMachineAgentSource`),
  // so its agents also show when the group is folded.
  const source = useSidebarAgentSource(machine.id)
  if (!source) return null
  return <OtherMachineGroupedProjects machine={machine} source={source} />
}

/**
 * The data and the actions of the sidebar of another machine, from its
 * summary.
 */
function useOtherMachineSidebar(machine: MachineInfo) {
  const { isMobile, setOpenMobile } = useSidebar()
  const {
    pinnedAgentKeys: storedPinnedKeys,
    togglePinnedKey,
    storedProjects,
    setStoredProjects,
  } = useOtherMachineStoredSidebar(machine.id, machine.state === "online")
  const projectList = storedProjects ?? machine.summary?.projects ?? []
  const allGrouped = groupMachineAgents(machine, projectList)
  const statusFilter = useAgentStatusFilter(machine.id)
  // A click on a count in the machine heading shows only the agents with
  // that state.
  let grouped = allGrouped
  if (statusFilter) {
    // The subagents of a pinned agent show in the Pinned group too.
    const pinned = pinnedAgentTreeKeys(
      buildAgentTree(Object.values(allGrouped.agentsByProject).flat()),
      storedPinnedKeys
    )
    const filtered = filterProjectAgentsByStatus(
      allGrouped.projects,
      allGrouped.agentsByProject,
      statusFilter,
      (entry) => pinned.has(agentListEntryKey(entry))
    )
    grouped = {
      projects: filtered.visibleProjects,
      agentsByProject: filtered.filteredAgents,
    }
  }
  const [stores] = React.useState(() => ({
    agents: createProjectAgentsStore(grouped.agentsByProject, {}),
    // The same store as the shell of the machine.
    collapsed: collapsedProjectStoreFor(machine.id),
    active: createActiveSidebarAgentStore(),
    selected: createSelectedAgentKeyStore(),
  }))

  React.useEffect(() => {
    stores.agents.setData(
      grouped.agentsByProject,
      {},
      allGrouped.agentsByProject
    )
  }, [grouped, allGrouped, stores])

  const online = machine.state === "online"
  // Only the pins of agents in the summary: the summary does not have
  // archived agents, and it stops at 200 agents.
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
  }>()
  // Archive at once, like the agents of this machine; ask only when the
  // agent's working subagents would lose their reports.
  const archiveAgent = (entry: AgentListEntry) => {
    if (entry.streaming) {
      toast.error(workingAgentsMessage([entry]))
      return
    }
    const subagents = workingSubagents(
      [entry],
      Object.values(grouped.agentsByProject).flat()
    )
    if (subagents.length > 0) {
      setArchiveRequest({ entry, subagents })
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
        onTogglePinnedAgent: (entry: AgentListEntry) =>
          togglePinnedKey(agentListEntryKey(entry)),
      }
    : { onAgentClick: openAgent }
  // The Terminal tab of another machine is not on this page: a click on
  // a job dot opens the agent there.
  const jobActions: SidebarAgentJobsActions = {
    machineId: machine.id,
    openJob: (entry: AgentListEntry) => {
      if (isMobile) setOpenMobile(false)
      openAgent(entry)
    },
  }
  const createAgent = (project: string) => {
    if (isMobile) setOpenMobile(false)
    openMachine(machine.id, {
      action: { type: "new-agent", project },
    })
  }
  // The sidebar sync sends the new list to the machine.
  const removeProject = (project: string) => {
    stores.collapsed.remove(project)
    setStoredProjects(projectList.filter((entry) => entry !== project))
  }
  const moveProject = (project: string) => {
    if (isMobile) setOpenMobile(false)
    emitSmithEvent("smith:move-project", { machineId: machine.id, project })
  }
  const projectActions: SidebarProjectActions = online
    ? {
        onCreateAgentInProject: createAgent,
        onMarkAgentsRead: (entries) =>
          setOtherMachineAgentsUnread(machine.id, entries, false),
        onRemoveProject: removeProject,
        onMoveProject: moveProject,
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
        onOpenChange={(open) => {
          if (!open) setArchiveRequest(undefined)
        }}
      />
    </>
  )

  return {
    grouped,
    allProjects: projectList,
    stores,
    pinnedAgentKeys,
    agentActions,
    projectActions,
    jobActions,
    dialogs,
  }
}

/**
 * The projects and agents of another machine of the hub, from its
 * summary. They look like the projects of this machine. A click opens the
 * agent on its machine; the new-agent button of a project opens the
 * machine and starts an agent there. Pin, rename, and archive change the
 * agent on its machine.
 */
function OtherMachineGroupedProjects({
  machine,
  source,
}: {
  machine: MachineInfo
  source: SidebarAgentSource
}) {
  const { isMobile, setOpenMobile } = useSidebar()
  const {
    projects,
    store,
    activeAgentStore,
    selectedAgentKeyStore,
    pinnedAgentKeys,
    agentActions,
    projectActions,
    jobActions,
  } = source
  const statusFilter = useAgentStatusFilter(machine.id)
  // The same store as the shell of the machine.
  const collapsedProjectStore = collapsedProjectStoreFor(machine.id)
  const collapseAllKeys = [PINNED_AGENT_GROUP_COLLAPSE_KEY, ...projects]
  useSmithEvent("smith:collapse-projects", (detail) => {
    if (detail.machineId === machine.id)
      collapsedProjectStore.setAll(collapseAllKeys, detail.collapsed)
  })

  // A machine without projects: add the first one there. The heading
  // shows the state of a machine that is not online.
  if (statusFilter && projects.length === 0 && pinnedAgentKeys.length === 0)
    return <NoFilteredAgents />
  if (!statusFilter && projects.length === 0) {
    if (machine.state !== "online") return null
    return <OtherMachineAddProjectButton machineId={machine.id} />
  }

  return (
    <SidebarAgentJobsContext value={jobActions}>
      <PinnedAgentGroup
        nested
        pinnedAgentKeys={pinnedAgentKeys}
        projectAgentsStore={store}
        collapsedProjectStore={collapsedProjectStore}
        collapseAllKeys={collapseAllKeys}
        searchActive={Boolean(statusFilter)}
        activeAgentStore={activeAgentStore}
        selectedAgentKeyStore={selectedAgentKeyStore}
        isMobile={isMobile}
        moveTargetProjects={NO_MOVE_TARGET_PROJECTS}
        setOpenMobile={setOpenMobile}
        agentsDraggable={false}
        {...agentActions}
      />
      {projects.map((project) => (
        <ProjectAgentGroup
          key={project}
          project={project}
          projectAgentsStore={store}
          collapsedProjectStore={collapsedProjectStore}
          collapseAllKeys={collapseAllKeys}
          searchActive={Boolean(statusFilter)}
          moveTargetProjects={NO_MOVE_TARGET_PROJECTS}
          activeAgentStore={activeAgentStore}
          selectedAgentKeyStore={selectedAgentKeyStore}
          pinnedAgentKeys={pinnedAgentKeys}
          isMobile={isMobile}
          setOpenMobile={setOpenMobile}
          agentsDraggable={false}
          {...agentActions}
          {...projectActions}
        />
      ))}
    </SidebarAgentJobsContext>
  )
}

/** A machine group with a state filter and no matching agents. */
function NoFilteredAgents() {
  return (
    <p className="px-(--sidebar-item-pad) py-1 text-xs text-sidebar-foreground/50">
      No agents with these states.
    </p>
  )
}

/** "Add project…" on a machine without projects. */
function OtherMachineAddProjectButton({ machineId }: { machineId: string }) {
  return (
    <AddFirstProjectButton
      onClick={() =>
        openMachine(machineId, { action: { type: "add-project" } })
      }
    />
  )
}

/**
 * "Add project…" in the group of a machine without projects. The shown
 * machine and the other machines show the same button.
 */
function AddFirstProjectButton({ onClick }: { onClick: () => void }) {
  const { isMobile, setOpenMobile } = useSidebar()
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <SidebarMenuButton
          type="button"
          className="text-sidebar-foreground/60"
          onClick={() => {
            if (isMobile) setOpenMobile(false)
            onClick()
          }}
        >
          <FolderPlusIcon className="text-sidebar-foreground/50" />
          <span>Add project…</span>
        </SidebarMenuButton>
      </SidebarMenuItem>
    </SidebarMenu>
  )
}

// ---------------------------------------------------------------------------
// The agent sources: each machine gives its agents to the window. The shell
// of the shown machine gives its live data, and the window gives the hub
// summaries of the other machines.

type SidebarAgentActions = Pick<
  SidebarAgentItemProps,
  | "onAgentClick"
  | "onRenameAgent"
  | "onDeleteAgent"
  | "onSetAgentUnread"
  | "onMoveAgent"
  | "onMoveAgentAnyProject"
  | "onTogglePinnedAgent"
>

type SidebarProjectActions = Pick<
  ProjectAgentGroupProps,
  | "onCreateAgentInProject"
  | "onDeleteOldAgentsInProject"
  | "onMarkAgentsRead"
  | "onRemoveProject"
  | "onMoveProject"
>

const AGENT_ACTION_NAMES = [
  "onAgentClick",
  "onRenameAgent",
  "onDeleteAgent",
  "onSetAgentUnread",
  "onMoveAgent",
  "onMoveAgentAnyProject",
  "onTogglePinnedAgent",
] as const satisfies ReadonlyArray<keyof SidebarAgentActions>

const PROJECT_ACTION_NAMES = [
  "onCreateAgentInProject",
  "onDeleteOldAgentsInProject",
  "onMarkAgentsRead",
  "onRemoveProject",
  "onMoveProject",
] as const satisfies ReadonlyArray<keyof SidebarProjectActions>

/**
 * The agents of one machine with their actions, for the parts of the
 * sidebar that the window draws: the groups of the other machines, the
 * icon strip of a collapsed sidebar, and the inbox.
 */
export type SidebarAgentSource = {
  machineId: string
  store: ProjectAgentsStore
  activeAgentStore: ActiveSidebarAgentStore
  selectedAgentKeyStore: SelectedAgentKeyStore
  projects: Array<string>
  /** Also the projects that a state filter hides. */
  allProjects: Array<string>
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

/**
 * Actions that do not change from render to render: each one calls the
 * newest action of its name. Only the actions that `current` has are set,
 * so a menu shows the same items as before.
 */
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

/** Gives the agents of a machine to the window while the component shows. */
function useRegisterSidebarAgentSource(source: SidebarAgentSource) {
  const latestRef = React.useRef(source)
  React.useLayoutEffect(() => {
    latestRef.current = source
  })
  // Register again only when the data of the list changes. The actions
  // change at each render, so the list calls the newest ones.
  const signature = [
    source.machineId,
    source.projects.join("\n"),
    source.allProjects.join("\n"),
    source.pinnedAgentKeys.join("\n"),
    source.moveTargetProjects.join("\n"),
    actionNames(source.agentActions),
    actionNames(source.projectActions),
  ].join("\0")
  const { store, activeAgentStore, selectedAgentKeyStore } = source
  // A layout effect: when the page shows another machine, the source of
  // the shell and the source from the summary change places before the
  // browser paints, so the rows of the machine do not leave for a frame.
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

/** The agent sources in the order of the sidebar's machines. */
export function useOrderedAgentSources(machines: Array<MachineInfo>) {
  const sources = useSelector(sidebarAgentSources, (value) => value)
  const order = machines.map((machine) => machine.id)
  return [
    ...order.flatMap((id) => {
      const source = sources.get(id)
      return source ? [source] : []
    }),
    // The shown machine, before the machine list loads.
    ...[...sources.values()].filter(
      (source) => !order.includes(source.machineId)
    ),
  ]
}

function useSidebarAgentSource(machineId: string) {
  return useSelector(sidebarAgentSources, (sources) => sources.get(machineId))
}

/** The open agent of the shown machine is in the project. */
export function useProjectHasActiveAgent(
  store: ProjectAgentsStore,
  activeAgentStore: ActiveSidebarAgentStore | undefined,
  project: string
) {
  const [noActiveAgent] = React.useState(createActiveSidebarAgentStore)
  const active = useSelector(
    activeAgentStore ?? noActiveAgent,
    (value) => value,
    {
      compare: (left, right) =>
        left.agentId === right.agentId && left.agentKey === right.agentKey,
    }
  )
  return useSelector(store, (state) => {
    if (!active.agentId && !active.agentKey) return false
    const keys = state.agentKeysByProject[project] ?? EMPTY_PROJECT_AGENT_KEYS
    return keys.some((key) => {
      if (active.agentKey && key === active.agentKey) return true
      return Boolean(
        active.agentId && state.entriesByKey.get(key)?.id === active.agentId
      )
    })
  })
}

/**
 * The agent source of another machine. The window has one for each machine
 * that does not show, also when its group is folded. It draws only the
 * rename and archive dialogs.
 */
export function OtherMachineAgentSource({ machine }: { machine: MachineInfo }) {
  const {
    grouped,
    allProjects,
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
    allProjects,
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
  agentSearch,
  onOpenAgentsDialog,
  visibleProjects,
  allProjects,
  projectAgentsStore,
  matchingAgentCount,
  selectedAgentKeys,
  activeAgentId,
  activeAgentKey,
  pinnedAgentKeys,
  emptyStateText,
  statusFilterActive = false,
  onOpenAddProjectDialog: openAddProjectDialog,
  onAgentClick,
  onRenameAgent: renameAgent,
  onDeleteAgent: deleteAgent,
  onSetAgentUnread,
  onMoveAgent,
  onMoveAgentAnyProject: moveAgentAnyProject,
  onTogglePinnedAgent,
  onCreateAgentInProject,
  onDeleteOldAgentsInProject: deleteOldAgentsInProject,
  onMarkAgentsRead,
  onRemoveProject,
  onReorderProjects,
  onCreateAgent,
  onOpenArchivedAgents,
  archivedJobAgents,
  onOpenArchivedJobs: openArchivedJobs,
}: AppSidebarProps) {
  const machineId = useMachineId()
  const { isMobile, setOpenMobile } = useSidebar()
  // On mobile, the sidebar is a modal sheet above the page, so it covers a
  // dialog that opens from it. The actions that open a dialog close it first.
  const closingSheet = <Args extends Array<unknown>>(
    action: (...args: Args) => void
  ) => {
    return (...args: Args) => {
      if (isMobile) setOpenMobile(false)
      action(...args)
    }
  }
  const onOpenAddProjectDialog = closingSheet(openAddProjectDialog)
  const onRenameAgent = renameAgent && closingSheet(renameAgent)
  const onDeleteAgent = deleteAgent && closingSheet(deleteAgent)
  const onMoveAgentAnyProject =
    moveAgentAnyProject && closingSheet(moveAgentAnyProject)
  const onDeleteOldAgentsInProject =
    deleteOldAgentsInProject && closingSheet(deleteOldAgentsInProject)
  const onOpenArchivedJobs = openArchivedJobs && closingSheet(openArchivedJobs)
  const searchActive = agentSearch.trim().length > 0
  // A search or a state filter shows all matching agents, with their
  // groups open, and stops the drag to reorder.
  const listFiltered = searchActive || statusFilterActive
  const projectOrderingEnabled = !listFiltered && visibleProjects.length > 1
  const [activeProject, setActiveProject] = React.useState<string | null>(null)
  const [activeAgentDrag, setActiveAgentDrag] = React.useState<{
    entryKey: string
    entry: AgentListEntry
    sourceProject: string
  } | null>(null)
  const [agentDropProject, setAgentDropProject] = React.useState<string | null>(
    null
  )
  const [previewProjectOrder, setPreviewProjectOrder] =
    React.useState<Array<string> | null>(null)
  // The same store as the summary rows of the machine, when another
  // machine shows (see `sidebar-view-state.ts`).
  const collapsedProjectStore = collapsedProjectStoreFor(machineId)
  const [selectedAgentKeyStore] = React.useState(createSelectedAgentKeyStore)
  const [activeAgentStore] = React.useState(createActiveSidebarAgentStore)
  const covered = useWindowPage() !== undefined
  // With a group for each machine, the machine heading replaces the
  // "Projects" heading and takes its buttons, so all machine groups have
  // the same levels: machine, project, agent. A search still shows the
  // heading, with its count of matches.
  const hasMachineGroups = useHasMachineGroups()
  const showProjectsHeader = !hasMachineGroups || searchActive
  const projectsCollapsed = useProjectCollapsed(
    collapsedProjectStore,
    PROJECTS_AGENT_GROUP_COLLAPSE_KEY,
    searchActive
  )
  // An Option-click on the pinned group or a project expands or collapses
  // all of them.
  const collapseAllKeys = [PINNED_AGENT_GROUP_COLLAPSE_KEY, ...visibleProjects]

  React.useLayoutEffect(() => {
    // One selected agent is the agent of the shell. Behind a page, its row
    // is not the current one.
    selectedAgentKeyStore.setKeys(
      covered && selectedAgentKeys.length === 1 ? [] : selectedAgentKeys
    )
  }, [covered, selectedAgentKeyStore, selectedAgentKeys])

  React.useLayoutEffect(() => {
    activeAgentStore.setActive({
      agentId: activeAgentId,
      agentKey: activeAgentKey,
      covered,
    })
  }, [activeAgentId, activeAgentKey, activeAgentStore, covered])

  const sensors = useDragSensors()

  useSmithEvent("smith:collapse-projects", (detail) => {
    if (detail.machineId === machineId)
      collapsedProjectStore.setAll(collapseAllKeys, detail.collapsed)
  })

  React.useEffect(() => {
    if (projectOrderingEnabled) return
    setActiveProject(null)
    setPreviewProjectOrder(null)
  }, [projectOrderingEnabled])

  const orderedVisibleProjects = (() => {
    if (!previewProjectOrder || previewProjectOrder.length === 0) {
      return visibleProjects
    }

    const visibleProjectSet = new Set(visibleProjects)
    const orderedProjects = previewProjectOrder.filter((project) =>
      visibleProjectSet.has(project)
    )
    const missingProjects = visibleProjects.filter(
      (project) => !orderedProjects.includes(project)
    )

    return [...orderedProjects, ...missingProjects]
  })()

  React.useEffect(() => {
    if (!previewProjectOrder) return
    if (!projectOrderEqual(orderedVisibleProjects, visibleProjects)) {
      return
    }

    setPreviewProjectOrder(null)
  }, [orderedVisibleProjects, previewProjectOrder, visibleProjects])

  const removeProject = (project: string) => {
    collapsedProjectStore.remove(project)
    onRemoveProject?.(project)
  }

  const movePreviewProject = (activeId: string, overId: string) => {
    setPreviewProjectOrder((current) => {
      const baseOrder =
        current && current.length > 0 ? current : visibleProjects
      const oldIndex = baseOrder.indexOf(activeId)
      const newIndex = baseOrder.indexOf(overId)
      if (oldIndex === -1 || newIndex === -1 || oldIndex === newIndex) {
        return current
      }
      return arrayMove(baseOrder, oldIndex, newIndex)
    })
  }

  const handleDragStart = (event: DragStartEvent) => {
    const activeData = event.active.data.current as
      | {
          type?: string
          entry?: AgentListEntry
          entryKey?: string
          sourceProject?: string
        }
      | undefined

    if (activeData?.type === "agent" && activeData.entry) {
      if (isMobile) return
      setActiveAgentDrag({
        entryKey: activeData.entryKey || String(event.active.id),
        entry: activeData.entry,
        sourceProject: activeData.sourceProject || activeData.entry.cwd || "",
      })
      setAgentDropProject(null)
      return
    }

    if (activeData?.type !== "project" || !projectOrderingEnabled) return
    setActiveProject(String(event.active.id))
    setPreviewProjectOrder(visibleProjects)
  }

  const handleDragOver = (event: DragOverEvent) => {
    const activeData = event.active.data.current as
      | { type?: string; sourceProject?: string }
      | undefined
    const activeId = String(event.active.id)
    const overId = event.over ? String(event.over.id) : ""

    if (activeData?.type === "agent") {
      if (isMobile) return
      const overProject = visibleProjects.includes(overId) ? overId : ""
      setAgentDropProject(
        overProject && overProject !== activeData.sourceProject
          ? overProject
          : null
      )
      return
    }

    if (!projectOrderingEnabled) return
    if (!activeId || !overId || activeId === overId) return
    movePreviewProject(activeId, overId)
  }

  const handleDragCancel = () => {
    setActiveProject(null)
    setActiveAgentDrag(null)
    setAgentDropProject(null)
    setPreviewProjectOrder(null)
  }

  const handleDragEnd = (event: DragEndEvent) => {
    const activeData = event.active.data.current as
      | { type?: string; entry?: AgentListEntry; sourceProject?: string }
      | undefined
    const activeId = String(event.active.id)
    const overId = event.over ? String(event.over.id) : ""

    if (activeData?.type === "agent") {
      if (isMobile) {
        setActiveAgentDrag(null)
        setAgentDropProject(null)
        return
      }
      const targetProject = visibleProjects.includes(overId) ? overId : ""
      if (
        activeData.entry &&
        targetProject &&
        targetProject !== activeData.sourceProject
      ) {
        onMoveAgent?.(activeData.entry, targetProject)
      }
      setActiveAgentDrag(null)
      setAgentDropProject(null)
      return
    }

    let nextOrder = previewProjectOrder
    if (
      projectOrderingEnabled &&
      (!nextOrder || nextOrder.length === 0) &&
      activeId &&
      overId &&
      activeId !== overId
    ) {
      const oldIndex = visibleProjects.indexOf(activeId)
      const newIndex = visibleProjects.indexOf(overId)
      if (oldIndex !== -1 && newIndex !== -1) {
        nextOrder = arrayMove(visibleProjects, oldIndex, newIndex)
      }
    }

    if (
      nextOrder &&
      nextOrder.length > 0 &&
      !projectOrderEqual(nextOrder, visibleProjects)
    ) {
      onReorderProjects?.(nextOrder)
    }

    setActiveProject(null)
    setPreviewProjectOrder(null)
  }

  // The window draws the sidebar and its machine headings
  // (`window-sidebar.tsx`). This shell fills the slots of its machine when
  // its machine shows.
  const topSlot = useSidebarSlot("top", machineId)
  const bottomSlot = useSidebarSlot("bottom", machineId)
  const stripTopSlot = useSidebarSlot("strip-top", machineId)
  const stripBottomSlot = useSidebarSlot("strip-bottom", machineId)
  // A click on a job dot selects the agent and shows the job in its
  // Terminal tab.
  const jobActions = {
    machineId,
    openJob: (entry: AgentListEntry, job: AgentJob) => {
      onAgentClick?.(entry, { multiSelectKey: false, shiftKey: false })
      if (isMobile) setOpenMobile(false)
      openJobTerminal(job.id, entry.id)
    },
  }
  const agentActions: SidebarAgentActions = {
    onAgentClick,
    onRenameAgent,
    onDeleteAgent,
    onSetAgentUnread,
    onMoveAgent,
    onMoveAgentAnyProject,
    onTogglePinnedAgent,
  }
  const projectActions: SidebarProjectActions = {
    onCreateAgentInProject,
    onDeleteOldAgentsInProject,
    onMarkAgentsRead,
    onRemoveProject: onRemoveProject ? removeProject : undefined,
    onMoveProject: (project: string) => {
      if (isMobile) setOpenMobile(false)
      emitSmithEvent("smith:move-project", { machineId, project })
    },
  }
  // The window draws the agents of this machine in the icon strip and in the
  // inbox.
  useRegisterSidebarAgentSource({
    machineId,
    store: projectAgentsStore,
    activeAgentStore,
    selectedAgentKeyStore,
    projects: visibleProjects,
    allProjects,
    pinnedAgentKeys,
    moveTargetProjects: visibleProjects,
    agentActions,
    projectActions,
    jobActions,
  })
  const contentSlot = useSidebarSlot("content", machineId)
  // On mobile, the menus of the rows render in the sidebar sheet.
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
              onOpenArchivedAgents={onOpenArchivedAgents}
            />,
            topSlot
          )
        : null}
      {bottomSlot
        ? createPortal(
            <SidebarFooterButtons
              onOpenArchivedAgents={onOpenArchivedAgents}
            />,
            bottomSlot
          )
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
            <SidebarMoreMenu
              onOpenArchivedAgents={onOpenArchivedAgents}
              side="right"
            />,
            stripBottomSlot
          )
        : null}
      {contentSlot
        ? createPortal(
            <SidebarAgentJobsContext value={jobActions}>
              <DndContext
                sensors={sensors}
                collisionDetection={closestCenter}
                onDragStart={handleDragStart}
                onDragOver={handleDragOver}
                onDragEnd={handleDragEnd}
                onDragCancel={handleDragCancel}
              >
                <PinnedAgentGroup
                  pinnedAgentKeys={pinnedAgentKeys}
                  projectAgentsStore={projectAgentsStore}
                  collapsedProjectStore={collapsedProjectStore}
                  collapseAllKeys={collapseAllKeys}
                  searchActive={listFiltered}
                  activeAgentStore={activeAgentStore}
                  selectedAgentKeyStore={selectedAgentKeyStore}
                  isMobile={isMobile}
                  moveTargetProjects={visibleProjects}
                  setOpenMobile={setOpenMobile}
                  onAgentClick={onAgentClick}
                  onRenameAgent={onRenameAgent}
                  onDeleteAgent={onDeleteAgent}
                  onSetAgentUnread={onSetAgentUnread}
                  onMoveAgent={onMoveAgent}
                  onTogglePinnedAgent={onTogglePinnedAgent}
                />
                <Collapsible
                  open={showProjectsHeader ? !projectsCollapsed : true}
                  onOpenChange={(open, details) => {
                    if (searchActive) return
                    // An Option-click also expands or collapses all projects.
                    if (isAltChange(details)) {
                      collapsedProjectStore.setAll(
                        [PROJECTS_AGENT_GROUP_COLLAPSE_KEY, ...visibleProjects],
                        !open
                      )
                      return
                    }
                    collapsedProjectStore.setCollapsed(
                      PROJECTS_AGENT_GROUP_COLLAPSE_KEY,
                      !open
                    )
                  }}
                >
                  <SidebarGroup
                    className={showProjectsHeader ? "py-1" : "pt-0 pb-1"}
                  >
                    {showProjectsHeader ? (
                      <AppSidebarProjectsHeader
                        hasProjects={visibleProjects.length > 0}
                        agentSearch={agentSearch}
                        matchingAgentCount={matchingAgentCount}
                        collapsed={projectsCollapsed}
                        onOpenAddProjectDialog={onOpenAddProjectDialog}
                      />
                    ) : null}
                    <CollapsibleContent>
                      <SidebarGroupContent>
                        {visibleProjects.length === 0 &&
                        hasMachineGroups &&
                        !searchActive ? (
                          // The same as the group of the machine when
                          // another machine shows.
                          statusFilterActive ? (
                            pinnedAgentKeys.length === 0 ? (
                              <NoFilteredAgents />
                            ) : null
                          ) : (
                            <AddFirstProjectButton
                              onClick={onOpenAddProjectDialog}
                            />
                          )
                        ) : visibleProjects.length === 0 ? (
                          <div className="p-2">
                            <Empty className="rounded-xl border border-dashed bg-sidebar-accent/10 py-10">
                              <EmptyHeader>
                                <EmptyMedia variant="icon">
                                  <FolderIcon />
                                </EmptyMedia>
                                <EmptyTitle>{emptyStateText}</EmptyTitle>
                              </EmptyHeader>
                            </Empty>
                          </div>
                        ) : (
                          <SortableContext
                            items={orderedVisibleProjects}
                            strategy={verticalListSortingStrategy}
                          >
                            {orderedVisibleProjects.map((project) => {
                              return (
                                <SortableProjectGroup
                                  key={project}
                                  id={project}
                                  disabled={!projectOrderingEnabled}
                                >
                                  {({ attributes, listeners, isDragging }) => (
                                    <ProjectAgentGroup
                                      project={project}
                                      projectAgentsStore={projectAgentsStore}
                                      collapsedProjectStore={
                                        collapsedProjectStore
                                      }
                                      collapseAllKeys={collapseAllKeys}
                                      searchActive={listFiltered}
                                      moveTargetProjects={visibleProjects}
                                      activeAgentStore={activeAgentStore}
                                      selectedAgentKeyStore={
                                        selectedAgentKeyStore
                                      }
                                      pinnedAgentKeys={pinnedAgentKeys}
                                      isMobile={isMobile}
                                      setOpenMobile={setOpenMobile}
                                      isDragging={isDragging}
                                      isAgentDropTarget={
                                        agentDropProject === project
                                      }
                                      attributes={attributes}
                                      listeners={listeners}
                                      onAgentClick={onAgentClick}
                                      onRenameAgent={onRenameAgent}
                                      onDeleteAgent={onDeleteAgent}
                                      onSetAgentUnread={onSetAgentUnread}
                                      onMoveAgent={onMoveAgent}
                                      onMoveAgentAnyProject={
                                        onMoveAgentAnyProject
                                      }
                                      onTogglePinnedAgent={onTogglePinnedAgent}
                                      onCreateAgentInProject={
                                        onCreateAgentInProject
                                      }
                                      onDeleteOldAgentsInProject={
                                        onDeleteOldAgentsInProject
                                      }
                                      onMarkAgentsRead={onMarkAgentsRead}
                                      onRemoveProject={
                                        onRemoveProject
                                          ? removeProject
                                          : undefined
                                      }
                                      onMoveProject={
                                        projectActions.onMoveProject
                                      }
                                      archivedJobAgents={
                                        archivedJobAgents?.[project]
                                      }
                                      onOpenArchivedJobs={onOpenArchivedJobs}
                                    />
                                  )}
                                </SortableProjectGroup>
                              )
                            })}
                          </SortableContext>
                        )}
                      </SidebarGroupContent>
                    </CollapsibleContent>
                  </SidebarGroup>
                </Collapsible>

                <DragOverlay>
                  {activeProject ? (
                    <ProjectAgentGroup
                      project={activeProject}
                      projectAgentsStore={projectAgentsStore}
                      collapsedProjectStore={collapsedProjectStore}
                      collapseAllKeys={collapseAllKeys}
                      searchActive={listFiltered}
                      moveTargetProjects={visibleProjects}
                      activeAgentStore={activeAgentStore}
                      selectedAgentKeyStore={selectedAgentKeyStore}
                      pinnedAgentKeys={pinnedAgentKeys}
                      isMobile={isMobile}
                      setOpenMobile={setOpenMobile}
                      overlay
                      onAgentClick={onAgentClick}
                      onRenameAgent={onRenameAgent}
                      onDeleteAgent={onDeleteAgent}
                      onSetAgentUnread={onSetAgentUnread}
                      onMoveAgent={onMoveAgent}
                      onMoveAgentAnyProject={onMoveAgentAnyProject}
                      onTogglePinnedAgent={onTogglePinnedAgent}
                      onCreateAgentInProject={onCreateAgentInProject}
                      onDeleteOldAgentsInProject={onDeleteOldAgentsInProject}
                      onMarkAgentsRead={onMarkAgentsRead}
                      onRemoveProject={
                        onRemoveProject ? removeProject : undefined
                      }
                    />
                  ) : activeAgentDrag ? (
                    <SidebarMenu className="w-full rounded-md bg-sidebar shadow-lg ring-1 ring-sidebar-border/70">
                      <SidebarAgentItem
                        entryKey={activeAgentDrag.entryKey}
                        projectAgentsStore={projectAgentsStore}
                        activeAgentStore={activeAgentStore}
                        selectedAgentKeyStore={selectedAgentKeyStore}
                        isPinned={pinnedAgentKeys.includes(
                          activeAgentDrag.entryKey
                        )}
                        isMobile={isMobile}
                        overlay
                        moveTargetProjects={visibleProjects}
                        setOpenMobile={setOpenMobile}
                        onAgentClick={onAgentClick}
                        onRenameAgent={onRenameAgent}
                        onDeleteAgent={onDeleteAgent}
                        onSetAgentUnread={onSetAgentUnread}
                        onMoveAgent={onMoveAgent}
                        onMoveAgentAnyProject={onMoveAgentAnyProject}
                        onTogglePinnedAgent={onTogglePinnedAgent}
                      />
                    </SidebarMenu>
                  ) : null}
                </DragOverlay>
              </DndContext>
            </SidebarAgentJobsContext>,
            contentSlot
          )
        : null}
    </PortalContainerProvider>
  )
}
