/**
 * The right sidebar of each agent on the desktop: open or closed, and its
 * selected tab (a tab row item, see tab-row.ts). When the user goes to an
 * agent, the sidebar shows as the user left it there.
 *
 * An agent that the user did not change uses the user's last choice, made
 * with any agent. A draft uses the last choice, and its changes are the last
 * choice, so the agent that it becomes starts the same way.
 *
 * The live state stays in the stores of the shell (`gitPanelOpen` and the
 * right sidebar store). This module only keeps the choices:
 * - the last choice in two global keys (the keys of the sidebar before it
 *   was kept for each agent);
 * - the choice of each agent in one key of the agent's machine, with the
 *   newest `AGENT_LIMIT` agents, so the entries of deleted agents go.
 */
import type { RightSidebarTabValue } from "@/features/smith/right-sidebar-types"
import {
  fileTabRowItem,
  filePathOfTabRowItem,
  type TabRowItem,
} from "@/features/smith/tab-row"
import {
  RIGHT_SIDEBAR_ACTIVE_TAB_STORAGE_KEY,
  RIGHT_SIDEBAR_AGENTS_STORAGE_KEY,
  RIGHT_SIDEBAR_OPEN_STORAGE_KEY,
  machineLocalStorageGetItem,
  machineLocalStorageSetItem,
  safeLocalStorageGetItem,
  safeLocalStorageSetItem,
} from "@/lib/smith/storage"

export const AGENT_LIMIT = 200

export type RightSidebarChoice = { open: boolean; tab: TabRowItem }

export type RightSidebarAgentEntries = Record<
  string,
  RightSidebarChoice & { at: number }
>

/** The tab when no other tab is known or the known tab is gone. */
export const FALLBACK_TAB: TabRowItem = "review"

const PANES = new Set<string>([
  "files",
  "review",
  "history",
  "agent",
  "browser",
  "issues",
  "linear",
])

/** A tab row item of the sidebar's strip, or null for another value. */
export function sidebarTabItem(value: unknown): TabRowItem | null {
  if (typeof value !== "string") return null
  if (PANES.has(value)) return value as TabRowItem
  if (value.startsWith("file:") && value.length > "file:".length)
    return value as TabRowItem
  if (value.startsWith("commit-diff:") && value.length > "commit-diff:".length)
    return value as TabRowItem
  return null
}

