/**
 * The agents, like the web sidebar: by project, by state, or projects and
 * agents ("split"). Pinned agents come first. The header menu picks the
 * view and the state filter; each project has its own menu.
 *
 * On iPhone it is the Agents screen, with the stack's header (toolbar and
 * search bar). On iPad it is the sidebar column of the split view
 * (`sidebar`), outside the stack, so it draws its own header.
 */
import * as Haptics from "@/lib/haptics"
import { router, Stack, useGlobalSearchParams, usePathname } from "expo-router"
import { SymbolView } from "expo-symbols"
import { useEffect, useMemo, useState, type ReactNode } from "react"
import {
  ActivityIndicator,
  Alert,
  Pressable,
  RefreshControl,
  SectionList,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native"
import { useSafeAreaInsets } from "react-native-safe-area-context"

import {
  agentKey,
  matchesAnyStatus,
  nestSubagents,
  pinnedRows,
  sortAgents,
  STATUS_FILTERS,
  STATUS_GROUPS,
  STATUS_LABELS,
  statusCounts,
  statusGroup,
  withBusyRows,
  type AgentRow as Row,
  type StatusFilter,
} from "@/lib/agent-list"
import { agentTitle, projectName, shortPath } from "@/lib/format"
import {
  machineCounts,
  machineStateLabel,
  setMachineHidden,
  useCurrentMachine,
  useOpenMachine,
  useOrderedMachines,
} from "@/lib/machines"
import {
  openCommandPalette,
  useKeyCommands,
  type KeyCommand,
} from "@/lib/key-commands"
import { setPrefs, usePrefs, type ListView } from "@/lib/prefs"
import { LOCAL_MACHINE } from "@/lib/server"
import type { AgentSummary } from "@/lib/types"
import { useAgents } from "@/lib/use-agents"
import { AgentRow, openAgent } from "@/ui/agent-row"
import { MachineBanner } from "@/ui/machine-banner"
import { Menu, type MenuItem } from "@/ui/menu"
import { colors, type } from "@/ui/theme"

/** The key of the Pinned group in the shared collapsed state (web key). */
const PINNED_GROUP = "__smith_pinned_sessions__"
const INITIAL_COUNT = 5
const MORE_COUNT = 10

type Section = {
  key: string
  title: string
  /** A project path, for the project menu and counts. */
  project?: string
  kind: "pinned" | "project" | "status" | "projects" | "agents" | "search"
  collapsed: boolean
  /** Rows not shown because of "Show N more". */
  hidden: number
  total: number
  counts?: ReturnType<typeof statusCounts>
  data: Array<Row | { project: string }>
}

const VIEW_LABELS: Record<ListView, string> = {
  project: "By Project",
  status: "By State",
  split: "Projects and Agents",
}

/** Re-render every 30 s so relative times stay true. */
function useNow() {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(timer)
  }, [])
  return now
}

function errorText(reason: unknown) {
  return reason instanceof Error ? reason.message : String(reason)
}

