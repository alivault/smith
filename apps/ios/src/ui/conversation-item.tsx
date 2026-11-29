import { Image } from "expo-image"
import { router, useLocalSearchParams } from "expo-router"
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
import { usePrefs } from "@/lib/prefs"
import type {
  AssistantBlock,
  AssistantItem,
  ConversationImage,
  ConversationItem,
  ThinkingBlock,
  ToolBlock,
} from "@/lib/types"

import { useConversationContext } from "./conversation-context"
import { Markdown } from "./markdown"
import { HandoffCard, isHandoff, QuestionCard } from "./question-card"
import { ShowCard } from "./show-card"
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
  job_start: "play.rectangle",
  terminal: "apple.terminal",
  schedule: "timer",
  watch: "eye",
  ask_user: "questionmark.bubble",
  open_file: "doc.viewfinder",
  scratch_put: "tray.and.arrow.down",
  scratch_get: "tray.and.arrow.up",
  git_status: "arrow.triangle.branch",
  git_diff: "arrow.triangle.branch",
  git_commit: "arrow.triangle.branch",
  git_log: "arrow.triangle.branch",
  gh_pr: "arrow.triangle.pull",
  gh_issue: "exclamationmark.circle",
  gh_checks: "checkmark.seal",
  run_tests: "checkmark.diamond",
  lsp: "chevron.left.forwardslash.chevron.right",
}

export const ConversationItemView = memo(function ConversationItemView({
  item,
}: {
  item: ConversationItem
}) {
  const context = useConversationContext()
  if (item.kind === "user") {
    return (
      <View style={styles.userRow}>
        <Pressable
          onLongPress={() => context.onUserMessageLongPress(item)}
          delayLongPress={350}
          style={({ pressed }) => [
            styles.userBubble,
            item.queued && styles.queued,
            pressed && styles.pressedBubble,
          ]}
          accessibilityHint="Touch and hold for actions"
        >
          {item.images.length > 0 ? <Images images={item.images} /> : null}
          {item.text ? <Text style={styles.userText}>{item.text}</Text> : null}
        </Pressable>
      </View>
    )
  }
  return <AssistantView item={item} />
})

function AssistantView({ item }: { item: AssistantItem }) {
  const context = useConversationContext()
  return (
    <Pressable
      onLongPress={() => context.onAssistantLongPress(item)}
      delayLongPress={450}
      style={styles.assistant}
    >
      {item.blocks.map((block, index) => (
        <BlockView
          key={block.blockKey ?? index}
          block={block}
          streaming={Boolean(item.streaming)}
        />
      ))}
    </Pressable>
  )
}

function Images({ images }: { images: ConversationImage[] }) {
  const { api, onOpenImage } = useConversationContext()
  return (
    <View style={styles.images}>
      {images.map((image, index) => {
        const uri = api.imageUrl(image.url)
        return (
          <Pressable
            key={`${image.url}-${index}`}
            onPress={() => onOpenImage(uri)}
            accessibilityRole="imagebutton"
            accessibilityLabel="Image"
          >
            <Image
              source={{ uri }}
              style={styles.image}
              contentFit="cover"
              transition={150}
            />
          </Pressable>
        )
      })}
    </View>
  )
}

function BlockView({
  block,
  streaming,
}: {
  block: AssistantBlock
  streaming: boolean
}) {
  const { hideThinking } = useConversationContext()
  const { hideToolCalls } = usePrefs()
  switch (block.type) {
    case "text":
      return block.text.trim() ? (
        <View style={block.isError ? styles.errorBox : undefined}>
          <Markdown
            text={block.text}
            streaming={streaming}
            {...(block.isError ? { style: styles.errorText } : {})}
          />
        </View>
      ) : null
    case "thinking":
      return block.text.trim() && !hideThinking ? (
        <ThinkingView block={block} />
      ) : null
    case "tool":
      return block.name === "ask_user" ? (
        <QuestionCard block={block} />
      ) : isHandoff(block) ? (
        <HandoffCard block={block} />
      ) : block.name === "open_file" && !block.isError && !block.running ? (
        <OpenFileCard block={block} />
      ) : block.name === "show" ? (
        <ShowCard block={block} />
      ) : hideToolCalls ? null : (
        <ToolRow block={block} />
      )
    case "compaction":
      return (
        <CompactionView
          tokensBefore={block.tokensBefore}
          summary={block.summary}
        />
      )
    default:
      return null
  }
}

