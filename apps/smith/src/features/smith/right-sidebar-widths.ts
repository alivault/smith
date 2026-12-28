import { AGENT_LIMIT } from "@/features/smith/right-sidebar-layout-storage"
import { SHELL_RIGHT_MIN_WIDTH } from "@/hooks/use-shell-layout"
import {
  RIGHT_SIDEBAR_AGENT_WIDTHS_STORAGE_KEY,
  RIGHT_SIDEBAR_WIDTHS_STORAGE_KEY,
  machineLocalStorageGetItem,
  machineLocalStorageSetItem,
  safeLocalStorageGetItem,
  safeLocalStorageSetItem,
} from "@/lib/smith/storage"

export const DEFAULT_SIDEBAR_WIDTH = 320

function clampWidth(width: number) {
  return Number.isFinite(width)
    ? Math.round(Math.min(8000, Math.max(SHELL_RIGHT_MIN_WIDTH, width)))
    : DEFAULT_SIDEBAR_WIDTH
}

// Older versions kept separate widths for files and the regular sidebar.
// Keep the regular width, never the automatic expansion for an open file.
function inheritedWidth(): number {
  try {
    const raw = safeLocalStorageGetItem(RIGHT_SIDEBAR_WIDTHS_STORAGE_KEY)
    const saved = JSON.parse(raw ?? "null")
    return clampWidth(typeof saved === "number" ? saved : saved?.gitPanelWidth)
  } catch {
    return DEFAULT_SIDEBAR_WIDTH
  }
}

type Entry = { agentId: string; width: number }

// Most recently visited first. Read again on write so another window's
// changes to other agents survive.
function entriesFor(machineId: string): Entry[] {
  const raw = machineLocalStorageGetItem(
    machineId,
    RIGHT_SIDEBAR_AGENT_WIDTHS_STORAGE_KEY
  )
  try {
    const entries: unknown = JSON.parse(raw ?? "[]")
    if (!Array.isArray(entries)) return []
    return entries.flatMap((entry) => {
      const width = entry?.width ?? entry?.widths?.gitPanelWidth
      return typeof entry?.agentId === "string" && Number.isFinite(width)
        ? [{ agentId: entry.agentId, width: clampWidth(width) }]
        : []
    })
  } catch {
    return []
  }
}

function remember(machineId: string, entries: Entry[], entry: Entry) {
  const kept = [
    entry,
    ...entries.filter((item) => item.agentId !== entry.agentId),
  ]
  machineLocalStorageSetItem(
    machineId,
    RIGHT_SIDEBAR_AGENT_WIDTHS_STORAGE_KEY,
    JSON.stringify(kept.slice(0, AGENT_LIMIT))
  )
}

// Pin the inherited width on the first desktop visit, even if the sidebar
// is closed. Only a user resize changes the default for new agents.
export function visitSidebarWidth(
  machineId: string,
  agentId: string | undefined
) {
  if (!agentId) return inheritedWidth()
  const entries = entriesFor(machineId)
  const width =
    entries.find((entry) => entry.agentId === agentId)?.width ??
    inheritedWidth()
  remember(machineId, entries, { agentId, width })
  return width
}

export function resizeSidebarWidth(
  machineId: string,
  agentId: string | undefined,
  current: number,
  size: number
) {
  const width = clampWidth(size)
  if (width === current) return current
  if (agentId) remember(machineId, entriesFor(machineId), { agentId, width })
  safeLocalStorageSetItem(
    RIGHT_SIDEBAR_WIDTHS_STORAGE_KEY,
    JSON.stringify(width)
  )
  return width
}
