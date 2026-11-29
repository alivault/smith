/**
 * Git views: the status badge of a changed file, and a unified diff with
 * line numbers and added and removed lines in color.
 */
import { useMemo } from "react"
import {
  FlatList,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type ColorValue,
} from "react-native"

import { fileState } from "@/lib/workspace"

import { colors, type } from "./theme"

const KIND_COLORS: Record<string, ColorValue> = {
  modified: colors.orange,
  added: colors.green,
  untracked: colors.green,
  deleted: colors.red,
  renamed: colors.indigo,
  conflict: colors.red,
}

export function StatusBadge({ status }: { status: string }) {
  const state = fileState(status)
  return (
    <View style={[styles.badge, { borderColor: KIND_COLORS[state.kind] }]}>
      <Text style={[styles.badgeText, { color: KIND_COLORS[state.kind] }]}>
        {state.letter}
      </Text>
    </View>
  )
}

export type DiffLine = {
  kind: "add" | "remove" | "context" | "hunk" | "file" | "meta"
  text: string
  oldNumber?: number
  newNumber?: number
}

/** The lines of a unified diff (`git diff`, `git show`), numbered. */
export function parseDiff(patch: string): DiffLine[] {
  const lines: DiffLine[] = []
  let oldNumber = 0
  let newNumber = 0
  let inHunk = false
  for (const text of patch.split("\n")) {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(text)
    if (hunk) {
      oldNumber = Number(hunk[1])
      newNumber = Number(hunk[2])
      inHunk = true
      lines.push({ kind: "hunk", text })
      continue
    }
    if (text.startsWith("diff --git ")) {
      inHunk = false
      const path = /^diff --git a\/(.*) b\/(.*)$/.exec(text)?.[2] ?? text
      lines.push({ kind: "file", text: path })
      continue
    }
    if (!inHunk) {
      if (text.trim()) lines.push({ kind: "meta", text })
      continue
    }
    if (text.startsWith("+")) {
      lines.push({ kind: "add", text: text.slice(1), newNumber })
      newNumber += 1
    } else if (text.startsWith("-")) {
      lines.push({ kind: "remove", text: text.slice(1), oldNumber })
      oldNumber += 1
    } else if (text.startsWith("\\")) {
      lines.push({ kind: "meta", text })
    } else if (text.startsWith(" ") || text === "") {
      // The empty last line of the patch is not a line of the file.
      if (text === "" && lines.at(-1)?.kind !== "context") continue
      lines.push({
        kind: "context",
        text: text.slice(1),
        oldNumber,
        newNumber,
      })
      oldNumber += 1
      newNumber += 1
    }
  }
  return lines
}

export function diffStats(lines: DiffLine[]) {
  let added = 0
  let removed = 0
  for (const line of lines) {
    if (line.kind === "add") added += 1
    if (line.kind === "remove") removed += 1
  }
  return { added, removed }
}

function DiffRow({
  item,
  width,
  wrap,
  onLongPressLine,
}: {
  item: DiffLine
  width: number
  wrap: boolean
  onLongPressLine?: (line: DiffLine) => void
}) {
  if (item.kind === "file")
    return (
      <View style={styles.fileHeader}>
        <Text style={styles.fileHeaderText} numberOfLines={1}>
          {item.text}
        </Text>
      </View>
    )
  if (item.kind === "hunk")
    return (
      <Text style={styles.hunk} numberOfLines={wrap ? undefined : 1}>
        {item.text}
      </Text>
    )
  if (item.kind === "meta") return <Text style={styles.meta}>{item.text}</Text>
  const sign = item.kind === "add" ? "+" : item.kind === "remove" ? "−" : " "
  return (
    <Pressable
      disabled={!onLongPressLine}
      onLongPress={() => onLongPressLine?.(item)}
      delayLongPress={350}
      style={({ pressed }) => [
        styles.line,
        item.kind === "add" && { backgroundColor: colors.addedFill },
        item.kind === "remove" && { backgroundColor: colors.removedFill },
        pressed && { opacity: 0.6 },
      ]}
    >
      <Text style={styles.number}>
        {(item.oldNumber !== undefined && item.kind !== "add"
          ? String(item.oldNumber)
          : ""
        ).padStart(width)}
      </Text>
      <Text style={styles.number}>
        {(item.newNumber !== undefined && item.kind !== "remove"
          ? String(item.newNumber)
          : ""
        ).padStart(width)}
      </Text>
      <Text
        style={[
          styles.sign,
          item.kind === "add" && { color: colors.addedText },
          item.kind === "remove" && { color: colors.removedText },
        ]}
      >
        {sign}
      </Text>
      <Text style={[styles.code, !wrap && styles.noWrap]}>
        {item.text || " "}
      </Text>
    </Pressable>
  )
}