function CompactionView({
  tokensBefore,
  summary,
}: {
  tokensBefore: number
  summary: string
}) {
  const [open, setOpen] = useState(false)
  return (
    <View>
      <Pressable
        style={styles.compaction}
        onPress={() => setOpen(!open)}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
      >
        <View style={styles.compactionLine} />
        <Text style={styles.meta}>
          Context compacted
          {tokensBefore
            ? ` from ${Math.round(tokensBefore / 1000)}k tokens`
            : ""}
        </Text>
        <View style={styles.compactionLine} />
      </Pressable>
      {open && summary ? (
        <View style={styles.compactionSummary}>
          <Markdown text={summary} style={type.subheadline} />
        </View>
      ) : null}
    </View>
  )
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

/** The call of a tool, as text: `$ command` for bash, else its arguments. */
function toolCallText(block: ToolBlock) {
  let args: unknown = block.args
  if (typeof args === "string") {
    try {
      args = JSON.parse(args)
    } catch {
      return args as string
    }
  }
  if (!args || typeof args !== "object") return ""
  const record = args as Record<string, unknown>
  if (block.name === "bash" && typeof record.command === "string")
    return `$ ${record.command}`
  return JSON.stringify(record, null, 2)
}

/** The edit patch of an `edit` call, else the output. */
function toolOutputText(block: ToolBlock) {
  const details = block.details as { patch?: unknown } | undefined
  const patch =
    block.name === "edit" && typeof details?.patch === "string"
      ? details.patch.trimEnd()
      : ""
  const output = block.output.trimEnd()
  return [patch, output].filter(Boolean).join("\n\n")
}

const MAX_OUTPUT_LINES = 400

/**
 * The agent's `open_file` call: the file and lines it shows the user, and
 * its note. A tap opens the file at those lines.
 */
function OpenFileCard({ block }: { block: ToolBlock }) {
  const { id } = useLocalSearchParams<{ id: string }>()
  const details = (block.details ?? {}) as {
    cwd?: string
    path?: string
    line?: number
    endLine?: number
    note?: string
  }
  const args = (
    block.args && typeof block.args === "object" ? block.args : {}
  ) as { path?: string; note?: string }
  const path = details.path ?? args.path ?? ""
  const name = path.split("/").pop() ?? path
  const lines = details.line
    ? details.endLine && details.endLine !== details.line
      ? `Lines ${details.line}–${details.endLine}`
      : `Line ${details.line}`
    : undefined
  const note = details.note ?? args.note
  return (
    <Pressable
      onPress={() =>
        router.push({
          pathname: "/agent/[id]/file",
          params: {
            id: String(id),
            ...(details.cwd ? { cwd: details.cwd } : {}),
            path,
            ...(details.line ? { line: String(details.line) } : {}),
            ...(details.endLine ? { endLine: String(details.endLine) } : {}),
            ...(note ? { note } : {}),
          },
        })
      }
      style={({ pressed }) => [styles.fileCard, pressed && { opacity: 0.6 }]}
      accessibilityRole="button"
      accessibilityLabel={`Open ${path}${lines ? `, ${lines}` : ""}`}
    >
      <SymbolView name="doc.text" size={20} tintColor={colors.tint} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={styles.fileName} numberOfLines={1}>
          {name}
        </Text>
        <Text style={styles.fileMeta} numberOfLines={1}>
          {[lines, path !== name ? path : undefined]
            .filter(Boolean)
            .join(" · ")}
        </Text>
        {note ? (
          <Text style={styles.fileNote} numberOfLines={3}>
            {note}
          </Text>
        ) : null}
      </View>
      <SymbolView
        name="chevron.right"
        size={13}
        weight="semibold"
        tintColor={colors.tertiaryLabel}
      />
    </Pressable>
  )
}

function ToolRow({ block }: { block: ToolBlock }) {
  const [open, setOpen] = useState(false)
  const name = block.name ?? "tool"
  const summary = toolSummary(block)
  return (
    <View>
      <Pressable
        onPress={() => setOpen(!open)}
        style={styles.compactRow}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={`${name}: ${summary}`}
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
          {summary}
        </Text>
        <SymbolView
          name={open ? "chevron.down" : "chevron.right"}
          size={11}
          weight="semibold"
          tintColor={colors.tertiaryLabel}
        />
      </Pressable>
      {open ? <ToolDetails block={block} /> : null}
      {block.images?.length ? <Images images={block.images} /> : null}
    </View>
  )
}

function ToolDetails({ block }: { block: ToolBlock }) {
  const call = toolCallText(block)
  const output = toolOutputText(block)
  const lines = output.split("\n")
  const clipped = lines.length > MAX_OUTPUT_LINES
  return (
    <View style={styles.output}>
      {call ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          <Text style={[styles.outputText, styles.callText]} selectable>
            {call}
          </Text>
        </ScrollView>
      ) : null}
      {call ? <View style={styles.outputDivider} /> : null}
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <Text
          style={[styles.outputText, block.isError && { color: colors.red }]}
          selectable
        >
          {output
            ? (clipped ? lines.slice(-MAX_OUTPUT_LINES) : lines).join("\n")
            : block.running
              ? "Running…"
              : "No output"}
        </Text>
      </ScrollView>
      {clipped ? (
        <Text style={styles.clipped}>
          The first {lines.length - MAX_OUTPUT_LINES} lines are not shown.
        </Text>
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
    gap: 8,
  },
  pressedBubble: { opacity: 0.7 },
  queued: { opacity: 0.6 },
  userText: { ...type.body, color: colors.label },
  images: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 4 },
  image: {
    width: 120,
    height: 120,
    borderRadius: 12,
    backgroundColor: colors.tertiaryFill,
  },
  meta: { ...type.footnote, color: colors.secondaryLabel },
  assistant: { gap: 10 },
  errorBox: {
    borderLeftWidth: 3,
    borderLeftColor: colors.red,
    paddingLeft: 10,
  },
  errorText: { ...type.body, color: colors.red },
  fileCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    padding: 12,
    marginVertical: 4,
    borderRadius: 14,
    backgroundColor: colors.secondaryBackground,
  },
  fileName: { ...type.subheadline, fontWeight: "600", color: colors.label },
  fileMeta: { ...type.caption, color: colors.secondaryLabel },
  fileNote: { ...type.footnote, color: colors.label, marginTop: 2 },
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
    paddingVertical: 4,
  },
  outputText: {
    ...type.mono,
    fontSize: 12,
    lineHeight: 16,
    color: colors.label,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  callText: { color: colors.secondaryLabel },
  outputDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.separator,
    marginHorizontal: 10,
  },
  clipped: {
    ...type.caption,
    color: colors.secondaryLabel,
    paddingHorizontal: 10,
    paddingBottom: 6,
  },
  compaction: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minHeight: 28,
  },
  compactionLine: {
    flex: 1,
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.separator,
  },
  compactionSummary: {
    backgroundColor: colors.secondaryBackground,
    borderRadius: 12,
    padding: 12,
    marginTop: 6,
  },
})