export function AgentsList({ sidebar = false }: { sidebar?: boolean }) {
  const { data, allAgents, loading, error, connected, refresh, actions } =
    useAgents()
  const prefs = usePrefs()
  const [query, setQuery] = useState("")
  const [refreshing, setRefreshing] = useState(false)
  // The agent of the detail column, to mark it in the sidebar.
  const pathname = usePathname()
  const globalParams = useGlobalSearchParams<{ id?: string }>()
  const selectedId = pathname.startsWith("/agent/")
    ? String(globalParams.id ?? "")
    : undefined
  /** The width of the list: the sidebar column on iPad. */
  const [listWidth, setListWidth] = useState<number>()
  /** "Show N more" per group, for this session (like the web). */
  const [counts, setCounts] = useState<Record<string, number>>({})
  /** Collapsed state groups: local, like the web's page state. */
  const [localCollapsed, setLocalCollapsed] = useState<Record<string, true>>({})
  const now = useNow()
  const filter = prefs.statusFilter
  const orderedMachines = useOrderedMachines()
  const {
    machine,
    machineId,
    multiple,
    loaded: machinesLoaded,
  } = useCurrentMachine()
  const openMachine = useOpenMachine()
  // A remote machine that is not online, or that the hub does not have.
  const offline =
    machineId !== LOCAL_MACHINE &&
    machinesLoaded &&
    (!machine || machine.state !== "online")

  const sections = useMemo<Section[]>(() => {
    const needle = query.trim().toLowerCase()
    if (needle) {
      const found = sortAgents(
        allAgents.filter((agent) =>
          agentTitle(agent).toLowerCase().includes(needle)
        )
      )
      if (found.length === 0) return []
      return [
        {
          key: "search",
          title: "",
          kind: "search",
          collapsed: false,
          hidden: 0,
          total: found.length,
          data: found.map((agent) => ({ agent, depth: 0 })),
        },
      ]
    }

    const result: Section[] = []
    const limit = (key: string, rows: Row[]) => {
      const count = counts[key] ?? INITIAL_COUNT
      const shown = withBusyRows(rows, count)
      return { shown, hidden: rows.length - shown.length }
    }

    const pinned = pinnedRows(allAgents, data.pinnedKeys).filter((row) =>
      matchesAnyStatus(row.agent, filter)
    )
    const inPinned = new Set(
      pinnedRows(allAgents, data.pinnedKeys).map((row) => row.agent.id)
    )
    if (pinned.length > 0) {
      const collapsed = Boolean(data.collapsed[PINNED_GROUP])
      result.push({
        key: "pinned",
        title: "Pinned",
        kind: "pinned",
        collapsed,
        hidden: 0,
        total: pinned.length,
        data: collapsed ? [] : pinned,
      })
    }

    const rest = allAgents.filter(
      (agent) => !inPinned.has(agent.id) && matchesAnyStatus(agent, filter)
    )

    if (prefs.view === "project") {
      for (const project of data.projects) {
        const agents = sortAgents(
          (data.indexes[project]?.agents ?? []).filter(
            (agent) =>
              !inPinned.has(agent.id) && matchesAnyStatus(agent, filter)
          )
        )
        // With a filter, only projects with matching agents show.
        if (filter && agents.length === 0) continue
        const key = `project:${project}`
        const collapsed = Boolean(data.collapsed[project])
        const rows = nestSubagents(agents)
        const { shown, hidden } = limit(key, rows)
        result.push({
          key,
          title: projectName(project),
          project,
          kind: "project",
          collapsed,
          hidden: collapsed ? 0 : hidden,
          total: rows.length,
          counts: statusCounts(data.indexes[project]?.agents ?? []),
          data: collapsed ? [] : shown,
        })
      }
    } else if (prefs.view === "status") {
      const groups = new Map<string, AgentSummary[]>()
      for (const agent of rest) {
        const group = statusGroup(agent)
        groups.set(group, [...(groups.get(group) ?? []), agent])
      }
      for (const group of STATUS_GROUPS) {
        const agents = groups.get(group)
        if (!agents?.length) continue
        const key = `status:${group}`
        const collapsed = Boolean(localCollapsed[key])
        const rows = sortAgents(agents).map((agent) => ({ agent, depth: 0 }))
        const { shown, hidden } = limit(key, rows)
        result.push({
          key,
          title: STATUS_LABELS[group],
          kind: "status",
          collapsed,
          hidden: collapsed ? 0 : hidden,
          total: rows.length,
          data: collapsed ? [] : shown,
        })
      }
    } else {
      result.push({
        key: "projects",
        title: "Projects",
        kind: "projects",
        collapsed: false,
        hidden: 0,
        total: data.projects.length,
        data: data.projects.map((project) => ({ project })),
      })
      const rows = sortAgents(rest).map((agent) => ({ agent, depth: 0 }))
      const { shown, hidden } = limit("agents", rows)
      result.push({
        key: "agents",
        title: "Agents",
        kind: "agents",
        collapsed: false,
        hidden,
        total: rows.length,
        data: shown,
      })
    }
    return result
  }, [allAgents, data, query, filter, prefs.view, counts, localCollapsed])

  // The app's keyboard commands, like the web's (⌘ for its Control). The
  // list is mounted on iPad (the sidebar) and on iPhone (the root screen),
  // so they work on every screen.
  const shownAgents = sections.flatMap((section) =>
    section.data.flatMap((item) => ("agent" in item ? [item.agent] : []))
  )
  const current = shownAgents.findIndex((agent) => agent.path === selectedId)
  const step = (offset: number) => {
    const next =
      current < 0
        ? offset > 0
          ? shownAgents[0]
          : shownAgents.at(-1)
        : shownAgents[current + offset]
    if (next) openAgent(next)
  }
  const appCommands: KeyCommand[] = [
    {
      id: "app.commands",
      title: "Commands…",
      input: "k",
      group: "Agents",
      hideInPalette: true,
      run: openCommandPalette,
    },
    {
      id: "app.new",
      title: "New Agent",
      input: "n",
      group: "Agents",
      run: () => router.push("/new-agent"),
    },
    {
      id: "app.search",
      title: "Search Messages",
      input: "s",
      group: "Agents",
      run: () => router.push("/search"),
    },
    {
      id: "app.add-project",
      title: "Add Project…",
      input: "d",
      group: "Agents",
      run: () => router.push("/add-project"),
    },
    {
      id: "app.previous",
      title: "Previous Agent",
      input: "up",
      modifiers: ["alternate", "command"],
      group: "Agents",
      run: () => step(-1),
    },
    {
      id: "app.next",
      title: "Next Agent",
      input: "down",
      modifiers: ["alternate", "command"],
      group: "Agents",
      run: () => step(1),
    },
    // ⌘1 to ⌘9: the agents in the order of the list, with their titles in
    // the menu bar.
    ...shownAgents.slice(0, 9).map((agent, index) => ({
      id: `app.agent.${index + 1}`,
      title: agentTitle(agent).slice(0, 48),
      input: String(index + 1),
      group: "Agents",
      run: () => openAgent(agent),
    })),
    {
      id: "app.settings",
      title: "Settings…",
      input: ",",
      group: "Agents",
      run: () => router.push("/settings"),
    },
    {
      id: "app.machines",
      title: "Machines…",
      input: "",
      group: "Agents",
      run: () => router.push("/machines"),
    },
    {
      id: "app.archived",
      title: "Archived Agents",
      input: "",
      group: "Agents",
      run: () => router.push("/archived"),
    },
  ]
  useKeyCommands("agents", appCommands)

  const onRefresh = async () => {
    setRefreshing(true)
    await refresh()
    setRefreshing(false)
  }

  const toggleSection = (section: Section) => {
    void Haptics.selectionAsync()
    if (section.kind === "status") {
      setLocalCollapsed((current) => {
        const next = { ...current }
        if (next[section.key]) delete next[section.key]
        else next[section.key] = true
        return next
      })
      return
    }
    const key = section.kind === "pinned" ? PINNED_GROUP : section.project
    if (!key) return
    void actions
      .setCollapsed(key, !section.collapsed)
      .catch((reason: unknown) =>
        Alert.alert("Could not save", errorText(reason))
      )
  }

  const toggleFilter = (item: StatusFilter) => {
    const on = new Set(filter ?? [])
    if (on.has(item)) on.delete(item)
    else on.add(item)
    const next = STATUS_FILTERS.filter((entry) => on.has(entry))
    setPrefs({ statusFilter: next.length > 0 ? next : null })
  }

  const headerMenu: MenuItem[] = [
    {
      title: "View",
      icon: "rectangle.grid.1x2",
      items: (Object.keys(VIEW_LABELS) as ListView[]).map((view) => ({
        title: VIEW_LABELS[view],
        checked: prefs.view === view,
        onPress: () => setPrefs({ view }),
      })),
    },
    {
      title: "Show",
      icon: "line.3.horizontal.decrease",
      items: [
        {
          title: "All Agents",
          checked: !filter,
          onPress: () => setPrefs({ statusFilter: null }),
        },
        {
          title: "",
          inline: true,
          items: STATUS_FILTERS.map((item) => ({
            title: STATUS_LABELS[item],
            checked: Boolean(filter?.includes(item)),
            onPress: () => toggleFilter(item),
          })),
        },
      ],
    },
    {
      title: "Show Previews",
      icon: "text.alignleft",
      checked: prefs.showPreviews,
      onPress: () => setPrefs({ showPreviews: !prefs.showPreviews }),
    },
    {
      title: "",
      inline: true,
      items: [
        {
          title: "Commands…",
          icon: "command",
          onPress: openCommandPalette,
        },
        {
          title: "Search Messages",
          icon: "text.magnifyingglass",
          onPress: () => router.push("/search"),
        },
        {
          title: "Add Project…",
          icon: "folder.badge.plus",
          onPress: () => router.push("/add-project"),
        },
        {
          title: "Archived Agents",
          icon: "archivebox",
          onPress: () => router.push("/archived"),
        },
        {
          title: "Reorder Projects…",
          icon: "arrow.up.arrow.down",
          hidden: data.projects.length < 2,
          onPress: () =>
            router.push({ pathname: "/reorder", params: { kind: "projects" } }),
        },
      ],
    },
  ]

  const machineMenu: MenuItem[] = [
    {
      title: "Show Agents On",
      inline: true,
      hidden: !multiple,
      items: orderedMachines.shown.map((entry) => {
        const counts = machineCounts(entry)
        const extra = [
          entry.state === "online" ? "" : machineStateLabel(entry),
          counts.waiting ? `${counts.waiting} waiting` : "",
          counts.working ? `${counts.working} working` : "",
        ].filter(Boolean)
        return {
          title: entry.label,
          subtitle: extra.join(" · ") || undefined,
          checked: entry.id === machineId,
          disabled: entry.state === "disabled",
          onPress: () => openMachine(entry.id),
        }
      }),
    },
    {
      title: "Show Hidden Machine",
      icon: "eye",
      hidden: orderedMachines.hidden.length === 0,
      items: [
        ...orderedMachines.hidden.map((entry) => ({
          title: entry.label,
          onPress: () => setMachineHidden(entry.id, false),
        })),
        {
          title: "Show All",
          hidden: orderedMachines.hidden.length < 2,
          onPress: () => setPrefs({ hiddenMachines: [] }),
        },
      ],
    },
    {
      title: "",
      inline: true,
      items: [
        {
          title: "Machines…",
          icon: "desktopcomputer",
          onPress: () => router.push("/machines"),
        },
        {
          title: "Settings…",
          icon: "gear",
          onPress: () => router.push("/settings"),
        },
      ],
    },
  ]
  const title = multiple && machine ? machine.label : "Agents"

  const list = (
    <SectionList
      style={styles.list}
      onLayout={(event) => setListWidth(event.nativeEvent.layout.width)}
      contentInsetAdjustmentBehavior="automatic"
      sections={sections}
      keyExtractor={(item, index) =>
        "agent" in item ? item.agent.id : `project:${item.project}:${index}`
      }
      stickySectionHeadersEnabled={false}
      refreshControl={
        <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
      }
      renderSectionHeader={({ section }) => (
        <SectionHeader
          section={section}
          onToggle={() => toggleSection(section)}
        />
      )}
      renderSectionFooter={({ section }) =>
        section.hidden > 0 ||
        (section.total > INITIAL_COUNT &&
          (counts[section.key] ?? INITIAL_COUNT) > INITIAL_COUNT &&
          !section.collapsed) ? (
          <Pressable
            onPress={() =>
              setCounts((current) => ({
                ...current,
                [section.key]:
                  section.hidden > 0
                    ? (current[section.key] ?? INITIAL_COUNT) + MORE_COUNT
                    : INITIAL_COUNT,
              }))
            }
            style={styles.more}
          >
            <Text style={styles.moreText}>
              {section.hidden > 0
                ? `Show ${Math.min(MORE_COUNT, section.hidden)} More`
                : "Show Less"}
            </Text>
          </Pressable>
        ) : null
      }
      renderItem={({ item, index, section }) =>
        "agent" in item ? (
          <AgentRow
            agent={item.agent}
            depth={item.depth}
            now={now}
            first={index === 0}
            last={index === section.data.length - 1}
            pinned={data.pinnedKeys.includes(agentKey(item.agent))}
            showPreview={prefs.showPreviews}
            showProject={section.kind !== "project" && item.depth === 0}
            listWidth={listWidth}
            selected={sidebar && selectedId === item.agent.path}
          />
        ) : (
          <ProjectRow
            project={item.project}
            first={index === 0}
            last={index === section.data.length - 1}
          />
        )
      }
      ListHeaderComponent={
        <>
          <MachineBanner />
          {!connected && !loading && !offline ? (
            <Text style={styles.banner}>{error ?? "Connecting to Smith…"}</Text>
          ) : null}
          {filter ? (
            <View style={styles.filterBar}>
              <SymbolView
                name="line.3.horizontal.decrease.circle.fill"
                size={18}
                tintColor={colors.tint}
              />
              <Text style={styles.filterText} numberOfLines={1}>
                {filter.map((item) => STATUS_LABELS[item]).join(", ")}
              </Text>
              <Pressable
                onPress={() => setPrefs({ statusFilter: null })}
                hitSlop={10}
                accessibilityLabel="Show all agents"
              >
                <SymbolView
                  name="xmark.circle.fill"
                  size={18}
                  tintColor={colors.tertiaryLabel}
                />
              </Pressable>
            </View>
          ) : null}
          {query.trim() ? (
            <Pressable
              style={styles.searchMessages}
              onPress={() =>
                router.push({ pathname: "/search", params: { q: query } })
              }
            >
              <SymbolView
                name="text.magnifyingglass"
                size={18}
                tintColor={colors.tint}
              />
              <Text style={styles.searchMessagesText} numberOfLines={1}>
                Search messages for “{query.trim()}”
              </Text>
            </Pressable>
          ) : null}
        </>
      }
      ListEmptyComponent={
        loading ? (
          <ActivityIndicator style={styles.empty} />
        ) : (
          <View style={styles.empty}>
            <SymbolView
              accessibilityElementsHidden
              name="bubble.left.and.text.bubble.right"
              size={44}
              tintColor={colors.secondaryLabel}
            />
            <Text style={styles.emptyTitle}>
              {query ? "No Results" : "No Agents"}
            </Text>
            <Text style={styles.emptyText}>
              {query
                ? `No agent title has “${query}”.`
                : filter
                  ? "No agent has these states."
                  : offline
                    ? machine
                      ? `The app shows the agents of ${machine.label} when the hub connects to it.`
                      : "Open this computer, or add the machine on the hub again."
                    : "Start an agent in a project on your Mac."}
            </Text>
            {query || filter || offline ? null : (
              <Pressable onPress={() => router.push("/new-agent")}>
                <Text style={styles.emptyAction}>New Agent</Text>
              </Pressable>
            )}
          </View>
        )
      }
      ListFooterComponent={<View style={{ height: 24 }} />}
    />
  )

  if (sidebar)
    return (
      <View style={styles.sidebar}>
        <SidebarHeader
          title={title}
          machineIcon={multiple ? "desktopcomputer" : "server.rack"}
          machineMenu={machineMenu}
          headerMenu={headerMenu}
          query={query}
          onQuery={setQuery}
        />
        {list}
      </View>
    )

  return (
    <>
      <Stack.SearchBar
        placeholder="Search"
        autoCapitalize="none"
        onChangeText={(event) => setQuery(event.nativeEvent.text)}
        onCancelButtonPress={() => setQuery("")}
      />
      <Stack.Screen options={{ title }} />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Menu
          icon={multiple ? "desktopcomputer" : "server.rack"}
          accessibilityLabel="Machines and Settings"
        >
          {toolbarMenuItems(machineMenu)}
        </Stack.Toolbar.Menu>
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Menu icon="ellipsis" accessibilityLabel="List Options">
          {toolbarMenuItems(headerMenu)}
        </Stack.Toolbar.Menu>
        <Stack.Toolbar.Button
          icon="square.and.pencil"
          accessibilityLabel="New Agent"
          onPress={() => router.push("/new-agent")}
        />
      </Stack.Toolbar>
      {list}
    </>
  )
}

