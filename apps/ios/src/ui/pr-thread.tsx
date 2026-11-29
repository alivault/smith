/**
 * A review thread of a pull request, as in the web's PR view: the place
 * (file and lines), the end of its diff hunk, the comments, and Reply and
 * Resolve. A resolved thread starts closed, with its first comment.
 */
import { SymbolView } from "expo-symbols"
import { useState } from "react"
import { Alert, Pressable, StyleSheet, Text, View } from "react-native"

import { relativeTime } from "@/lib/format"
import * as Haptics from "@/lib/haptics"
import type { GhThread } from "@/lib/github"

import { Markdown } from "./markdown"
import { colors, type } from "./theme"

export function threadPlace(thread: GhThread) {
  if (thread.line === null) return thread.path
  return thread.startLine && thread.startLine !== thread.line
    ? `${thread.path}:${thread.startLine}-${thread.line}`
    : `${thread.path}:${thread.line}`
}

function HunkTail({ hunk }: { hunk: string }) {
  const tail = hunk
    .split("\n")
    .filter((line) => !line.startsWith("@@"))
    .slice(-4)
  if (tail.length === 0) return null
  return (
    <View style={styles.hunk}>
      {tail.map((line, index) => (
        <Text
          key={index}
          style={[
            styles.hunkLine,
            line.startsWith("+") && { color: colors.addedText },
            line.startsWith("-") && { color: colors.removedText },
          ]}
          numberOfLines={1}
        >
          {line || " "}
        </Text>
      ))}
    </View>
  )
}

export function ThreadCard({
  thread,
  canWrite,
  onReply,
  onResolve,
}: {
  thread: GhThread
  canWrite: boolean
  onReply: (thread: GhThread, body: string) => Promise<unknown>
  onResolve: (thread: GhThread, resolved: boolean) => Promise<unknown>
}) {
  const [open, setOpen] = useState(!thread.isResolved)
  const [busy, setBusy] = useState(false)
  const first = thread.comments[0]

  const run = async (label: string, work: () => Promise<unknown>) => {
    setBusy(true)
    try {
      await work()
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
    } catch (reason) {
      Alert.alert(
        `${label} failed`,
        reason instanceof Error ? reason.message : String(reason)
      )
    } finally {
      setBusy(false)
    }
  }

  const reply = () =>
    Alert.prompt(
      "Reply",
      threadPlace(thread),
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Send",
          onPress: (value?: string) => {
            if (value?.trim())
              void run("Reply", () => onReply(thread, value.trim()))
          },
        },
      ],
      "plain-text"
    )

  return (
    <View style={[styles.card, thread.isResolved && styles.resolvedCard]}>
      <Pressable
        onPress={() => setOpen((value) => !value)}
        style={styles.header}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={`${threadPlace(thread)}${thread.isResolved ? ", resolved" : ""}, ${thread.comments.length} comments`}
      >
        <SymbolView
          name={open ? "chevron.down" : "chevron.right"}
          size={11}
          tintColor={colors.secondaryLabel}
        />
        <Text style={styles.place} numberOfLines={1}>
          {threadPlace(thread)}
        </Text>
        {thread.isOutdated ? <Text style={styles.badge}>Outdated</Text> : null}
        {thread.isResolved ? <Text style={styles.badge}>Resolved</Text> : null}
        <Text style={styles.count}>{thread.comments.length}</Text>
      </Pressable>
      {open ? (
        <>
          {thread.diffHunk ? <HunkTail hunk={thread.diffHunk} /> : null}
          {thread.comments.map((comment) => (
            <View key={comment.id} style={styles.comment}>
              <Text style={styles.meta}>
                <Text style={styles.author}>{comment.author}</Text> ·{" "}
                {relativeTime(comment.createdAt)}
              </Text>
              {comment.body.trim() ? <Markdown text={comment.body} /> : null}
            </View>
          ))}
          {canWrite ? (
            <View style={styles.actions}>
              <Pressable
                disabled={busy}
                onPress={reply}
                style={({ pressed }) => [
                  styles.action,
                  (pressed || busy) && styles.dim,
                ]}
                accessibilityRole="button"
              >
                <SymbolView
                  name="arrowshape.turn.up.left"
                  size={14}
                  tintColor={colors.tint}
                />
                <Text style={styles.actionText}>Reply</Text>
              </Pressable>
              <Pressable
                disabled={busy}
                onPress={() =>
                  void run(thread.isResolved ? "Unresolve" : "Resolve", () =>
                    onResolve(thread, !thread.isResolved)
                  )
                }
                style={({ pressed }) => [
                  styles.action,
                  (pressed || busy) && styles.dim,
                ]}
                accessibilityRole="button"
              >
                <SymbolView
                  name={thread.isResolved ? "minus.circle" : "checkmark.circle"}
                  size={14}
                  tintColor={colors.tint}
                />
                <Text style={styles.actionText}>
                  {thread.isResolved ? "Unresolve" : "Resolve"}
                </Text>
              </Pressable>
            </View>
          ) : null}
        </>
      ) : first ? (
        <Text style={styles.preview} numberOfLines={1}>
          {first.author}: {first.body}
        </Text>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  card: {
    marginHorizontal: 16,
    padding: 14,
    gap: 8,
    borderRadius: 20,
    backgroundColor: colors.secondaryGroupedBackground,
  },
  resolvedCard: { opacity: 0.85 },
  header: { flexDirection: "row", alignItems: "center", gap: 6 },
  place: {
    ...type.mono,
    fontSize: 12,
    color: colors.label,
    flexShrink: 1,
  },
  badge: {
    ...type.caption,
    color: colors.secondaryLabel,
    backgroundColor: colors.fill,
    borderRadius: 8,
    paddingHorizontal: 6,
    overflow: "hidden",
  },
  count: {
    ...type.caption,
    color: colors.secondaryLabel,
    marginLeft: "auto",
    fontVariant: ["tabular-nums"],
  },
  hunk: {
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 6,
    backgroundColor: colors.background,
  },
  hunkLine: { ...type.mono, fontSize: 11, lineHeight: 15, color: colors.label },
  comment: {
    gap: 4,
    paddingTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.separator,
  },
  meta: { ...type.footnote, color: colors.secondaryLabel },
  author: { fontWeight: "600", color: colors.label },
  actions: { flexDirection: "row", gap: 20, paddingTop: 4 },
  action: { flexDirection: "row", alignItems: "center", gap: 6 },
  actionText: { ...type.subheadline, color: colors.tint, fontWeight: "600" },
  dim: { opacity: 0.4 },
  preview: { ...type.footnote, color: colors.secondaryLabel },
})
