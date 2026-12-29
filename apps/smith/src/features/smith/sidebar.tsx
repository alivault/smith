import { SmithMark } from "@/components/smith-mark"
import * as React from "react"
import { agentWaitingLabel } from "@/features/smith/agent-waiting"
import { copyAgentId } from "@/features/smith/copy-agent-id"
import { createPortal } from "react-dom"

import {
  ArchiveIcon,
  CommandIcon,
  DiagramFlowVerticalIcon,
  EllipsisIcon,
  SettingsIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ClockIcon,
  FolderPlusIcon,
  GitForkIcon,
  MessageCircleQuestionIcon,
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
  ContextMenu,
  ContextMenuContent,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuLabel,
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
  SidebarAgentJobBadge,
  SidebarAgentJobsContext,
  type SidebarAgentJobsActions,
} from "@/features/smith/sidebar-agent-jobs"
import { isMachineAgentUnread } from "@/features/smith/machines"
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
import { ProjectIcon } from "@/features/smith/project-icon"
import { useSidebarAgentNumber } from "@/features/smith/sidebar-agent-numbers"
import {
  LOCAL_MACHINE_ID,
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
import { MachineProvider, useMachineId } from "@/lib/smith/machine-context"
import { stripTooltips } from "@/features/smith/sidebar-strip-tooltips"
import { sidebarSlotRef, useSidebarSlot } from "@/features/smith/sidebar-slots"
import {
  agentLists,
  agentRowKey,
  buildAgentTree,
  type AgentRow,
  type AgentTree,
} from "@/features/smith/agent-rows"
import { agentPromptTime } from "@/features/smith/agent-order"
import { collapsedSectionStore } from "@/features/smith/sidebar-view-state"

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
// Stored names: do not change.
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

/** Gives false when an agent is still unread. `quiet`: no message at the end. */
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
  /** Create an agent in the default project. */
  onCreateAgent: () => void
  archived: ArchivedAgentsAccess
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

/** The row is of the open agent, or of the agent above an open subagent. */
export function useSidebarAgentActive(
  activeStore: ActiveSidebarAgentStore,
  projectAgentsStore: ProjectAgentsStore,
  entryKey: string,
  pinnedAgentKeys: Array<string>
) {
  return React.useSyncExternalStore(
    (listener) => {
      const subscriptions = [
        activeStore.subscribe(listener),
        projectAgentsStore.subscribe(listener),
      ]
      return () => {
        for (const subscription of subscriptions) subscription.unsubscribe()
      }
    },
    () => {
      const { agentId, agentKey } = activeStore.state
      const { agentTree } = projectAgentsStore.state
      const activeKey = agentTree.keyById.get(agentId) ?? agentKey
      if (!activeKey) return false
      if (activeKey === entryKey) return true
      return (
        agentRowKey(agentTree, activeKey, new Set(pinnedAgentKeys)) === entryKey
      )
    }
  )
}

type SidebarAgentItemProps = {
  entryKey: string
  projectAgentsStore: ProjectAgentsStore
  activeAgentStore: ActiveSidebarAgentStore
  selectedAgentKeyStore: SelectedAgentKeyStore
  /** The pinned agents of the machine of the row. */
  pinnedAgentKeys: Array<string>
  /** The machine of the agent, when it is not this computer. */
  machineLabel?: string
  moveTargetProjects: Array<string>
} & SidebarAgentActions

type SidebarAgentActions = {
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
  projectAgentsStore,
  activeAgentStore,
  selectedAgentKeyStore,
  pinnedAgentKeys,
  machineLabel,
  moveTargetProjects,
  ...agentActions
}: SidebarAgentItemProps) {
  const { isMobile, setOpenMobile } = useSidebar()
  const entry = useProjectAgentEntry(projectAgentsStore, entryKey)
  const subagents = useSubagentCount(projectAgentsStore, entryKey)
  const machineId = useMachineId()
  const isSelected = useSidebarAgentSelected(selectedAgentKeyStore, entryKey)
  const isActive = useSidebarAgentActive(
    activeAgentStore,
    projectAgentsStore,
    entryKey,
    pinnedAgentKeys
  )
  const showAgentPreviews = useShowAgentPreviews()
  const rowRef = React.useRef<HTMLDivElement | null>(null)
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
  const project = entry.cwd?.trim() || entry.path?.trim() || ""
  const place = [formatFolderName(project), machineLabel]
    .filter(Boolean)
    .join(" · ")
  const subagentsLabel = subagents
    ? [
        subagents.count === 1 ? "1 subagent" : `${subagents.count} subagents`,
        subagents.asks && "one waits for your answer",
      ]
        .filter(Boolean)
        .join(", ")
    : ""
  const exactTimestamp =
    hasTimestamp && timestamp ? new Date(timestamp).toLocaleString() : undefined
  const showUnread = Boolean(entry.unread) && !entry.streaming
  const agentButton = (
    <SidebarMenuButton
      type="button"
      data-sidebar-agent-item
      data-agent-key={entryKey}
      data-agent-machine={machineId}
      data-current-agent={isActive ? "" : undefined}
      isActive={isActive || isSelected}
      className={cn(
        "relative h-auto min-w-0 items-start gap-2 py-2 pr-(--sidebar-item-pad) pl-(--agent-text-left)",
        isActive || isSelected
          ? "bg-sidebar-accent text-sidebar-accent-foreground"
          : // The hover state uses the whole row (with the trailing controls),
            // so the highlight stays when the pointer is on the timestamp.
            "group-hover/agent:bg-sidebar-accent/50 group-hover/agent:text-sidebar-accent-foreground"
      )}
      onClick={(event) => {
        agentActions.onAgentClick?.(entry, {
          multiSelectKey: isSidebarMultiSelectModifier(event),
          shiftKey: event.shiftKey,
        })
        if (isMobile) {
          setOpenMobile(false)
        }
      }}
    >
      <AgentStatusIcon entry={entry} />
      <span className="flex min-w-0 flex-1 items-start gap-2">
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex min-w-0 items-center gap-2">
            <span className="min-w-0 flex-1 truncate font-medium">
              {entry.title}
            </span>
            {/* An invisible copy of the trailing controls keeps space for
                the real ones, which sit on top of the row. */}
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
          {place || entry.worktreeBranch ? (
            <span className="flex min-w-0 items-center gap-1 text-[11px] font-normal text-sidebar-foreground/50">
              {place ? (
                <>
                  <ProjectIcon project={project} className="size-3" />
                  <span className="truncate">{place}</span>
                </>
              ) : null}
              {entry.worktreeBranch ? (
                <>
                  <GitForkIcon
                    className={cn("size-3 shrink-0", place && "ml-1")}
                    aria-label="Worktree"
                  />
                  <span className="truncate">{entry.worktreeBranch}</span>
                </>
              ) : null}
            </span>
          ) : null}
          {lastMessagePreview ? (
            <span className="min-w-0 truncate text-[11px] font-normal text-sidebar-foreground/50">
              {lastMessagePreview}
            </span>
          ) : null}
        </span>
      </span>
    </SidebarMenuButton>
  )

  const agentTrailingControls = (
    <span className="absolute top-(--sidebar-row-icon-top) right-(--sidebar-item-pad) z-10 flex min-w-4 items-center justify-end gap-2 empty:hidden">
      {subagents ? (
        <TitleTooltip title={subagentsLabel} side="right">
          <SubagentCount
            aria-label={subagentsLabel}
            count={subagents.count}
            className={
              subagents.asks ? "text-amber-500" : "text-sidebar-foreground/50"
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
            className="shrink-0 text-[11px] font-normal text-sidebar-foreground/50"
          />
        </TitleTooltip>
      ) : null}
    </span>
  )

  return (
    <SidebarMenuItem>
      <SidebarAgentMenu
        entry={entry}
        pinnedAgentKeys={pinnedAgentKeys}
        moveTargetProjects={moveTargetProjects}
        actions={agentActions}
      >
        <div
          ref={rowRef}
          className="group/agent relative"
          style={AGENT_ROW_STYLE.flat as React.CSSProperties}
        >
          {agentButton}
          <SidebarAgentJobBadge
            entry={entry}
            corner={Boolean(
              entry.needsInput || entry.streaming || entry.waiting || showUnread
            )}
          />
          {agentTrailingControls}
        </div>
      </SidebarAgentMenu>
    </SidebarMenuItem>
  )
}

/**
 * The context menu of an agent, on its row or on its icon in the strip
 * (`children`, one element).
 */
export function SidebarAgentMenu({
  entry,
  label,
  pinnedAgentKeys,
  moveTargetProjects,
  actions: {
    onRenameAgent,
    onDeleteAgent,
    onSetAgentUnread,
    onMoveAgent,
    onMoveAgentAnyProject,
    onTogglePinnedAgent,
  },
  children,
}: {
  entry: AgentListEntry
  /** The name of the agent, where the menu opens from an icon only. */
  label?: string
  pinnedAgentKeys: Array<string>
  moveTargetProjects: Array<string>
  actions: SidebarAgentActions
  children: React.ReactElement
}) {
  const isPinned = pinnedAgentKeys.includes(agentListEntryKey(entry))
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
  const hasAgentActions = Boolean(
    (!isOptimisticAgent && onTogglePinnedAgent) ||
    (entry.path && (onRenameAgent || onDeleteAgent || onSetAgentUnread)) ||
    (entry.id && !isOptimisticAgent) ||
    hasMoveActions
  )

  if (!hasAgentActions) return children
  return (
    <ContextMenu>
      <ContextMenuTrigger render={children} />
      <ContextMenuContent className="w-44">
        <ContextMenuGroup>
          {label ? (
            <ContextMenuLabel className="truncate">{label}</ContextMenuLabel>
          ) : null}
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
        </ContextMenuGroup>
      </ContextMenuContent>
    </ContextMenu>
  )
}

/** How many subagents an agent has, in its row. */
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
      <DiagramFlowVerticalIcon aria-hidden="true" className="size-3" />
      {count}
    </span>
  )
}