/**
 * The header of the iPad sidebar: the machine menu, the list options, New
 * Agent, the title, and a search field. The sidebar is not in a stack, so
 * it has no navigation bar of its own.
 */
function SidebarHeader({
  title,
  machineIcon,
  machineMenu,
  headerMenu,
  query,
  onQuery,
}: {
  title: string
  machineIcon: "desktopcomputer" | "server.rack"
  machineMenu: MenuItem[]
  headerMenu: MenuItem[]
  query: string
  onQuery: (query: string) => void
}) {
  const insets = useSafeAreaInsets()
  return (
    <View style={[styles.sidebarHeader, { paddingTop: insets.top + 6 }]}>
      <View style={styles.sidebarButtons}>
        <Menu items={machineMenu}>
          <View
            style={styles.sidebarButton}
            accessible
            accessibilityRole="button"
            accessibilityLabel="Machines and Settings"
          >
            <SymbolView name={machineIcon} size={20} tintColor={colors.tint} />
          </View>
        </Menu>
        <View style={{ flex: 1 }} />
        <Menu items={headerMenu}>
          <View
            style={styles.sidebarButton}
            accessible
            accessibilityRole="button"
            accessibilityLabel="List Options"
          >
            <SymbolView
              name="ellipsis.circle"
              size={22}
              tintColor={colors.tint}
            />
          </View>
        </Menu>
        <Pressable
          style={styles.sidebarButton}
          onPress={() => router.push("/new-agent")}
          accessibilityRole="button"
          accessibilityLabel="New Agent"
        >
          <SymbolView
            name="square.and.pencil"
            size={21}
            tintColor={colors.tint}
          />
        </Pressable>
      </View>
      <Text style={styles.sidebarTitle} accessibilityRole="header">
        {title}
      </Text>
      <View style={styles.searchField}>
        <SymbolView
          name="magnifyingglass"
          size={16}
          tintColor={colors.secondaryLabel}
        />
        <TextInput
          style={styles.searchInput}
          value={query}
          onChangeText={onQuery}
          placeholder="Search"
          placeholderTextColor={colors.secondaryLabel}
          autoCapitalize="none"
          autoCorrect={false}
          clearButtonMode="while-editing"
          returnKeyType="search"
          accessibilityLabel="Search agents"
        />
      </View>
    </View>
  )
}

