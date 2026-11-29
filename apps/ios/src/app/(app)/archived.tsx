/**
 * The archived agents (`/api/agents/archived`), newest archive first. Tap
 * an agent to restore it or to read it; swipe to restore.
 */
import * as Haptics from "@/lib/haptics"
import { router, Stack } from "expo-router"
import { SymbolView } from "expo-symbols"
import { useCallback, useEffect, useMemo, useState } from "react"
import {
  ActionSheetIOS,
  ActivityIndicator,
  Alert,
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from "react-native"
import ReanimatedSwipeable from "react-native-gesture-handler/ReanimatedSwipeable"

import { apiGet, apiPost } from "@/lib/api"
import { agentTitle, projectName, relativeTime } from "@/lib/format"
import { useServer } from "@/lib/server"
import type { AgentSummary } from "@/lib/types"
import { useAgents } from "@/lib/use-agents"
import { colors, type } from "@/ui/theme"

type ArchivedAgent = AgentSummary & { project?: string; archivedAt?: string }

export default function ArchivedScreen() {
  const { server } = useServer()
  const { actions } = useAgents()
  const [agents, setAgents] = useState<ArchivedAgent[]>()
  const [query, setQuery] = useState("")
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string>()

  const load = useCallback(async () => {
    try {
      const result = await apiGet<{ agents: ArchivedAgent[] }>(
        server,
        "/api/agents/archived"
      )
      setAgents(result.agents)
      setError(undefined)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
      setAgents((current) => current ?? [])
    }
  }, [server])

  useEffect(() => {
    void load()
  }, [load])

  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase()
    if (!needle || !agents) return agents
    return agents.filter(
      (agent) =>
        agentTitle(agent).toLowerCase().includes(needle) ||
        (agent.project ?? "").toLowerCase().includes(needle)
    )
  }, [agents, query])

  const restore = async (agent: ArchivedAgent, open = false) => {
    try {
      const result = await apiPost<{ path: string; project?: string }>(
        server,
        "/api/agent/restore",
        { path: agent.path }
      )
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
      if (result.project) void actions.ensureProject(result.project)
      setAgents((current) => current?.filter((entry) => entry.id !== agent.id))
      if (open)
        router.push({
          pathname: "/agent/[id]",
          params: { id: result.path, title: agentTitle(agent) },
        })
    } catch (reason) {
      Alert.alert(
        "Could not restore",
        reason instanceof Error ? reason.message : String(reason)
      )
    }
  }

  const choose = (agent: ArchivedAgent) => {
    ActionSheetIOS.showActionSheetWithOptions(
      {
        title: agentTitle(agent),
        options: ["Restore", "Restore and Open", "Read", "Cancel"],
        cancelButtonIndex: 3,
      },
      (index) => {
        if (index === 0) void restore(agent)
        if (index === 1) void restore(agent, true)
        if (index === 2)
          router.push({
            pathname: "/agent/[id]",
            params: { id: agent.path, title: agentTitle(agent) },
          })
      }
    )
  }

  return (
    <>
      <Stack.SearchBar
        autoCapitalize="none"
        placeholder="Search"
        onChangeText={(event) => setQuery(event.nativeEvent.text)}
        onCancelButtonPress={() => setQuery("")}
      />
      <FlatList
        style={styles.list}
        contentInsetAdjustmentBehavior="automatic"
        data={shown ?? []}
        keyExtractor={(agent) => agent.id}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={async () => {
              setRefreshing(true)
              await load()
              setRefreshing(false)
            }}
          />
        }
        renderItem={({ item, index }) => {
          const last = index === (shown?.length ?? 0) - 1
          return (
            <ReanimatedSwipeable
              friction={1.6}
              overshootRight={false}
              containerStyle={[
                styles.container,
                index === 0 && styles.first,
                last && styles.last,
              ]}
              renderRightActions={() => (
                <Pressable
                  style={styles.restoreButton}
                  onPress={() => void restore(item)}
                  accessibilityLabel="Restore"
                >
                  <SymbolView
                    name="arrow.uturn.backward"
                    size={20}
                    tintColor="white"
                  />
                  <Text style={styles.restoreText}>Restore</Text>
                </Pressable>
              )}
            >
              <Pressable
                onPress={() => choose(item)}
                style={({ pressed }) => [styles.row, pressed && styles.pressed]}
                accessibilityHint="Opens the restore actions"
              >
                <SymbolView
                  name="archivebox"
                  size={18}
                  tintColor={colors.secondaryLabel}
                  style={styles.icon}
                />
                <View style={[styles.body, !last && styles.separator]}>
                  <View style={styles.top}>
                    <Text style={styles.title} numberOfLines={1}>
                      {agentTitle(item)}
                    </Text>
                    <Text style={styles.time}>
                      {relativeTime(item.archivedAt ?? item.modified)}
                    </Text>
                  </View>
                  <Text style={styles.detail} numberOfLines={1}>
                    {[
                      item.project ? projectName(item.project) : "",
                      item.worktreeBranch ? `⎇ ${item.worktreeBranch}` : "",
                      item.jobs?.length ? "Job still runs" : "",
                    ]
                      .filter(Boolean)
                      .join("  ·  ")}
                  </Text>
                </View>
              </Pressable>
            </ReanimatedSwipeable>
          )
        }}
        ListHeaderComponent={
          error ? (
            <Text style={styles.error}>{error}</Text>
          ) : (
            <View style={{ height: 12 }} />
          )
        }
        ListEmptyComponent={
          agents === undefined ? (
            <ActivityIndicator style={styles.empty} />
          ) : (
            <View style={styles.empty}>
              <SymbolView
                name="archivebox"
                size={44}
                tintColor={colors.secondaryLabel}
              />
              <Text style={styles.emptyText}>
                {query
                  ? `No archived agent has “${query}”.`
                  : "No archived agents."}
              </Text>
            </View>
          )
        }
        ListFooterComponent={<View style={{ height: 24 }} />}
      />
    </>
  )
}

const styles = StyleSheet.create({
  list: { flex: 1, backgroundColor: colors.groupedBackground },
  container: {
    marginHorizontal: 16,
    backgroundColor: colors.secondaryGroupedBackground,
    overflow: "hidden",
  },
  first: { borderTopLeftRadius: 26, borderTopRightRadius: 26 },
  last: { borderBottomLeftRadius: 26, borderBottomRightRadius: 26 },
  row: {
    flexDirection: "row",
    paddingLeft: 18,
    backgroundColor: colors.secondaryGroupedBackground,
  },
  pressed: { backgroundColor: colors.fill },
  icon: { marginTop: 15, marginRight: 12 },
  body: { flex: 1, paddingVertical: 12, paddingRight: 16, gap: 2 },
  separator: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.separator,
  },
  top: { flexDirection: "row", alignItems: "center", gap: 8 },
  title: { ...type.body, fontWeight: "600", color: colors.label, flex: 1 },
  time: { ...type.subheadline, color: colors.secondaryLabel },
  detail: { ...type.footnote, color: colors.secondaryLabel },
  restoreButton: {
    width: 84,
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    backgroundColor: colors.green,
  },
  restoreText: { ...type.caption, color: "white", fontWeight: "600" },
  error: {
    ...type.footnote,
    color: colors.red,
    marginHorizontal: 20,
    marginVertical: 12,
  },
  empty: {
    alignItems: "center",
    marginTop: 120,
    gap: 12,
    paddingHorizontal: 40,
  },
  emptyText: {
    ...type.subheadline,
    color: colors.secondaryLabel,
    textAlign: "center",
  },
})