type ProjectAgentsState = {
  entriesByKey: Map<string, AgentListEntry>
  /** The subagents of each agent. */
  agentTree: AgentTree
  /** When you last wrote to an agent of a project (epoch ms). */
  lastUseByProject: Record<string, number>
  /** The agents of a project still load. */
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

/** Status icon slot of an agent row, on the sidebar icon column. */
const AGENT_STATUS_ICON_CLASS =
  "absolute top-(--sidebar-row-icon-top) left-(--agent-slot-left) flex size-(--sidebar-icon) items-center justify-center"

/**
 * CSS variables for an agent row: `flat` is a row of the sidebar, in the
 * columns of New agent, and `page` a line of a window page.
 *
 *   --agent-slot-left  x of the status slot
 *   --agent-text-left  x of the title
 */
export const AGENT_ROW_STYLE = {
  flat: {
    "--agent-slot-left": "var(--sidebar-item-pad)",
    "--agent-text-left":
      "calc(var(--agent-slot-left) + var(--sidebar-icon) + var(--sidebar-gap))",
  },
  page: {
    "--agent-slot-left": "var(--sidebar-agent-gap)",
    "--agent-text-left":
      "calc(var(--agent-slot-left) + var(--sidebar-icon) + var(--sidebar-agent-gap))",
  },
}

function buildProjectAgentsState(
  agentsByProject: Record<string, Array<AgentListEntry>>,
  loading: boolean
): ProjectAgentsState {
  const entriesByKey = new Map<string, AgentListEntry>()
  const lastUseByProject: Record<string, number> = {}
  for (const [project, agents] of Object.entries(agentsByProject)) {
    lastUseByProject[project] = Math.max(0, ...agents.map(agentPromptTime))
    for (const entry of agents) {
      const entryKey = agentListEntryKey(entry)
      if (entryKey && !entriesByKey.has(entryKey))
        entriesByKey.set(entryKey, entry)
    }
  }
  return {
    entriesByKey,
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
    if (!sameProjectAgentEntry(entry, right.entriesByKey.get(entryKey)))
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

/** The subagents of an agent, when it has some. */
export function useSubagentCount(store: ProjectAgentsStore, entryKey: string) {
  return useSelector(
    store,
    (state) => state.agentTree.subagentsByKey.get(entryKey),
    {
      compare: (left, right) =>
        left?.count === right?.count && left?.asks === right?.asks,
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

/** How many agents "Show older" adds to Recent. */
const OLDER_STEP = 20

type AgentListsView = {
  pinned: Array<AgentRow>
  recent: Array<AgentRow>
  olderCount: number
  /** The agents of a machine still load. */
  loading: boolean
}

/** The rows of Pinned and Recent, for the agents of all machines. */
export function useAgentLists(sources: Array<SidebarAgentSource>, older = 0) {
  // A string, so that a change that does not move a row draws nothing.
  const snapshot = React.useSyncExternalStore(
    (listener) => {
      const subscriptions = sources.map(({ store }) =>
        store.subscribe(listener)
      )
      return () => {
        for (const subscription of subscriptions) subscription.unsubscribe()
      }
    },
    () => {
      const view: AgentListsView = {
        ...agentLists(
          sources.map(({ machineId, store, pinnedAgentKeys }) => ({
            machineId,
            entries: store.state.entriesByKey,
            tree: store.state.agentTree,
            pinnedKeys: pinnedAgentKeys,
          })),
          { now: Date.now(), older }
        ),
        loading: sources.some(({ store }) => store.state.loading),
      }
      return JSON.stringify(view)
    }
  )
  return JSON.parse(snapshot) as AgentListsView
}

/** Pinned or Recent. The hub's machine keeps whether it is closed. */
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
  /** After the rows. */
  children?: React.ReactNode
}) {
  const store = collapsedSectionStore()
  const open = useSelector(store, (state) => !state[collapseKey])
  if (rows.length === 0) return null
  const Chevron = open ? ChevronDownIcon : ChevronRightIcon
  return (
    <Collapsible
      open={open}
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
            {/* A closed section must show that it has something below it. */}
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
            {rows.map(({ machineId, key }) => {
              const source = sources.find(
                (item) => item.machineId === machineId
              )
              return source ? (
                <FlatAgentRow
                  key={`${machineId}\n${key}`}
                  entryKey={key}
                  source={source}
                  machine={machines.find(({ id }) => id === machineId)}
                />
              ) : null
            })}
          </SidebarMenu>
          {children}
        </SidebarGroup>
      </CollapsibleContent>
    </Collapsible>
  )
}

/** The row of an agent of any machine, in Pinned or Recent. */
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
          {...source.agentActions}
        />
      </SidebarAgentJobsContext>
    </MachineProvider>
  )
}

/**
 * The agents of all machines as flat lists: Pinned, and the agents that you
 * wrote to in the last days. `agent-rows.ts` has the rules. Projects have no
 * place here: the project picker of a new agent lists, adds and removes them.
 */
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
  // Holding Option turns "Show older" into "Show less".
  const showLess = older > 0 && (altKeyHeld || olderCount === 0)
  const lists = { sources, machines }
  if (pinned.length + recent.length === 0) {
    if (sources.length === 0 || loading) return null
    return sources.some((source) => source.projects.length > 0) ? (
      <p className="p-4 text-sm text-sidebar-foreground/50">No agents yet.</p>
    ) : (
      <AddFirstProjectButton
        onClick={() =>
          queueMachineAction(shownMachineId, { type: "add-project" })
        }
      />
    )
  }
  return (
    <>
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
            className="pl-[calc(var(--sidebar-item-pad)+var(--sidebar-icon)+var(--sidebar-gap))] text-sidebar-foreground/60"
            onClick={() => setOlder(showLess ? 0 : older + OLDER_STEP)}
          >
            {showLess ? "Show less" : "Show older"}
          </SidebarRowButton>
        ) : null}
      </AgentListSection>
    </>
  )
}

