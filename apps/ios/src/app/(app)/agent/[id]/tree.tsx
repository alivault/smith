/**
 * The conversation tree: every message of every branch. The current branch
 * is marked; tap an earlier point to continue from there (the message goes
 * into the composer to edit). Touch and hold a message to label it, as a
 * bookmark; the label shows in the tree.
 */
import * as Haptics from "@/lib/haptics"
import { router, useLocalSearchParams } from "expo-router"
import { SymbolView } from "expo-symbols"
import { useEffect, useMemo, useState } from "react"
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native"

import { agentApi, type TreeNode } from "@/lib/agent-api"
import { plainText } from "@/lib/format"
import { agentContext, useServer } from "@/lib/server"
import { ContextMenuRow } from "@/ui/menu"
import { colors, type } from "@/ui/theme"

type Row = {
  id: string
  depth: number
  role: string
  text: string
  label?: string
  onPath: boolean
  leaf: boolean
}

/** Depth grows only where a message has more than one child (a branch). */
function flatten(nodes: TreeNode[], leafId: string | null | undefined): Row[] {
  const children = new Map<string, TreeNode[]>()
  const byId = new Map<string, TreeNode>()
  const roots: TreeNode[] = []
  for (const node of nodes) {
    byId.set(node.entry.id, node)
    const parent = node.entry.parentId
    if (parent && byId.has(parent)) {
      const list = children.get(parent) ?? []
      list.push(node)
      children.set(parent, list)
    } else roots.push(node)
  }
  const path = new Set<string>()
  let cursor = leafId ? byId.get(leafId) : undefined
  while (cursor) {
    path.add(cursor.entry.id)
    cursor = cursor.entry.parentId ? byId.get(cursor.entry.parentId) : undefined
  }
  const rows: Row[] = []
  const stack: Array<[TreeNode, number]> = roots
    .map((node) => [node, 0] as [TreeNode, number])
    .reverse()
  while (stack.length) {
    const [node, depth] = stack.pop()!
    const entry = node.entry
    const role = entry.message?.role ?? entry.type
    const kids = children.get(entry.id) ?? []
    if (role !== "toolResult") {
      const tools = entry.message?.toolCalls
        ?.map((call) => call.name)
        .filter(Boolean)
      const text =
        entry.message?.text?.trim() ||
        (tools?.length ? `Used ${tools.join(", ")}` : "") ||
        entry.summary ||
        entry.text ||
        entry.type
      rows.push({
        id: entry.id,
        depth,
        role,
        text: plainText(text).slice(0, 200),
        label: node.label || entry.label || undefined,
        onPath: path.has(entry.id),
        leaf: entry.id === leafId,
      })
    }
    const childDepth = kids.length > 1 ? depth + 1 : depth
    for (let index = kids.length - 1; index >= 0; index -= 1)
      stack.push([kids[index]!, childDepth])
  }
  return rows
}

