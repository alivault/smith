/**
 * The panes of each agent on the desktop, in storage: the tool side open or
 * closed, and the layout with its sizes (right-sidebar-layout.ts). When the
 * user goes to an agent, the panes show as the user left them there.
 *
 * - One key of the agent's machine keeps the layouts of the newest
 *   `AGENT_LIMIT` agents, so the entries of deleted agents go.
 * - One global key keeps the last used layout. An agent takes it on its
 *   first visit, without the file and document tabs. A draft uses it, and
 *   keeps its own files, so the agent that it becomes starts the same way.
 *   Its width is the last one that the user set, for any agent.
 *
 * Older versions kept only a selected tab for each agent, and which tabs are
 * open for the window; later ones kept the width of the tools in keys of its
 * own. Their keys are read once, for an agent or a window that has no layout
 * or no width in it. The phone layout still uses the keys of the window.
 */
import {
  arriveTab,
  createLayout,
  inheritedLayout,
  isDocument,
  layoutPanes,
  mapPanes,
  parseLayout,
  setToolWidth,
  toolWidth,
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

export type StoredSidebar = { open: boolean; layout: SidebarLayout }

/** `at` is the time of the last visit or change. */
type Entries = Record<string, { open: boolean; layout: unknown; at: number }>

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
    const { open, layout, at } = record(value)
    if (!agentId || typeof open !== "boolean" || !layout) continue
    entries[agentId] = { open, layout, at: typeof at === "number" ? at : 0 }
  }
  return entries
}

