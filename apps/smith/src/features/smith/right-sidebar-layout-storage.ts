/**
 * The panes of each agent on the desktop, in storage: the layout with its
 * sizes and the expanded pane (right-sidebar-layout.ts). When the user goes
 * to an agent, the panes show as the user left them there.
 *
 * - One key of the agent's machine keeps the layouts of the newest
 *   `AGENT_LIMIT` agents, so the entries of deleted agents go.
 * - One global key keeps the last used layout. An agent takes it on its
 *   first visit, without the file and document tabs. A draft uses it, but
 *   starts with only its conversation: the tools have nothing to show before
 *   there is an agent. The agent that it becomes starts as the draft was.
 *
 * Older versions had a right sidebar beside the conversation. They kept
 * whether it was open next to the layout: a closed one is now the expanded
 * pane of the conversation. The oldest ones kept only a selected tab for each
 * agent, which tabs are open for the window, and the width in keys of its
 * own. Their keys are read once, for an agent or a window that has no layout
 * or no width in it. The phone layout still uses the keys of the window.
 */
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

/**
 * `at` is the time of the last visit or change. `open` is of older versions:
 * whether the sidebar with the tools was open.
 */
type Entries = Record<
  string,
  { open?: unknown; layout: unknown; at: number; v?: unknown }
>

/**
 * In older layouts, the history was in Changes, and its tab opened only when
 * the user asked for it.
 */
const LAYOUT_VERSION = 3

/**
 * The History tab of an older layout is open where Changes is: that it was
 * closed there only meant that the history was in Changes.
 */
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

/** A layout from storage. `width` is for layouts without their width. */
function readLayout(
  { open, layout, v }: Record<string, unknown>,
  width: number | undefined
) {
  const stored = parseLayout(layout, width)
  const parsed =
    stored && v !== LAYOUT_VERSION ? withHistoryAsChanges(stored) : stored
  return parsed && open === false ? showConversationAlone(parsed) : parsed
}

/** The entries with the layout of an agent. Keeps the newest agents. */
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

/** The last used layout. `draftMachine`: a draft of that machine used it. */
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

/**
 * The layout of an agent, or of a draft (no agent ID), when the user goes
 * to it. The first visit of an agent takes the last used layout and keeps
 * it. `continued` is the shown layout when the agent takes over from the
 * shown draft or agent: its files stay open. `showConversation`: the user
 * went to the agent, so its conversation shows.
 */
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
  // Plugin tabs are open until the user closes them.
  const arrived = pluginTabs
    .filter((id) => !found.closedPlugins.includes(id))
    .reduce(arriveTab, found)
  const layout = showConversation ? selectTab(arrived, "conversation") : arrived
  if (agentId) {
    writeEntry(machineId, readEntries(machineId), agentId, layout)
    // The draft is an agent now: the next draft does not get its files. When
    // the user changed nothing in the draft, the last used layout stays: that
    // the tools were hidden there was not a choice of the user.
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

/**
 * Keep the layout of an agent or a draft. A change of the user is also the
 * last used layout; a change that came by itself is only the agent's.
 */
export function rememberAgentSidebar(
  machineId: string,
  agentId: string | undefined,
  layout: SidebarLayout,
  byUser: boolean
) {
  if (byUser) writeLast(layout, agentId ? undefined : machineId)
  if (agentId) writeEntry(machineId, readEntries(machineId), agentId, layout)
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

/** Put the files of an agent into the pane of its tools. */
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