function numberWidth(lines: DiffLine[]) {
  let max = 0
  for (const line of lines)
    max = Math.max(max, line.oldNumber ?? 0, line.newNumber ?? 0)
  return String(max).length
}

/**
 * A diff without its own list, inside another scroll view (a card in a
 * conversation). It shows the first `maxLines` lines.
 */
export function StaticDiff({
  patch,
  maxLines = 400,
}: {
  patch: string
  maxLines?: number
}) {
  const lines = useMemo(
    () => parseDiff(patch).filter((line) => line.kind !== "meta"),
    [patch]
  )
  const width = numberWidth(lines)
  const shown = lines.slice(0, maxLines)
  return (
    <View>
      {shown.map((line, index) => (
        <DiffRow key={index} item={line} width={width} wrap />
      ))}
      {lines.length > shown.length ? (
        <Text style={styles.meta}>
          {lines.length - shown.length} more lines
        </Text>
      ) : null}
    </View>
  )
}

export function DiffView({
  patch,
  wrap = true,
  header,
  showMeta = false,
  onLongPressLine,
}: {
  patch: string
  wrap?: boolean
  header?: React.ReactElement | null
  showMeta?: boolean
  /** Touch and hold a line of code (added, removed, or context). */
  onLongPressLine?: (line: DiffLine) => void
}) {
  const lines = useMemo(
    () => parseDiff(patch).filter((line) => showMeta || line.kind !== "meta"),
    [patch, showMeta]
  )
  const width = useMemo(() => numberWidth(lines), [lines])

  const row = ({ item }: { item: DiffLine }) => (
    <DiffRow
      item={item}
      width={width}
      wrap={wrap}
      onLongPressLine={onLongPressLine}
    />
  )

  const list = (
    <FlatList
      data={lines}
      keyExtractor={(_, index) => String(index)}
      renderItem={row}
      style={styles.list}
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={styles.content}
      initialNumToRender={60}
      maxToRenderPerBatch={80}
      windowSize={15}
      ListHeaderComponent={header ?? null}
      ListEmptyComponent={<Text style={styles.empty}>No changes to show.</Text>}
    />
  )
  return wrap ? (
    list
  ) : (
    <ScrollView horizontal style={styles.list}>
      {list}
    </ScrollView>
  )
}

const mono = { ...type.mono, fontSize: 12, lineHeight: 17 }

const styles = StyleSheet.create({
  badge: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 1.5,
    alignItems: "center",
    justifyContent: "center",
  },
  badgeText: { ...type.caption, fontWeight: "700" },
  list: { flex: 1, backgroundColor: colors.background },
  content: { paddingBottom: 60 },
  fileHeader: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginTop: 8,
    backgroundColor: colors.secondaryBackground,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: colors.separator,
  },
  fileHeaderText: {
    ...type.subheadline,
    fontWeight: "600",
    color: colors.label,
  },
  hunk: {
    ...mono,
    color: colors.secondaryLabel,
    backgroundColor: colors.tertiaryFill,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  meta: { ...mono, color: colors.secondaryLabel, paddingHorizontal: 8 },
  line: { flexDirection: "row", paddingRight: 8 },
  number: {
    ...mono,
    color: colors.tertiaryLabel,
    paddingLeft: 6,
    textAlign: "right",
  },
  sign: {
    ...mono,
    width: 16,
    textAlign: "center",
    color: colors.tertiaryLabel,
  },
  code: { ...mono, color: colors.label, flex: 1 },
  noWrap: { flex: 0 },
  empty: {
    ...type.subheadline,
    color: colors.secondaryLabel,
    textAlign: "center",
    marginTop: 48,
  },
})
