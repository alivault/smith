import { router, Stack } from "expo-router"
import { SymbolView } from "expo-symbols"
import { useEffect, useMemo, useState } from "react"
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  SectionList,
  StyleSheet,
  Text,
  View,
} from "react-native"

import {
  agentActivity,
  agentTitle,
  plainText,
  projectName,
  relativeTime,
  shortPath,
} from "@/lib/format"
import type { AgentSummary } from "@/lib/types"
import { useAgents } from "@/lib/use-agents"
import { colors, type } from "@/ui/theme"

type Section = { project: string; title: string; data: AgentSummary[] }

/** Re-render every 30 s so relative times stay true. */
function useNow() {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(timer)
  }, [])
  return now
}

export default function AgentsScreen() {
  const { data, loading, error, connected, refresh } = useAgents()
  const [query, setQuery] = useState("")
  const [refreshing, setRefreshing] = useState(false)
  const now = useNow()

  const sections = useMemo<Section[]>(() => {
    const needle = query.trim().toLowerCase()
    return data.projects
      .map((project) => {
        const agents = data.indexes[project]?.agents ?? []
        return {
          project,
          title: projectName(project),
          data: needle
            ? agents.filter((agent) =>
                agentTitle(agent).toLowerCase().includes(needle)
              )
            : agents,
        }
      })
      .filter((section) => section.data.length > 0)
  }, [data, query])

  const onRefresh = async () => {
    setRefreshing(true)
    await refresh()
    setRefreshing(false)
  }

  return (
    <>
      <Stack.SearchBar
        placeholder="Search"
        onChangeText={(event) => setQuery(event.nativeEvent.text)}
        onCancelButtonPress={() => setQuery("")}
      />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button
          icon="server.rack"
          accessibilityLabel="Server"
          onPress={() => router.push("/connect")}
        />
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button
          icon="square.and.pencil"
          accessibilityLabel="New Agent"
          onPress={() => router.push("/new-agent")}
        />
      </Stack.Toolbar>
      <SectionList
        style={styles.list}
        contentInsetAdjustmentBehavior="automatic"
        sections={sections}
        keyExtractor={(agent) => agent.id}
        stickySectionHeadersEnabled={false}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
        }
        renderSectionHeader={({ section }) => (
          <Text style={styles.sectionHeader} numberOfLines={1}>
            {section.title}
          </Text>
        )}
        renderItem={({ item, index, section }) => (
          <AgentRow
            agent={item}
            now={now}
            first={index === 0}
            last={index === section.data.length - 1}
          />
        )}
        ListHeaderComponent={
          !connected && !loading ? (
            <Text style={styles.banner}>{error ?? "Connecting to Smith…"}</Text>
          ) : undefined
        }
        ListEmptyComponent={
          loading ? (
            <ActivityIndicator style={styles.empty} />
          ) : (
            <View style={styles.empty}>
              <SymbolView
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
                  : "Start an agent in a project on your Mac."}
              </Text>
              {query ? null : (
                <Pressable onPress={() => router.push("/new-agent")}>
                  <Text style={styles.emptyAction}>New Agent</Text>
                </Pressable>
              )}
            </View>
          )
        }
        ListFooterComponent={<View style={{ height: 24 }} />}
      />
    </>
  )
}

function AgentRow({
  agent,
  now,
  first,
  last,
}: {
  agent: AgentSummary
  now: number
  first: boolean
  last: boolean
}) {
  const title = agentTitle(agent)
  const state = agent.streaming
    ? "Working"
    : agent.needsInput
      ? "Needs input"
      : agent.unread
        ? "Unread"
        : undefined
  return (
    <Pressable
      onPress={() =>
        router.push({
          pathname: "/agent/[id]",
          params: { id: agent.path, title },
        })
      }
      style={({ pressed }) => [
        styles.row,
        first && styles.rowFirst,
        last && styles.rowLast,
        pressed && styles.rowPressed,
      ]}
      accessibilityRole="button"
      accessibilityLabel={`${title}${state ? `, ${state}` : ""}`}
    >
      <View style={styles.status}>
        {agent.streaming ? (
          <ActivityIndicator size="small" />
        ) : agent.needsInput ? (
          <View style={[styles.dot, { backgroundColor: colors.orange }]} />
        ) : agent.unread ? (
          <View style={[styles.dot, { backgroundColor: colors.tint }]} />
        ) : null}
      </View>
      <View style={[styles.rowBody, !last && styles.rowSeparator]}>
        <View style={styles.rowTop}>
          <Text style={styles.title} numberOfLines={1}>
            {title}
          </Text>
          <Text style={styles.time}>
            {agent.streaming
              ? "Working"
              : relativeTime(agentActivity(agent), now)}
          </Text>
          <SymbolView
            name="chevron.right"
            size={13}
            weight="semibold"
            tintColor={colors.tertiaryLabel}
          />
        </View>
        {agent.lastMessagePreview || agent.worktreeBranch ? (
          <Text style={styles.preview} numberOfLines={2}>
            {agent.worktreeBranch ? `⎇ ${agent.worktreeBranch}  ` : ""}
            {agent.lastMessagePreview
              ? plainText(agent.lastMessagePreview)
              : agent.cwd
                ? shortPath(agent.cwd)
                : ""}
          </Text>
        ) : null}
      </View>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  list: { flex: 1, backgroundColor: colors.groupedBackground },
  banner: {
    ...type.footnote,
    color: colors.secondaryLabel,
    textAlign: "center",
    marginTop: 8,
  },
  sectionHeader: {
    ...type.headline,
    color: colors.label,
    marginTop: 22,
    marginBottom: 8,
    marginHorizontal: 20,
  },
  row: {
    flexDirection: "row",
    backgroundColor: colors.secondaryGroupedBackground,
    marginHorizontal: 16,
    paddingLeft: 6,
  },
  rowFirst: { borderTopLeftRadius: 26, borderTopRightRadius: 26 },
  rowLast: { borderBottomLeftRadius: 26, borderBottomRightRadius: 26 },
  rowPressed: { backgroundColor: colors.fill },
  status: { width: 28, alignItems: "center", paddingTop: 15 },
  dot: { width: 10, height: 10, borderRadius: 5, marginTop: 2 },
  rowBody: { flex: 1, paddingVertical: 12, paddingRight: 16, gap: 2 },
  rowSeparator: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.separator,
  },
  rowTop: { flexDirection: "row", alignItems: "center", gap: 6 },
  title: { ...type.body, fontWeight: "600", color: colors.label, flex: 1 },
  time: { ...type.subheadline, color: colors.secondaryLabel },
  preview: { ...type.subheadline, color: colors.secondaryLabel },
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