/** The archived agents of the shown machine. */
type ArchivedAgentsAccess = {
  /** How many of them still have a running job. */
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
  archived,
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
          {isMobile ? <SidebarMoreMenu archived={archived} /> : null}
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
 * of the agent rows.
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
  archived,
  inFooter = false,
  side,
}: Pick<AppSidebarHeaderProps, "archived"> & {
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
  const news = [attention, updateReady && "update ready"]
    .filter(Boolean)
    .join(", ")
  const opensPageRef = React.useRef(false)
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
        // A page takes the focus itself.
        finalFocus={() => {
          const opensPage = opensPageRef.current
          opensPageRef.current = false
          return !opensPage
        }}
      >
        {inFooter ? null : (
          <SidebarFooterMenuItems
            archived={archived}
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
  archived,
  onOpenPage,
}: Pick<AppSidebarHeaderProps, "archived"> & {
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
  archived,
}: Pick<AppSidebarHeaderProps, "archived">) {
  const archivedJobs = archivedJobsText(archived.jobAgents)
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
  const projectActions: SidebarProjectActions = online
    ? {
        onMarkAgentsRead: (entries) =>
          setOtherMachineAgentsUnread(machine.id, entries, false),
        // The sidebar sync sends the new list to the machine.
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

/** "Add project…", in a sidebar without projects. */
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

// ---------------------------------------------------------------------------
// The agent sources: each machine gives its agents to the window. The shell
// of the shown machine gives its live data, and the window gives the hub
// summaries of the other machines.

type SidebarProjectActions = {
  onMarkAgentsRead?: MarkAgentsRead
  onAddProject?: (project: string) => void
  /** Takes a project and its agents out of the sidebar; deletes nothing. */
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
] as const satisfies ReadonlyArray<keyof SidebarAgentActions>

const PROJECT_ACTION_NAMES = [
  "onMarkAgentsRead",
  "onAddProject",
  "onRemoveProject",
] as const satisfies ReadonlyArray<keyof SidebarProjectActions>

/**
 * The agents and projects of one machine with their actions, for what the
 * window draws: the sidebar, its icon strip, and the inbox. The project
 * picker of a new agent also reads them.
 */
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

export function useSidebarAgentSource(machineId: string) {
  return useSelector(sidebarAgentSources, (sources) => sources.get(machineId))
}

/**
 * The agent source of another machine. The window has one for each machine
 * that does not show, also when its group is folded. It draws only the
 * rename and archive dialogs.
 */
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
  onCreateAgent,
  archived,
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
  const [selectedAgentKeyStore] = React.useState(createSelectedAgentKeyStore)
  const [activeAgentStore] = React.useState(createActiveSidebarAgentStore)
  const covered = useWindowPage() !== undefined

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

  // The window draws the sidebar (`window-sidebar.tsx`). This shell fills the
  // slots of its machine while its machine shows.
  const topSlot = useSidebarSlot("top", machineId)
  const bottomSlot = useSidebarSlot("bottom", machineId)
  const stripTopSlot = useSidebarSlot("strip-top", machineId)
  const stripBottomSlot = useSidebarSlot("strip-bottom", machineId)
  // The window draws the agents of this machine with those of the others.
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
    },
    projectActions,
    jobActions: {
      machineId,
      // A click on a job dot selects the agent and shows the job in its
      // Terminal tab.
      openJob: (entry: AgentListEntry, job: AgentJob) => {
        onAgentClick?.(entry, { multiSelectKey: false, shiftKey: false })
        if (isMobile) setOpenMobile(false)
        openJobTerminal(job.id, entry.id)
      },
    },
  })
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