/** The entries with the sidebar of an agent. Keeps the newest agents. */
function writeEntry(
  machineId: string,
  entries: Entries,
  agentId: string,
  { open, layout }: StoredSidebar
) {
  const kept = Object.entries({
    ...entries,
    [agentId]: { open, layout, at: Date.now() },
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

/** The last used sidebar. `draftMachine`: a draft of that machine used it. */
type LastSidebar = StoredSidebar & { draftMachine?: string }

function readLast(): LastSidebar {
  const { open, layout, draftMachine } = record(
    parseJson(safeLocalStorageGetItem(RIGHT_SIDEBAR_LAST_LAYOUT_STORAGE_KEY))
  )
  const parsed = parseLayout(layout, legacyWidth())
  if (parsed)
    return {
      open: open === true,
      layout: parsed,
      ...(typeof draftMachine === "string" ? { draftMachine } : {}),
    }
  return {
    open: safeLocalStorageGetItem(RIGHT_SIDEBAR_OPEN_STORAGE_KEY) === "1",
    layout: legacyLayout(
      safeLocalStorageGetItem(RIGHT_SIDEBAR_ACTIVE_TAB_STORAGE_KEY),
      legacyWidth()
    ),
  }
}

/** Whether the last used sidebar was open, for the first render. */
export function readLastSidebarOpen() {
  return readLast().open
}

/**
 * The sidebar of an agent, or of a draft (no agent ID), when the user goes
 * to it. The first visit of an agent takes the last used layout and keeps
 * it. `continued` is the shown sidebar when the agent takes over from the
 * shown draft or agent: its files stay open.
 */
export function visitAgentSidebar(
  machineId: string,
  agentId: string | undefined,
  pluginTabs: ReadonlyArray<RightSidebarPluginTabId>,
  continued?: StoredSidebar
): StoredSidebar {
  const visit = (): StoredSidebar => {
    const last = readLast()
    if (!agentId)
      return last.draftMachine === machineId
        ? { open: last.open, layout: last.layout }
        : { open: last.open, layout: inheritedLayout(last.layout) }
    const width = legacyAgentWidth(machineId, agentId) ?? toolWidth(last.layout)
    const entry = readEntries(machineId)[agentId]
    const layout = entry ? parseLayout(entry.layout, width) : null
    if (entry && layout) return { open: entry.open, layout }
    return (
      continued ??
      legacyAgentSidebar(machineId, agentId, width) ?? {
        open: last.open,
        layout: setToolWidth(inheritedLayout(last.layout), width),
      }
    )
  }
  const found = visit()
  // Plugin tabs are open until the user closes them.
  const sidebar = {
    open: found.open,
    layout: pluginTabs
      .filter((id) => !found.layout.closedPlugins.includes(id))
      .reduce(arriveTab, found.layout),
  }
  if (agentId) {
    writeEntry(machineId, readEntries(machineId), agentId, sidebar)
    // The draft is an agent now: the next draft does not get its files.
    if (continued) writeLast(sidebar, false)
  }
  return sidebar
}

/** Only a resize changes the width of the last used sidebar. */
function writeLast(sidebar: LastSidebar, resized: boolean) {
  const layout = resized
    ? sidebar.layout
    : setToolWidth(sidebar.layout, toolWidth(readLast().layout))
  safeLocalStorageSetItem(
    RIGHT_SIDEBAR_LAST_LAYOUT_STORAGE_KEY,
    JSON.stringify({ ...sidebar, layout })
  )
}

/**
 * Keep the sidebar of an agent or a draft. A change of the user is also the
 * last used sidebar; a change that came by itself is only the agent's.
 * `resized`: the change set the width of the tools.
 */
export function rememberAgentSidebar(
  machineId: string,
  agentId: string | undefined,
  sidebar: StoredSidebar,
  byUser: boolean,
  resized = false
) {
  if (byUser)
    writeLast(
      agentId ? sidebar : { ...sidebar, draftMachine: machineId },
      resized
    )
  if (agentId) writeEntry(machineId, readEntries(machineId), agentId, sidebar)
}

// The keys of older versions.

function widthOf(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined
}

/**
 * The width of the tools for new agents. The oldest versions kept one width
 * for files and one for the rest: this takes the regular one.
 */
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

/** The plugin tabs that the user closed, for the window. */
export function readClosedPluginTabs(): Array<RightSidebarPluginTabId> {
  const stored = parseJson(
    safeLocalStorageGetItem(RIGHT_SIDEBAR_CLOSED_PLUGIN_TABS_STORAGE_KEY)
  )
  return Array.isArray(stored) ? stored.filter(isPluginRightSidebarTab) : []
}

/** The order of the tool tabs, for the window. */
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

/**
 * One pane with the tabs that the window had. Changes was always open, and
 * the history was a tab only by choice.
 */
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
          // The history was in Changes: its tab comes next to it.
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

/** The files that an older version kept for an agent and its folder. */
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

/** One pane with the tabs that an agent had in an older version. */
function legacyAgentSidebar(
  machineId: string,
  agentId: string,
  width: number
): StoredSidebar | undefined {
  const { open, tab } = record(
    record(
      parseJson(
        machineLocalStorageGetItem(machineId, RIGHT_SIDEBAR_AGENTS_STORAGE_KEY)
      )
    )[agentId]
  )
  if (typeof open !== "boolean") return undefined
  const layout = legacyLayout(tab, width)
  const files = legacyAgentFiles(machineId, agentId)
  if (!files) return { open, layout }
  const preview =
    files.preview && !files.tabs.includes(files.preview)
      ? fileTabRowItem(files.preview)
      : undefined
  const tabs = [
    ...new Set([
      ...layoutPanes(layout.root).flatMap((pane) => pane.tabs),
      ...files.tabs.map(fileTabRowItem),
      ...(preview ? [preview] : []),
    ]),
  ]
  return {
    open,
    layout: {
      ...layout,
      cwd: files.cwd,
      treeHistory: files.treeHistory,
      root: mapPanes(layout.root, (pane) => ({
        ...pane,
        tabs,
        shown: tabs.find((item) => item === tab) ?? pane.shown,
        ...(preview ? { preview } : {}),
        ...(files.treeShown ? { tree: true } : {}),
      })),
    },
  }
}