/**
 * The items of a header menu (`Stack.Toolbar.Menu`), from `MenuItem`s. A
 * function, not a component: the toolbar reads its children's types.
 */
function toolbarMenuItems(items: MenuItem[]): ReactNode[] {
  return items.map((item, index) =>
    item.items && item.hidden ? null : item.items ? (
      <Stack.Toolbar.Menu
        key={index}
        title={item.title}
        {...(item.icon ? { icon: item.icon } : {})}
        inline={Boolean(item.inline)}
      >
        {toolbarMenuItems(item.items)}
      </Stack.Toolbar.Menu>
    ) : item.hidden ? null : (
      <Stack.Toolbar.MenuAction
        key={index}
        {...(item.icon ? { icon: item.icon } : {})}
        isOn={item.checked}
        subtitle={item.subtitle}
        destructive={item.destructive}
        disabled={item.disabled}
        onPress={() => item.onPress?.()}
      >
        {item.title}
      </Stack.Toolbar.MenuAction>
    )
  )
}

function SectionHeader({
  section,
  onToggle,
}: {
  section: Section
  onToggle: () => void
}) {
  const { data, actions } = useAgents()
  if (section.kind === "search") return null
  const collapsible = section.kind !== "projects" && section.kind !== "agents"
  const project = section.project
  const unread =
    project !== undefined
      ? (data.indexes[project]?.agents ?? []).filter((agent) => agent.unread)
      : []

  const projectMenu: MenuItem[] = project
    ? [
        {
          title: "New Agent",
          icon: "square.and.pencil",
          onPress: () =>
            router.push({ pathname: "/new-agent", params: { project } }),
        },
        {
          title: "Mark All as Read",
          icon: "envelope.open",
          disabled: unread.length === 0,
          onPress: () => {
            for (const agent of unread) void actions.setUnread(agent, false)
          },
        },
        {
          title: "Archive Old Agents…",
          icon: "archivebox",
          onPress: () => archiveOld(project),
        },
        {
          title: "",
          inline: true,
          items: [
            {
              title: "Move Up",
              icon: "arrow.up",
              disabled: data.projects.indexOf(project) <= 0,
              onPress: () => void actions.moveProject(project, -1),
            },
            {
              title: "Move Down",
              icon: "arrow.down",
              disabled:
                data.projects.indexOf(project) >= data.projects.length - 1,
              onPress: () => void actions.moveProject(project, 1),
            },
            {
              title: "Reorder Projects…",
              icon: "arrow.up.arrow.down",
              disabled: data.projects.length < 2,
              onPress: () =>
                router.push({
                  pathname: "/reorder",
                  params: { kind: "projects" },
                }),
            },
          ],
        },
        {
          title: "Remove from List",
          icon: "minus.circle",
          destructive: true,
          onPress: () =>
            Alert.alert(
              `Remove ${projectName(project)}?`,
              "The project leaves the list on all your devices. Its agents stay; add the project again to see them.",
              [
                { text: "Cancel", style: "cancel" },
                {
                  text: "Remove",
                  style: "destructive",
                  onPress: () => void actions.removeProject(project),
                },
              ]
            ),
        },
      ]
    : []

  const archiveOld = (path: string) => {
    Alert.prompt(
      "Archive Old Agents",
      `Archive the agents of ${projectName(path)} with no activity in the last number of days:`,
      (value) => {
        const days = Number(value)
        if (!Number.isFinite(days) || days <= 0) return
        const ms = days * 24 * 60 * 60 * 1000
        void actions
          .cleanup(path, ms, true)
          .then((preview) => {
            const count = preview.deletedAgentIds.length
            if (count === 0) {
              Alert.alert(
                "No Old Agents",
                `No agent is older than ${days} days.`
              )
              return
            }
            Alert.alert(
              `Archive ${count} agent${count === 1 ? "" : "s"}?`,
              "You can restore them from Archived Agents.",
              [
                { text: "Cancel", style: "cancel" },
                {
                  text: "Archive",
                  style: "destructive",
                  onPress: () => void actions.cleanup(path, ms, false),
                },
              ]
            )
          })
          .catch((reason: unknown) =>
            Alert.alert("Could not archive", errorText(reason))
          )
      },
      "plain-text",
      "30",
      "number-pad"
    )
  }

  return (
    <View style={styles.sectionHeader}>
      <Pressable
        onPress={collapsible ? onToggle : undefined}
        style={styles.sectionTitleButton}
        accessibilityRole={collapsible ? "button" : "header"}
        accessibilityState={
          collapsible ? { expanded: !section.collapsed } : undefined
        }
        accessibilityHint={project ? shortPath(project) : undefined}
      >
        {section.kind === "pinned" ? (
          <SymbolView name="pin.fill" size={14} tintColor={colors.orange} />
        ) : null}
        <Text style={styles.sectionTitle} numberOfLines={1}>
          {section.title}
        </Text>
        {section.counts ? <Counts counts={section.counts} /> : null}
        {(section.collapsed || section.kind === "status") &&
        section.total > 0 ? (
          <Text style={styles.sectionCount}>{section.total}</Text>
        ) : null}
        {collapsible ? (
          <SymbolView
            name={section.collapsed ? "chevron.right" : "chevron.down"}
            size={12}
            weight="semibold"
            tintColor={colors.tertiaryLabel}
          />
        ) : null}
      </Pressable>
      {section.kind === "pinned" && section.total > 1 ? (
        <Menu
          items={[
            {
              title: "Reorder Pins…",
              icon: "arrow.up.arrow.down",
              onPress: () =>
                router.push({ pathname: "/reorder", params: { kind: "pins" } }),
            },
          ]}
          style={styles.sectionMenu}
        >
          <View accessibilityLabel="Pinned actions">
            <SymbolView
              name="ellipsis.circle"
              size={22}
              tintColor={colors.tint}
            />
          </View>
        </Menu>
      ) : null}
      {project ? (
        <Menu items={projectMenu} style={styles.sectionMenu}>
          <View accessibilityLabel={`Project actions for ${section.title}`}>
            <SymbolView
              name="ellipsis.circle"
              size={22}
              tintColor={colors.tint}
            />
          </View>
        </Menu>
      ) : null}
    </View>
  )
}