export function parseAgentEntries(
  raw: string | null
): RightSidebarAgentEntries {
  let value: unknown
  try {
    value = JSON.parse(raw ?? "{}")
  } catch {
    return {}
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return {}
  const entries: RightSidebarAgentEntries = {}
  for (const [agentId, entry] of Object.entries(value)) {
    if (!agentId || !entry || typeof entry !== "object") continue
    const { open, tab, at } = entry as Record<string, unknown>
    const item = sidebarTabItem(tab)
    if (typeof open !== "boolean" || !item) continue
    entries[agentId] = {
      open,
      tab: item,
      at: typeof at === "number" ? at : 0,
    }
  }
  return entries
}

/** The choice of an agent, or the last choice. */
export function choiceOf(
  entries: RightSidebarAgentEntries,
  last: RightSidebarChoice,
  agentId: string | undefined
): RightSidebarChoice {
  const entry = agentId ? entries[agentId] : undefined
  return entry ? { open: entry.open, tab: entry.tab } : last
}

/** The entries with the choice of an agent. Keeps the newest agents. */
export function withAgentChoice(
  entries: RightSidebarAgentEntries,
  agentId: string,
  choice: RightSidebarChoice,
  at: number,
  limit = AGENT_LIMIT
): RightSidebarAgentEntries {
  const next = { ...entries, [agentId]: { ...choice, at } }
  const kept = Object.entries(next)
    .sort(([, left], [, right]) => right.at - left.at)
    .slice(0, limit)
  return Object.fromEntries(kept)
}

/** The entries with `FALLBACK_TAB` in place of the tabs that `gone` names. */
export function withoutTab(
  entries: RightSidebarAgentEntries,
  gone: (tab: TabRowItem) => boolean
): RightSidebarAgentEntries {
  let changed = false
  const next: RightSidebarAgentEntries = {}
  for (const [agentId, entry] of Object.entries(entries)) {
    if (gone(entry.tab)) {
      changed = true
      next[agentId] = { ...entry, tab: FALLBACK_TAB }
    } else {
      next[agentId] = entry
    }
  }
  return changed ? next : entries
}

/**
 * The tab to show for a stored tab. A file tab shows when the file has a
 * tab in the agent's project (file tabs are kept for each project); else
 * Changes shows. A closed file does not open again. A commit diff is
 * checked where its tabs are (the right sidebar).
 */
export function resolveSidebarTab(
  tab: TabRowItem,
  { fileTabs }: { fileTabs: ReadonlyArray<string> }
): TabRowItem {
  const path = filePathOfTabRowItem(tab)
  if (path) return fileTabs.includes(path) ? fileTabRowItem(path) : FALLBACK_TAB
  return sidebarTabItem(tab) ?? FALLBACK_TAB
}

/** The pane that a tab shows, without its file or commit diff. */
export function paneOfTab(tab: TabRowItem): RightSidebarTabValue {
  if (tab.startsWith("file:")) return "files"
  if (tab.startsWith("commit-diff:")) return "commit-diff"
  return PANES.has(tab) ? (tab as RightSidebarTabValue) : "review"
}

export function sameChoice(
  left: RightSidebarChoice,
  right: RightSidebarChoice
) {
  return left.open === right.open && left.tab === right.tab
}

// Storage.

export function readLastRightSidebarChoice(): RightSidebarChoice {
  return {
    open: safeLocalStorageGetItem(RIGHT_SIDEBAR_OPEN_STORAGE_KEY) === "1",
    tab:
      sidebarTabItem(
        safeLocalStorageGetItem(RIGHT_SIDEBAR_ACTIVE_TAB_STORAGE_KEY)
      ) ?? FALLBACK_TAB,
  }
}

function readAgentEntries(machineId: string) {
  return parseAgentEntries(
    machineLocalStorageGetItem(machineId, RIGHT_SIDEBAR_AGENTS_STORAGE_KEY)
  )
}

function writeAgentEntries(
  machineId: string,
  entries: RightSidebarAgentEntries
) {
  machineLocalStorageSetItem(
    machineId,
    RIGHT_SIDEBAR_AGENTS_STORAGE_KEY,
    JSON.stringify(entries)
  )
}

/** The choice of an agent of a machine; without an agent, the last choice. */
export function readRightSidebarChoice(
  machineId: string,
  agentId: string | undefined
): RightSidebarChoice {
  const last = readLastRightSidebarChoice()
  if (!agentId) return last
  return choiceOf(readAgentEntries(machineId), last, agentId)
}

/**
 * Keep a choice of the user. It is also the last choice. Without an agent
 * (a draft, or the phone layout), only the last choice changes.
 */
export function rememberRightSidebarChoice(
  machineId: string,
  agentId: string | undefined,
  choice: RightSidebarChoice
) {
  safeLocalStorageSetItem(
    RIGHT_SIDEBAR_OPEN_STORAGE_KEY,
    choice.open ? "1" : "0"
  )
  safeLocalStorageSetItem(RIGHT_SIDEBAR_ACTIVE_TAB_STORAGE_KEY, choice.tab)
  if (!agentId) return
  writeAgentEntries(
    machineId,
    withAgentChoice(readAgentEntries(machineId), agentId, choice, Date.now())
  )
}

/**
 * A tab closed for all agents (the Files or GitHub tab): the agents that
 * chose it show Changes.
 */
export function forgetRightSidebarTab(machineId: string, tab: TabRowItem) {
  const entries = readAgentEntries(machineId)
  const next = withoutTab(entries, (stored) => stored === tab)
  if (next !== entries) writeAgentEntries(machineId, next)
  if (readLastRightSidebarChoice().tab === tab)
    safeLocalStorageSetItem(RIGHT_SIDEBAR_ACTIVE_TAB_STORAGE_KEY, FALLBACK_TAB)
}
