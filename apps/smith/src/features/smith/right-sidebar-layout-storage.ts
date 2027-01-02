import {
  arriveTab,
  createLayout,
  inheritedLayout,
  isDocument,
  mapPanes,
  paneOfItem,
  parseLayout,
  selectTab,
  showConversationAlone,
  type SidebarLayout,
} from "@/features/smith/right-sidebar-layout"
import { currentTabItem } from "@/features/smith/right-sidebar-layout-migration"
import {
  GIT_CHANGES_TAB,
  GIT_HISTORY_TAB,
} from "@/features/smith/plugins/git-tabs"
import {
  isPluginRightSidebarTab,
  type RightSidebarPluginTabId,
} from "@/features/smith/right-sidebar-types"
import {
  fileTabRowItem,
  isSidebarTabItem,
  type SidebarTabItem,
} from "@/features/smith/tab-row"
import { cleanFileTreeHistory } from "@/lib/smith/file-tree-nav"
import {
  PROJECT_TAB_SHOWN_STORAGE_KEY,
  RIGHT_SIDEBAR_ACTIVE_TAB_STORAGE_KEY,
  RIGHT_SIDEBAR_AGENTS_STORAGE_KEY,
  RIGHT_SIDEBAR_AGENT_WIDTHS_STORAGE_KEY,
  RIGHT_SIDEBAR_CLOSED_PLUGIN_TABS_STORAGE_KEY,
  RIGHT_SIDEBAR_FILES_TAB_STORAGE_KEY,
  RIGHT_SIDEBAR_GITHUB_TAB_STORAGE_KEY,
  RIGHT_SIDEBAR_HISTORY_TAB_STORAGE_KEY,
  RIGHT_SIDEBAR_LAST_LAYOUT_STORAGE_KEY,
  RIGHT_SIDEBAR_LAYOUTS_STORAGE_KEY,
  RIGHT_SIDEBAR_LINEAR_TAB_STORAGE_KEY,
  RIGHT_SIDEBAR_OPEN_STORAGE_KEY,
  RIGHT_SIDEBAR_TAB_ORDER_STORAGE_KEY,
  RIGHT_SIDEBAR_WIDTHS_STORAGE_KEY,
  machineLocalStorageGetItem,
  machineLocalStorageSetItem,
  safeLocalStorageGetItem,
  safeLocalStorageSetItem,
} from "@/lib/smith/storage"

export const AGENT_LIMIT = 200

type Entries = Record<
  string,
  { open?: unknown; layout: unknown; at: number; v?: unknown }
>

const LAYOUT_VERSION = 3

function withHistoryAsChanges(layout: SidebarLayout): SidebarLayout {
  const others = layout.closedPlugins.filter((id) => id !== GIT_HISTORY_TAB)
  return {
    ...layout,
    closedPlugins:
      others.includes(GIT_CHANGES_TAB) && !paneOfItem(layout, GIT_HISTORY_TAB)
        ? [...others, GIT_HISTORY_TAB]
        : others,
  }
}

