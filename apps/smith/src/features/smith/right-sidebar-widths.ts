import { AGENT_LIMIT } from "@/features/smith/right-sidebar-agent-state"
import { SHELL_RIGHT_MIN_WIDTH } from "@/hooks/use-shell-layout"
import {
  RIGHT_SIDEBAR_AGENT_WIDTHS_STORAGE_KEY,
  RIGHT_SIDEBAR_WIDTHS_STORAGE_KEY,
  machineLocalStorageGetItem,
  machineLocalStorageSetItem,
  safeLocalStorageGetItem,
  safeLocalStorageSetItem,
} from "@/lib/smith/storage"

const DESKTOP_DEFAULT_FILE_VIEW_WIDTH = 520
const DESKTOP_DEFAULT_GIT_PANEL_WIDTH = 320
// With an open file, the sidebar starts wide enough for the file and the tree.
const DESKTOP_DEFAULT_FILE_SIDEBAR_WIDTH =
  DESKTOP_DEFAULT_FILE_VIEW_WIDTH + DESKTOP_DEFAULT_GIT_PANEL_WIDTH
// The Browser tab shows a web page, so it starts as wide as open files.
const DESKTOP_DEFAULT_BROWSER_PANEL_WIDTH =
  DESKTOP_DEFAULT_FILE_VIEW_WIDTH + DESKTOP_DEFAULT_GIT_PANEL_WIDTH
export const DESKTOP_MIN_SIDE_PANEL_WIDTH = 260
// The Browser tab can be narrow, so that a page shows its mobile layout.
export const DESKTOP_MIN_BROWSER_PANEL_WIDTH = SHELL_RIGHT_MIN_WIDTH
// Only a guard against bad stored values: the window limits the width.
const DESKTOP_MAX_STORED_SIDE_PANEL_WIDTH = 8000

type DesktopSidePanelWidths = {
  // The width of the whole right sidebar while it shows an open file. The
  // user sets it apart from the width without files, but it has the same
  // minimum: an open file does not force a wider sidebar.
  fileViewWidth: number
  gitPanelWidth: number
  browserPanelWidth: number
}

export function defaultDesktopSidePanelWidths(): DesktopSidePanelWidths {
  return {
    fileViewWidth: DESKTOP_DEFAULT_FILE_SIDEBAR_WIDTH,
    gitPanelWidth: DESKTOP_DEFAULT_GIT_PANEL_WIDTH,
    browserPanelWidth: DESKTOP_DEFAULT_BROWSER_PANEL_WIDTH,
  }
}

function clampStoredDesktopPanelWidth(
  value: unknown,
  fallback: number,
  min = DESKTOP_MIN_SIDE_PANEL_WIDTH
) {
  const width = typeof value === "number" ? value : Number(value)
  if (!Number.isFinite(width)) return fallback

  return Math.round(
    Math.min(DESKTOP_MAX_STORED_SIDE_PANEL_WIDTH, Math.max(min, width))
  )
}

function normalizeDesktopSidePanelWidths(
  value: unknown
): DesktopSidePanelWidths {
  if (!value || typeof value !== "object")
    return defaultDesktopSidePanelWidths()

  const widths = value as Partial<
    Record<keyof DesktopSidePanelWidths | "fileSidebarVersion", unknown>
  >
  const gitPanelWidth = clampStoredDesktopPanelWidth(
    widths.gitPanelWidth,
    DESKTOP_DEFAULT_GIT_PANEL_WIDTH
  )
  // Before version 2, fileViewWidth was the file's part only, next to the
  // git panel's width.
  const storedFileWidth = clampStoredDesktopPanelWidth(
    widths.fileViewWidth,
    DESKTOP_DEFAULT_FILE_VIEW_WIDTH
  )
  return {
    fileViewWidth:
      widths.fileSidebarVersion === 2
        ? storedFileWidth
        : Math.min(
            DESKTOP_MAX_STORED_SIDE_PANEL_WIDTH,
            storedFileWidth + gitPanelWidth
          ),
    gitPanelWidth,
    browserPanelWidth: clampStoredDesktopPanelWidth(
      widths.browserPanelWidth,
      DESKTOP_DEFAULT_BROWSER_PANEL_WIDTH,
      DESKTOP_MIN_BROWSER_PANEL_WIDTH
    ),
  }
}

function readStoredDesktopSidePanelWidths(): DesktopSidePanelWidths {
  try {
    const raw = safeLocalStorageGetItem(RIGHT_SIDEBAR_WIDTHS_STORAGE_KEY)
    if (!raw) return defaultDesktopSidePanelWidths()

    return normalizeDesktopSidePanelWidths(JSON.parse(raw))
  } catch {
    return defaultDesktopSidePanelWidths()
  }
}

type Entry = { agentId: string; widths: DesktopSidePanelWidths }

// Most recently visited first. Read again on write so another window's
// changes to other agents survive.
function entriesFor(machineId: string): Entry[] {
  const raw = machineLocalStorageGetItem(
    machineId,
    RIGHT_SIDEBAR_AGENT_WIDTHS_STORAGE_KEY
  )
  try {
    const entries: unknown = JSON.parse(raw ?? "[]")
    return Array.isArray(entries)
      ? entries.filter(
          (entry) =>
            typeof entry?.agentId === "string" &&
            Number.isFinite(entry.widths?.fileViewWidth) &&
            Number.isFinite(entry.widths.gitPanelWidth) &&
            Number.isFinite(entry.widths.browserPanelWidth)
        )
      : []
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

// Freeze the inherited widths on the first desktop visit, even if the
// sidebar is closed. Only a user resize changes the global default.
export function visitSidebarWidths(
  machineId: string,
  agentId: string | undefined
) {
  if (!agentId) return readStoredDesktopSidePanelWidths()
  const entries = entriesFor(machineId)
  const saved = entries.find((entry) => entry.agentId === agentId)
  const widths = saved
    ? normalizeDesktopSidePanelWidths({
        ...saved.widths,
        fileSidebarVersion: 2,
      })
    : readStoredDesktopSidePanelWidths()
  remember(machineId, entries, { agentId, widths })
  return widths
}

export function resizeSidebarWidths(
  machineId: string,
  agentId: string | undefined,
  current: DesktopSidePanelWidths,
  file: boolean,
  size: number
) {
  const width = clampStoredDesktopPanelWidth(
    size,
    file ? DESKTOP_DEFAULT_FILE_SIDEBAR_WIDTH : DESKTOP_DEFAULT_GIT_PANEL_WIDTH
  )
  const key = file ? "fileViewWidth" : "gitPanelWidth"
  if (width === current[key]) return current
  const widths = { ...current, [key]: width }
  if (agentId) remember(machineId, entriesFor(machineId), { agentId, widths })
  safeLocalStorageSetItem(
    RIGHT_SIDEBAR_WIDTHS_STORAGE_KEY,
    JSON.stringify({ ...widths, fileSidebarVersion: 2 })
  )
  return widths
}
