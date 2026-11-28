import { SymbolView, type SFSymbol } from "expo-symbols"
import { memo, useState } from "react"
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native"

import { toolSummary } from "@/lib/format"
import type {
  AssistantBlock,
  ConversationItem,
  ThinkingBlock,
  ToolBlock,
} from "@/lib/types"

import { Markdown } from "./markdown"
import { colors, type } from "./theme"

const TOOL_ICONS: Record<string, SFSymbol> = {
  bash: "terminal",
  read: "doc.text",
  write: "square.and.pencil",
  edit: "pencil",
  grep: "magnifyingglass",
  find: "magnifyingglass",
  glob: "magnifyingglass",
  web_search: "globe",
  fetch_content: "globe",
  browser: "safari",
  todo: "checklist",
  spawn_subagent: "person.2",
  agents: "person.2",
}

export const ConversationItemView = memo(function ConversationItemView({
  item,
}: {
  item: ConversationItem
}) {
  if (item.kind === "user") {
    return (
      <View style={styles.userRow}>
        <View style={[styles.userBubble, item.queued && styles.queued]}>
          <Text style={styles.userText} selectable>
            {item.text}
          </Text>
          {item.images.length > 0 ? (
            <Text style={styles.meta}>
              {item.images.length === 1
                ? "1 image"
                : `${item.images.length} images`}
            </Text>
          ) : null}
        </View>
      </View>
    )
  }
  return (
    <View style={styles.assistant}>
      {item.blocks.map((block, index) => (
        <BlockView key={block.blockKey ?? index} block={block} />
      ))}
    </View>
  )
})

function BlockView({ block }: { block: AssistantBlock }) {
  switch (block.type) {
    case "text":
      return block.text.trim() ? (
        <View style={block.isError ? styles.errorBox : undefined}>
          <Markdown
            text={block.text}
            {...(block.isError
              ? { style: { color: colors.red } as never }
              : {})}
          />
        </View>
      ) : null
    case "thinking":
      return block.text.trim() ? <ThinkingView block={block} /> : null
    case "tool":
      return <ToolRow block={block} />
    case "compaction":
      return (
        <View style={styles.compaction}>
          <View style={styles.compactionLine} />
          <Text style={styles.meta}>Context compacted</Text>
          <View style={styles.compactionLine} />
        </View>
      )
    default:
      return null
  }
}

function ThinkingView({ block }: { block: ThinkingBlock }) {
  const [open, setOpen] = useState(false)
  return (
    <View>
      <Pressable
        onPress={() => setOpen(!open)}
        style={styles.compactRow}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
      >
        <SymbolView name="brain" size={15} tintColor={colors.secondaryLabel} />
        <Text style={styles.toolName}>{block.summaryLabel ?? "Thinking"}</Text>
        <SymbolView
          name={open ? "chevron.down" : "chevron.right"}
          size={11}
          weight="semibold"
          tintColor={colors.tertiaryLabel}
        />
      </Pressable>
      {open ? (
        <Text style={styles.thinking} selectable>
          {block.text.trim()}
        </Text>
      ) : null}
    </View>
  )
}

function ToolRow({ block }: { block: ToolBlock }) {
  const [open, setOpen] = useState(false)
  const name = block.name ?? "tool"
  const output = block.output.trimEnd()
  return (
    <View>
      <Pressable
        onPress={() => setOpen(!open)}
        style={styles.compactRow}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={`${name}: ${toolSummary(block)}`}
      >
        {block.running ? (
          <ActivityIndicator size="small" style={styles.toolSpinner} />
        ) : (
          <SymbolView
            name={
              block.isError
                ? "exclamationmark.triangle"
                : (TOOL_ICONS[name] ?? "wrench.and.screwdriver")
            }
            size={15}
            tintColor={block.isError ? colors.red : colors.secondaryLabel}
          />
        )}
        <Text style={styles.toolName}>{name}</Text>
        <Text style={styles.toolSummary} numberOfLines={1}>
          {toolSummary(block)}
        </Text>
      </Pressable>
      {open ? (
        <ScrollView
          horizontal
          style={styles.output}
          showsHorizontalScrollIndicator={false}
        >
          <Text style={styles.outputText} selectable>
            {output
              ? output.split("\n").slice(0, 200).join("\n")
              : block.running
                ? "Running…"
                : "No output"}
          </Text>
        </ScrollView>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  userRow: { alignItems: "flex-end", paddingLeft: 48 },
  userBubble: {
    backgroundColor: colors.secondaryBackground,
    borderRadius: 20,
    paddingHorizontal: 14,
    paddingVertical: 9,
    gap: 4,
  },
  queued: { opacity: 0.6 },
  userText: { ...type.body, color: colors.label },
  meta: { ...type.footnote, color: colors.secondaryLabel },
  assistant: { gap: 10 },
  errorBox: {
    borderLeftWidth: 3,
    borderLeftColor: colors.red,
    paddingLeft: 10,
  },
  compactRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minHeight: 28,
  },
  toolSpinner: { width: 15, transform: [{ scale: 0.75 }] },
  toolName: {
    ...type.subheadline,
    fontWeight: "600",
    color: colors.secondaryLabel,
  },
  toolSummary: {
    ...type.subheadline,
    fontFamily: "Menlo",
    fontSize: 13,
    color: colors.secondaryLabel,
    flex: 1,
  },
  thinking: {
    ...type.subheadline,
    color: colors.secondaryLabel,
    fontStyle: "italic",
    marginTop: 4,
    marginLeft: 23,
  },
  output: {
    backgroundColor: colors.secondaryBackground,
    borderRadius: 10,
    marginTop: 4,
    maxHeight: 320,
  },
  outputText: { ...type.mono, fontSize: 12, color: colors.label, padding: 10 },
  compaction: { flexDirection: "row", alignItems: "center", gap: 8 },
  compactionLine: {
    flex: 1,
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.separator,
  },
})