function parseJson(raw: string | null): unknown {
  try {
    return JSON.parse(raw ?? "null")
  } catch {
    return null
  }
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function readEntries(machineId: string): Entries {
  const entries: Entries = {}
  const stored = record(
    parseJson(
      machineLocalStorageGetItem(machineId, RIGHT_SIDEBAR_LAYOUTS_STORAGE_KEY)
    )
  )
  for (const [agentId, value] of Object.entries(stored)) {
    const { open, layout, at, v } = record(value)
    if (!agentId || !layout) continue
    entries[agentId] = {
      ...(open === undefined ? {} : { open }),
      layout,
      at: typeof at === "number" ? at : 0,
      v,
    }
  }
  return entries
}

function readLayout(
  { open, layout, v }: Record<string, unknown>,
  width: number | undefined
) {
  const stored = parseLayout(layout, width)
  const parsed =
    stored && v !== LAYOUT_VERSION ? withHistoryAsChanges(stored) : stored
  return parsed && open === false ? showConversationAlone(parsed) : parsed
}

function writeEntry(
  machineId: string,
  entries: Entries,
  agentId: string,
  layout: SidebarLayout
) {
  const kept = Object.entries({
    ...entries,
    [agentId]: { layout, at: Date.now(), v: LAYOUT_VERSION },
  })
    .sort(([left, { at: leftAt }], [right, { at: rightAt }]) =>
      left === agentId ? -1 : right === agentId ? 1 : rightAt - leftAt
    )
    .slice(0, AGENT_LIMIT)
  machineLocalStorageSetItem(
    machineId,
    RIGHT_SIDEBAR_LAYOUTS_STORAGE_KEY,
    JSON.stringify(Object.fromEntries(kept))
  )
}

function readLast(): { layout: SidebarLayout; draftMachine?: unknown } {
  const stored = record(
    parseJson(safeLocalStorageGetItem(RIGHT_SIDEBAR_LAST_LAYOUT_STORAGE_KEY))
  )
  const layout = readLayout(stored, legacyWidth())
  if (layout) return { layout, draftMachine: stored.draftMachine }
  const legacy = legacyLayout(
    safeLocalStorageGetItem(RIGHT_SIDEBAR_ACTIVE_TAB_STORAGE_KEY),
    legacyWidth()
  )
  return {
    layout:
      safeLocalStorageGetItem(RIGHT_SIDEBAR_OPEN_STORAGE_KEY) === "1"
        ? legacy
        : showConversationAlone(legacy),
  }
}

export function hasStoredSidebar() {
  return [
    RIGHT_SIDEBAR_LAST_LAYOUT_STORAGE_KEY,
    RIGHT_SIDEBAR_ACTIVE_TAB_STORAGE_KEY,
    RIGHT_SIDEBAR_OPEN_STORAGE_KEY,
  ].some((key) => safeLocalStorageGetItem(key) !== null)
}

function shownProjectTabs(machineId: string): Array<string> {
  const stored = parseJson(
    machineLocalStorageGetItem(machineId, PROJECT_TAB_SHOWN_STORAGE_KEY)
  )
  return Array.isArray(stored)
    ? stored.filter((project) => typeof project === "string")
    : []
}

export function wasProjectTabShown(machineId: string, project: string) {
  return shownProjectTabs(machineId).includes(project)
}

export function rememberProjectTabShown(machineId: string, project: string) {
  if (wasProjectTabShown(machineId, project)) return
  machineLocalStorageSetItem(
    machineId,
    PROJECT_TAB_SHOWN_STORAGE_KEY,
    JSON.stringify([...shownProjectTabs(machineId), project])
  )
}

export function visitAgentSidebar(
  machineId: string,
  agentId: string | undefined,
  pluginTabs: ReadonlyArray<RightSidebarPluginTabId>,
  {
    continued,
    showConversation = false,
  }: { continued?: SidebarLayout; showConversation?: boolean } = {}
): SidebarLayout {
  const last = readLast()
  const visit = (): SidebarLayout => {
    if (!agentId)
      return showConversationAlone(
        last.draftMachine === machineId
          ? last.layout
          : inheritedLayout(last.layout)
      )
    const width = legacyAgentWidth(machineId, agentId) ?? legacyWidth()
    const entry = readEntries(machineId)[agentId]
    return (
      (entry && readLayout(entry, width)) ??
      continued ??
      legacyAgentSidebar(machineId, agentId, width) ??
      inheritedLayout(last.layout)
    )
  }
  const found = visit()
  const arrived = pluginTabs
    .filter((id) => !found.closedPlugins.includes(id))
    .reduce(arriveTab, found)
  const layout = showConversation ? selectTab(arrived, "conversation") : arrived
  if (agentId) {
    writeEntry(machineId, readEntries(machineId), agentId, layout)
    if (continued && last.draftMachine !== undefined) writeLast(layout)
  }
  return layout
}

function writeLast(layout: SidebarLayout, draftMachine?: string) {
  safeLocalStorageSetItem(
    RIGHT_SIDEBAR_LAST_LAYOUT_STORAGE_KEY,
    JSON.stringify({ layout, draftMachine, v: LAYOUT_VERSION })
  )
}

export function rememberAgentSidebar(
  machineId: string,
  agentId: string | undefined,
  layout: SidebarLayout,
  byUser: boolean
) {
  if (byUser) writeLast(layout, agentId ? undefined : machineId)
  if (agentId) writeEntry(machineId, readEntries(machineId), agentId, layout)
}

function widthOf(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined
}

function legacyWidth() {
  const stored = parseJson(
    safeLocalStorageGetItem(RIGHT_SIDEBAR_WIDTHS_STORAGE_KEY)
  )
  return widthOf(stored) ?? widthOf(record(stored).gitPanelWidth)
}

function legacyAgentWidth(machineId: string, agentId: string) {
  const stored = parseJson(
    machineLocalStorageGetItem(
      machineId,
      RIGHT_SIDEBAR_AGENT_WIDTHS_STORAGE_KEY
    )
  )
  const entry = (Array.isArray(stored) ? stored : [])
    .map(record)
    .find((other) => other.agentId === agentId)
  return widthOf(entry?.width) ?? widthOf(record(entry?.widths).gitPanelWidth)
}

const LEGACY_TOOL_ORDER: ReadonlyArray<SidebarTabItem> = [
  GIT_CHANGES_TAB,
  GIT_HISTORY_TAB,
  "issues",
  "linear",
  "browser",
  "files",
]

export function readClosedPluginTabs(): Array<RightSidebarPluginTabId> {
  const stored = parseJson(
    safeLocalStorageGetItem(RIGHT_SIDEBAR_CLOSED_PLUGIN_TABS_STORAGE_KEY)
  )
  return Array.isArray(stored) ? stored.filter(isPluginRightSidebarTab) : []
}

export function readToolTabOrder(): Array<SidebarTabItem> {
  const stored = parseJson(
    safeLocalStorageGetItem(RIGHT_SIDEBAR_TAB_ORDER_STORAGE_KEY)
  )
  return [
    ...new Set([
      ...(Array.isArray(stored)
        ? stored.map(currentTabItem).filter(isSidebarTabItem)
        : []),
      ...LEGACY_TOOL_ORDER,
    ]),
  ]
}

function legacyLayout(
  storedTab: unknown,
  width: number | undefined
): SidebarLayout {
  const shown = currentTabItem(storedTab)
  const on = (key: string) => safeLocalStorageGetItem(key) === "1"
  const open = new Set<SidebarTabItem>([GIT_CHANGES_TAB])
  if (on(RIGHT_SIDEBAR_HISTORY_TAB_STORAGE_KEY)) open.add(GIT_HISTORY_TAB)
  if (on(RIGHT_SIDEBAR_GITHUB_TAB_STORAGE_KEY)) open.add("issues")
  if (on(RIGHT_SIDEBAR_LINEAR_TAB_STORAGE_KEY)) open.add("linear")
  if (on(RIGHT_SIDEBAR_FILES_TAB_STORAGE_KEY)) open.add("files")
  const closedPlugins = readClosedPluginTabs()
  const shownTool =
    isSidebarTabItem(shown) && !isDocument(shown) ? shown : GIT_CHANGES_TAB
  open.add(shownTool)
  const order = [...readToolTabOrder(), shownTool]
  return {
    ...createLayout(
      order.filter(
        (item) =>
          open.has(item) ||
          (item !== GIT_HISTORY_TAB &&
            isPluginRightSidebarTab(item) &&
            !closedPlugins.includes(item))
      ),
      shownTool,
      width
    ),
    closedPlugins: closedPlugins.filter((id) => id !== shownTool),
  }
}

function legacyAgentFiles(machineId: string, agentId: string) {
  const stored = record(
    parseJson(safeLocalStorageGetItem(`smith-agent-file-tabs:${machineId}`))
  )
  const found = Object.entries(stored)
    .flatMap(([key, value]) => {
      const parts = parseJson(key)
      return Array.isArray(parts) &&
        parts[0] === agentId &&
        typeof parts[1] === "string"
        ? [{ cwd: parts[1], entry: record(value) }]
        : []
    })
    .sort((left, right) => Number(right.entry.at) - Number(left.entry.at))[0]
  if (!found) return undefined
  const paths = (value: unknown) =>
    typeof value === "string" && value !== "" ? [value] : []
  const { entry, cwd } = found
  return {
    cwd,
    tabs: Array.isArray(entry.fileTabs) ? entry.fileTabs.flatMap(paths) : [],
    preview: paths(entry.filePreviewPath)[0],
    treeShown: entry.fileTreeShown === true,
    treeHistory: cleanFileTreeHistory(entry.fileTreeHistory),
  }
}

function legacyAgentSidebar(
  machineId: string,
  agentId: string,
  width: number | undefined
): SidebarLayout | undefined {
  const { open, tab } = record(
    record(
      parseJson(
        machineLocalStorageGetItem(machineId, RIGHT_SIDEBAR_AGENTS_STORAGE_KEY)
      )
    )[agentId]
  )
  if (typeof open !== "boolean") return undefined
  const layout = withAgentFiles(
    legacyLayout(tab, width),
    legacyAgentFiles(machineId, agentId),
    tab
  )
  return open ? layout : showConversationAlone(layout)
}

function withAgentFiles(
  layout: SidebarLayout,
  files: ReturnType<typeof legacyAgentFiles>,
  shown: unknown
): SidebarLayout {
  if (!files) return layout
  const preview =
    files.preview && !files.tabs.includes(files.preview)
      ? fileTabRowItem(files.preview)
      : undefined
  const added = [
    ...files.tabs.map(fileTabRowItem),
    ...(preview ? [preview] : []),
  ]
  return {
    ...layout,
    cwd: files.cwd,
    treeHistory: files.treeHistory,
    root: mapPanes(layout.root, (pane) => {
      if (pane.tabs.includes("conversation")) return pane
      const tabs = [...new Set([...pane.tabs, ...added])]
      return {
        ...pane,
        tabs,
        shown: tabs.find((item) => item === shown) ?? pane.shown,
        ...(preview ? { preview } : {}),
        ...(files.treeShown ? { tree: true } : {}),
      }
    }),
  }
}