export default function TreeScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { server, installId } = useServer()
  const api = useMemo(
    () => agentApi(server, agentContext(installId, String(id)), String(id)),
    [server, installId, id]
  )
  const [rows, setRows] = useState<Row[]>()
  const window = useWindowDimensions()

  useEffect(() => {
    api
      .tree()
      .then((result) => setRows(flatten(result.nodes ?? [], result.leafId)))
      .catch((reason: unknown) => {
        Alert.alert("Could not load the tree", String(reason))
        setRows([])
      })
  }, [api])

  const go = (row: Row) =>
    Alert.alert(
      "Continue from here?",
      "The agent goes back to this point. Later messages stay in the tree.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Go",
          onPress: () =>
            void api
              .navigate(row.id)
              .then(() => {
                void Haptics.notificationAsync(
                  Haptics.NotificationFeedbackType.Success
                )
                router.back()
              })
              .catch((reason: unknown) =>
                Alert.alert(
                  "Could not go there",
                  reason instanceof Error ? reason.message : String(reason)
                )
              ),
        },
      ]
    )

  const setLabel = (row: Row, label?: string) =>
    void api
      .setTreeLabel(row.id, label?.trim() || undefined)
      .then((result) => {
        void Haptics.selectionAsync()
        setRows(flatten(result.nodes ?? [], result.leafId))
      })
      .catch((reason: unknown) =>
        Alert.alert(
          "Could not change the label",
          reason instanceof Error ? reason.message : String(reason)
        )
      )

  const editLabel = (row: Row) =>
    Alert.prompt(
      row.label ? "Change Label" : "Add Label",
      "A label marks this point in the tree.",
      [
        { text: "Cancel", style: "cancel" },
        { text: "Save", onPress: (value?: string) => setLabel(row, value) },
      ],
      "plain-text",
      row.label ?? ""
    )

  if (!rows) return <ActivityIndicator style={{ marginTop: 80 }} />

  return (
    <FlatList
      contentInsetAdjustmentBehavior="automatic"
      style={styles.screen}
      data={rows}
      keyExtractor={(row) => row.id}
      initialScrollIndex={Math.max(
        0,
        rows.findIndex((row) => row.leaf)
      )}
      getItemLayout={(_, index) => ({ length: 64, offset: 64 * index, index })}
      renderItem={({ item }) => (
        <ContextMenuRow
          width={window.width}
          items={[
            {
              title: "Continue From Here",
              icon: "arrow.uturn.backward",
              hidden: item.leaf,
              onPress: () => go(item),
            },
            {
              title: item.label ? "Change Label…" : "Add Label…",
              icon: "bookmark",
              onPress: () => editLabel(item),
            },
            {
              title: "Remove Label",
              icon: "bookmark.slash",
              destructive: true,
              hidden: !item.label,
              onPress: () => setLabel(item),
            },
          ]}
        >
          <Pressable
            onPress={() => go(item)}
            style={({ pressed }) => [
              styles.row,
              { paddingLeft: 16 + Math.min(item.depth, 6) * 14 },
              pressed && styles.pressed,
            ]}
            accessibilityRole="button"
            accessibilityLabel={`${item.label ? `${item.label}, ` : ""}${item.text}`}
            accessibilityHint="Continue from here. Touch and hold for labels."
          >
            <SymbolView
              name={
                item.leaf
                  ? "smallcircle.filled.circle.fill"
                  : item.role === "user"
                    ? "person.crop.circle"
                    : item.role === "assistant"
                      ? "sparkle"
                      : "circle.dotted"
              }
              size={16}
              tintColor={item.onPath ? colors.tint : colors.tertiaryLabel}
            />
            <View style={styles.body}>
              {item.label ? (
                <View style={styles.label}>
                  <SymbolView
                    name="bookmark.fill"
                    size={11}
                    tintColor={colors.orange}
                  />
                  <Text style={styles.labelText} numberOfLines={1}>
                    {item.label}
                  </Text>
                </View>
              ) : null}
              <Text
                style={[styles.text, !item.onPath && styles.offPath]}
                numberOfLines={item.label ? 1 : 2}
              >
                {item.text}
              </Text>
            </View>
          </Pressable>
        </ContextMenuRow>
      )}
      ListEmptyComponent={<Text style={styles.empty}>No messages yet.</Text>}
    />
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  row: {
    height: 64,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingRight: 16,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.separator,
  },
  pressed: { backgroundColor: colors.fill },
  body: { flex: 1, gap: 2 },
  label: { flexDirection: "row", alignItems: "center", gap: 4 },
  labelText: {
    ...type.caption,
    fontWeight: "600",
    color: colors.orange,
    flexShrink: 1,
  },
  text: { ...type.subheadline, color: colors.label },
  offPath: { color: colors.secondaryLabel },
  empty: {
    ...type.footnote,
    color: colors.secondaryLabel,
    textAlign: "center",
    marginTop: 32,
  },
})