/** Small state counts, like the web's project heading. */
function Counts({ counts }: { counts: ReturnType<typeof statusCounts> }) {
  const parts: Array<{ icon: string; value: number; color: unknown }> = [
    {
      icon: "questionmark.bubble.fill",
      value: counts.waiting,
      color: colors.orange,
    },
    { icon: "circle.dotted", value: counts.working, color: colors.green },
    { icon: "circle.fill", value: counts.done, color: colors.tint },
  ]
  return (
    <View style={styles.counts}>
      {parts
        .filter((part) => part.value > 0)
        .map((part) => (
          <View key={part.icon} style={styles.count}>
            <SymbolView
              name={part.icon as never}
              size={10}
              tintColor={part.color as never}
            />
            <Text style={styles.countText}>{part.value}</Text>
          </View>
        ))}
    </View>
  )
}

/** A project in the split view: tap opens its newest agent. */
function ProjectRow({
  project,
  first,
  last,
}: {
  project: string
  first: boolean
  last: boolean
}) {
  const { data } = useAgents()
  const agents = sortAgents(data.indexes[project]?.agents ?? [])
  const newest = agents[0]
  return (
    <Pressable
      onPress={() =>
        newest
          ? router.push({
              pathname: "/agent/[id]",
              params: { id: newest.path, title: agentTitle(newest) },
            })
          : router.push({ pathname: "/new-agent", params: { project } })
      }
      style={({ pressed }) => [
        styles.projectRow,
        first && styles.first,
        last && styles.last,
        pressed && styles.pressed,
      ]}
    >
      <SymbolView name="folder" size={20} tintColor={colors.tint} />
      <View style={[styles.projectBody, !last && styles.separator]}>
        <Text style={styles.projectTitle} numberOfLines={1}>
          {projectName(project)}
        </Text>
        <Counts counts={statusCounts(agents)} />
        <Text style={styles.sectionCount}>{agents.length}</Text>
        <SymbolView
          name="chevron.right"
          size={13}
          weight="semibold"
          tintColor={colors.tertiaryLabel}
        />
      </View>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  list: { flex: 1, backgroundColor: colors.groupedBackground },
  sidebar: { flex: 1, backgroundColor: colors.groupedBackground },
  sidebarHeader: {
    paddingHorizontal: 16,
    paddingBottom: 8,
    gap: 6,
    backgroundColor: colors.groupedBackground,
  },
  sidebarButtons: { flexDirection: "row", alignItems: "center", gap: 4 },
  sidebarButton: {
    width: 40,
    height: 40,
    alignItems: "center",
    justifyContent: "center",
  },
  sidebarTitle: { ...type.largeTitle, color: colors.label },
  searchField: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    height: 38,
    borderRadius: 19,
    backgroundColor: colors.fill,
  },
  searchInput: { ...type.body, color: colors.label, flex: 1 },
  banner: {
    ...type.footnote,
    color: colors.secondaryLabel,
    textAlign: "center",
    marginTop: 8,
  },
  filterBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginHorizontal: 16,
    marginTop: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 20,
    backgroundColor: colors.secondaryGroupedBackground,
  },
  filterText: { ...type.subheadline, color: colors.label, flex: 1 },
  searchMessages: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginHorizontal: 16,
    marginTop: 8,
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderRadius: 26,
    backgroundColor: colors.secondaryGroupedBackground,
  },
  searchMessagesText: { ...type.body, color: colors.tint, flex: 1 },
  sectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    marginTop: 18,
    marginBottom: 6,
    marginLeft: 20,
    marginRight: 18,
  },
  sectionTitleButton: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: 32,
  },
  sectionTitle: { ...type.headline, color: colors.label, flexShrink: 1 },
  sectionCount: { ...type.subheadline, color: colors.secondaryLabel },
  sectionMenu: { padding: 4 },
  counts: { flexDirection: "row", gap: 8, marginLeft: 2 },
  count: { flexDirection: "row", alignItems: "center", gap: 3 },
  countText: { ...type.footnote, color: colors.secondaryLabel },
  more: { marginHorizontal: 16, paddingVertical: 10, paddingHorizontal: 20 },
  moreText: { ...type.subheadline, color: colors.tint },
  projectRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    marginHorizontal: 16,
    paddingLeft: 18,
    backgroundColor: colors.secondaryGroupedBackground,
  },
  projectBody: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minHeight: 52,
    paddingRight: 16,
  },
  projectTitle: { ...type.body, color: colors.label, flex: 1 },
  first: { borderTopLeftRadius: 26, borderTopRightRadius: 26 },
  last: { borderBottomLeftRadius: 26, borderBottomRightRadius: 26 },
  pressed: { backgroundColor: colors.fill },
  separator: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.separator,
  },
  empty: {
    alignItems: "center",
    marginTop: 120,
    gap: 8,
    paddingHorizontal: 40,
  },
  emptyTitle: { ...type.title3, color: colors.label, marginTop: 8 },
  emptyText: {
    ...type.subheadline,
    color: colors.secondaryLabel,
    textAlign: "center",
  },
  emptyAction: { ...type.body, color: colors.tint, marginTop: 8 },
})
