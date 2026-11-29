/**
 * The agent's project files (the web's Files tab): one folder per screen,
 * folders first, and a search over all paths. A file opens in the viewer.
 */
import { router, Stack, useLocalSearchParams } from "expo-router"
import type { SFSymbol } from "expo-symbols"
import { useMemo, useState } from "react"
import {
  ActivityIndicator,
  FlatList,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from "react-native"

import { projectName } from "@/lib/format"
import { useLoad, useWorkspace, splitPath } from "@/lib/workspace"
import { GroupListRow, GroupRow } from "@/ui/grouped"
import { colors, type } from "@/ui/theme"

type Entry = { name: string; path: string; folder: boolean; count?: number }

/** The tree of a folder, by cwd: folders of the same project share it. */
const trees = new Map<string, string[]>()

function iconOf(name: string): SFSymbol {
  const extension = name.split(".").pop()?.toLowerCase() ?? ""
  if (/^(png|jpe?g|gif|webp|svg|ico|heic|avif)$/.test(extension)) return "photo"
  if (/^(md|mdx|txt|rst)$/.test(extension)) return "doc.text"
  if (/^(json|ya?ml|toml|ini|lock)$/.test(extension)) return "gearshape"
  if (/^(sh|bash|zsh|fish)$/.test(extension)) return "terminal"
  return "doc.plaintext"
}

/** The folders and files right inside `dir`. */
function entriesIn(paths: string[], dir: string): Entry[] {
  const prefix = dir ? `${dir}/` : ""
  const folders = new Map<string, number>()
  const files: Entry[] = []
  for (const path of paths) {
    if (!path.startsWith(prefix)) continue
    const rest = path.slice(prefix.length)
    const slash = rest.indexOf("/")
    if (slash < 0) {
      if (rest) files.push({ name: rest, path, folder: false })
    } else {
      const name = rest.slice(0, slash)
      folders.set(name, (folders.get(name) ?? 0) + 1)
    }
  }
  const byName = (a: Entry, b: Entry) =>
    a.name.localeCompare(b.name, undefined, { sensitivity: "base" })
  const folderEntries: Entry[] = [...folders].map(([name, count]) => ({
    name,
    path: `${prefix}${name}`,
    folder: true,
    count,
  }))
  return [...folderEntries.sort(byName), ...files.sort(byName)]
}

/** Paths that match a query: each word in order, case-insensitive. */
function search(paths: string[], query: string) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return []
  const scored: Array<{ path: string; score: number }> = []
  for (const path of paths) {
    const lower = path.toLowerCase()
    if (!words.every((word) => lower.includes(word))) continue
    const name = lower.split("/").pop() ?? lower
    const score =
      (words.every((word) => name.includes(word)) ? 0 : 1000) + path.length
    scored.push({ path, score })
  }
  return scored
    .sort((a, b) => a.score - b.score)
    .slice(0, 200)
    .map((entry) => entry.path)
}

export default function FilesScreen() {
  const params = useLocalSearchParams<{ dir?: string }>()
  const dir = params.dir ?? ""
  const { agentPath, cwd, api } = useWorkspace()
  const [query, setQuery] = useState("")
  const [refreshing, setRefreshing] = useState(false)
  const tree = useLoad(async () => {
    const cached = trees.get(cwd)
    if (cached) return cached
    const result = await api.tree()
    trees.set(cwd, result.paths)
    return result.paths
  }, [cwd, api])

  const entries = useMemo(
    () => (tree.data ? entriesIn(tree.data, dir) : []),
    [tree.data, dir]
  )
  const results = useMemo(
    () => (tree.data && query ? search(tree.data, query) : undefined),
    [tree.data, query]
  )

  const open = (path: string) =>
    router.push({
      pathname: "/agent/[id]/file",
      params: { id: agentPath, cwd, path },
    })
  const openFolder = (path: string) =>
    router.push({
      pathname: "/agent/[id]/files",
      params: { id: agentPath, cwd, dir: path },
    })

  const title = dir ? (dir.split("/").pop() ?? dir) : projectName(cwd)

  return (
    <>
      <Stack.Screen options={{ title }} />
      <Stack.SearchBar
        autoCapitalize="none"
        placeholder="Search Files"
        onChangeText={(event) => setQuery(event.nativeEvent.text)}
        onCancelButtonPress={() => setQuery("")}
      />
      {!tree.data ? (
        <View style={styles.center}>
          {tree.error ? (
            <Text style={styles.error}>{tree.error}</Text>
          ) : (
            <ActivityIndicator />
          )}
        </View>
      ) : results ? (
        <FlatList
          style={styles.list}
          contentInsetAdjustmentBehavior="automatic"
          keyboardDismissMode="on-drag"
          data={results}
          keyExtractor={(path) => path}
          ListEmptyComponent={
            <Text style={styles.empty}>No files match “{query}”.</Text>
          }
          renderItem={({ item, index }) => {
            const { name, folder } = splitPath(item)
            return (
              <GroupListRow
                first={index === 0}
                last={index === results.length - 1}
              >
                <GroupRow
                  icon={iconOf(name)}
                  title={name}
                  {...(folder ? { subtitle: folder } : {})}
                  subtitleLines={1}
                  onPress={() => open(item)}
                />
              </GroupListRow>
            )
          }}
        />
      ) : (
        <FlatList
          style={styles.list}
          contentInsetAdjustmentBehavior="automatic"
          data={entries}
          keyExtractor={(entry) => entry.path}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => {
                setRefreshing(true)
                trees.delete(cwd)
                tree.reload()
                setTimeout(() => setRefreshing(false), 400)
              }}
            />
          }
          ListEmptyComponent={
            <Text style={styles.empty}>This folder is empty.</Text>
          }
          ListFooterComponent={
            !dir && tree.data ? (
              <Text style={styles.footer}>
                {tree.data.length} files. Files that git ignores are not listed.
              </Text>
            ) : null
          }
          renderItem={({ item, index }) => (
            <GroupListRow
              first={index === 0}
              last={index === entries.length - 1}
            >
              <GroupRow
                icon={item.folder ? "folder.fill" : iconOf(item.name)}
                {...(item.folder ? { iconColor: colors.tint } : {})}
                title={item.name}
                {...(item.folder ? { detail: String(item.count) } : {})}
                chevron={item.folder}
                onPress={() =>
                  item.folder ? openFolder(item.path) : open(item.path)
                }
              />
            </GroupListRow>
          )}
        />
      )}
    </>
  )
}

const styles = StyleSheet.create({
  list: { flex: 1, backgroundColor: colors.groupedBackground },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.groupedBackground,
  },
  empty: {
    ...type.subheadline,
    color: colors.secondaryLabel,
    textAlign: "center",
    marginTop: 48,
  },
  footer: {
    ...type.footnote,
    color: colors.secondaryLabel,
    marginHorizontal: 32,
    marginTop: 8,
    marginBottom: 40,
  },
  error: { ...type.footnote, color: colors.red, marginHorizontal: 32 },
})
