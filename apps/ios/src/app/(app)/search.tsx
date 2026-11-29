/**
 * Search the messages of all agents (`/api/machine/agent/search`, the
 * server's full-text index), like the web's message search. The results
 * group the hits by agent; a tap opens the agent.
 */
import { router, Stack, useLocalSearchParams } from "expo-router"
import { SymbolView, type SFSymbol } from "expo-symbols"
import { useEffect, useRef, useState } from "react"
import {
  ActivityIndicator,
  Pressable,
  SectionList,
  StyleSheet,
  Text,
  View,
} from "react-native"
import type { SearchBarCommands } from "react-native-screens"

import { apiGet } from "@/lib/api"
import { projectName, relativeTime } from "@/lib/format"
import { useServer } from "@/lib/server"
import { colors, type } from "@/ui/theme"

type Hit = { entryId: number; kind: string; ts: number; snippet: string }
type Result = {
  agentId: string
  title: string
  cwd?: string
  lastMessageAt?: string
  hits: Hit[]
}

const KIND_ICONS: Record<string, SFSymbol> = {
  user: "person.crop.circle",
  assistant: "sparkle",
  tool: "terminal",
}

export default function SearchScreen() {
  const params = useLocalSearchParams<{ q?: string }>()
  const { server } = useServer()
  const [query, setQuery] = useState(params.q ?? "")
  const [results, setResults] = useState<Result[]>()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string>()
  const searchBar = useRef<SearchBarCommands>(null)

  // Show the query from the agent list in the search bar.
  useEffect(() => {
    if (!params.q) return
    const timer = setTimeout(
      () => searchBar.current?.setText(params.q ?? ""),
      300
    )
    return () => clearTimeout(timer)
  }, [params.q])

  useEffect(() => {
    const text = query.trim()
    if (!text) {
      setResults(undefined)
      return
    }
    setLoading(true)
    let cancelled = false
    const timer = setTimeout(() => {
      apiGet<{ agents: Result[] }>(server, "/api/machine/agent/search", {
        q: text,
        limit: "30",
      })
        .then((result) => {
          if (cancelled) return
          setResults(result.agents)
          setError(undefined)
        })
        .catch((reason: unknown) => {
          if (!cancelled)
            setError(reason instanceof Error ? reason.message : String(reason))
        })
        .finally(() => {
          if (!cancelled) setLoading(false)
        })
    }, 250)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [query, server])

  const open = (result: Result) =>
    router.push({
      pathname: "/agent/[id]",
      params: { id: `smith:${result.agentId}`, title: result.title },
    })

  const sections = (results ?? []).map((result) => ({
    result,
    data: result.hits.slice(0, 3),
  }))

  return (
    <>
      <Stack.SearchBar
        autoCapitalize="none"
        ref={searchBar}
        placeholder="Search messages"
        autoFocus={!params.q}
        onChangeText={(event) => setQuery(event.nativeEvent.text)}
        onCancelButtonPress={() => router.back()}
        hideNavigationBar={false}
      />
      <SectionList
        style={styles.list}
        contentInsetAdjustmentBehavior="automatic"
        keyboardDismissMode="on-drag"
        sections={sections}
        stickySectionHeadersEnabled={false}
        keyExtractor={(hit) => String(hit.entryId)}
        renderSectionHeader={({ section }) => (
          <Pressable onPress={() => open(section.result)} style={styles.header}>
            <Text style={styles.headerTitle} numberOfLines={1}>
              {section.result.title}
            </Text>
            <Text style={styles.headerDetail}>
              {[
                section.result.cwd ? projectName(section.result.cwd) : "",
                relativeTime(section.result.lastMessageAt),
              ]
                .filter(Boolean)
                .join(" · ")}
            </Text>
          </Pressable>
        )}
        renderItem={({ item, index, section }) => (
          <Pressable
            onPress={() => open(section.result)}
            style={({ pressed }) => [
              styles.row,
              index === 0 && styles.first,
              index === section.data.length - 1 && styles.last,
              pressed && styles.pressed,
            ]}
          >
            <SymbolView
              name={KIND_ICONS[item.kind] ?? "text.bubble"}
              size={16}
              tintColor={colors.secondaryLabel}
              style={styles.icon}
            />
            <View
              style={[
                styles.rowBody,
                index < section.data.length - 1 && styles.separator,
              ]}
            >
              <Snippet text={item.snippet} />
            </View>
          </Pressable>
        )}
        ListHeaderComponent={
          error ? <Text style={styles.message}>{error}</Text> : null
        }
        ListEmptyComponent={
          loading ? (
            <ActivityIndicator style={styles.empty} />
          ) : (
            <View style={styles.empty}>
              <SymbolView
                name="text.magnifyingglass"
                size={44}
                tintColor={colors.secondaryLabel}
              />
              <Text style={styles.emptyText}>
                {query.trim()
                  ? `No message has “${query.trim()}”.`
                  : "Search the messages of all agents."}
              </Text>
            </View>
          )
        }
        ListFooterComponent={<View style={{ height: 24 }} />}
      />
    </>
  )
}

/** The text around a hit; the match is between U+E000 and U+E001. */
function Snippet({ text }: { text: string }) {
  const parts = text
    .replace(/\s+/g, " ")
    .trim()
    .split(/(\uE000[^\uE001]*\uE001)/)
  return (
    <Text style={styles.snippet} numberOfLines={3}>
      {parts.map((part, index) =>
        part.startsWith("\uE000") ? (
          <Text key={index} style={styles.match}>
            {part.slice(1, -1)}
          </Text>
        ) : (
          part
        )
      )}
    </Text>
  )
}

const styles = StyleSheet.create({
  list: { flex: 1, backgroundColor: colors.groupedBackground },
  header: { marginTop: 18, marginBottom: 6, marginHorizontal: 20 },
  headerTitle: { ...type.headline, color: colors.label },
  headerDetail: { ...type.footnote, color: colors.secondaryLabel },
  row: {
    flexDirection: "row",
    marginHorizontal: 16,
    paddingLeft: 16,
    backgroundColor: colors.secondaryGroupedBackground,
  },
  first: { borderTopLeftRadius: 22, borderTopRightRadius: 22 },
  last: { borderBottomLeftRadius: 22, borderBottomRightRadius: 22 },
  pressed: { backgroundColor: colors.fill },
  icon: { marginTop: 14, marginRight: 12 },
  rowBody: { flex: 1, paddingVertical: 12, paddingRight: 16 },
  separator: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.separator,
  },
  snippet: { ...type.subheadline, color: colors.label },
  match: { fontWeight: "700", color: colors.tint },
  message: {
    ...type.footnote,
    color: colors.red,
    marginHorizontal: 20,
    marginTop: 12,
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
