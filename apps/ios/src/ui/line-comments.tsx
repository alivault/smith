/**
 * The views of line comments (`lib/line-comments.ts`): the prompt that adds
 * one, the bar at the bottom of a file or a diff, and the list in the
 * composer.
 */
import { router } from "expo-router"
import { SymbolView } from "expo-symbols"
import { Alert, Pressable, StyleSheet, Text, View } from "react-native"
import { useSafeAreaInsets } from "react-native-safe-area-context"

import * as Haptics from "@/lib/haptics"
import {
  lineCommentReference,
  removeLineComment,
  useLineComments,
} from "@/lib/line-comments"

import { colors, type } from "./theme"

/** Ask for the text of a comment on `reference` (for example "a.ts:L4"). */
export function promptLineComment(
  reference: string,
  preview: string,
  onSave: (text: string) => void
) {
  Alert.prompt(
    `Comment on ${reference}`,
    preview.length > 300 ? `${preview.slice(0, 300)}…` : preview,
    [
      { text: "Cancel", style: "cancel" },
      {
        text: "Add",
        onPress: (value?: string) => {
          if (!value?.trim()) return
          onSave(value.trim())
          void Haptics.notificationAsync(
            Haptics.NotificationFeedbackType.Success
          )
        },
      },
    ],
    "plain-text"
  )
}

/** At the bottom of a file or diff: the comments that wait for a message. */
export function LineCommentsBar({ agentPath }: { agentPath: string }) {
  const comments = useLineComments(agentPath)
  const insets = useSafeAreaInsets()
  if (comments.length === 0) return null
  return (
    <Pressable
      onPress={() =>
        router.dismissTo({ pathname: "/agent/[id]", params: { id: agentPath } })
      }
      style={({ pressed }) => [
        styles.bar,
        { bottom: insets.bottom + 8 },
        pressed && styles.pressed,
      ]}
      accessibilityRole="button"
      accessibilityHint="Go to the conversation to send them"
    >
      <SymbolView
        name="text.bubble"
        size={17}
        tintColor={colors.tint}
        accessibilityElementsHidden
      />
      <Text style={styles.barText}>
        {comments.length === 1
          ? "1 comment for the next message"
          : `${comments.length} comments for the next message`}
      </Text>
      <SymbolView
        name="chevron.right"
        size={13}
        tintColor={colors.tertiaryLabel}
        accessibilityElementsHidden
      />
    </Pressable>
  )
}

/** In the composer: the comments that go with the message. */
export function ComposerComments({ agentPath }: { agentPath: string }) {
  const comments = useLineComments(agentPath)
  if (comments.length === 0) return null
  return (
    <View style={styles.list}>
      {comments.map((comment) => (
        <View key={comment.id} style={styles.comment}>
          <SymbolView
            name="text.bubble"
            size={14}
            tintColor={colors.secondaryLabel}
            accessibilityElementsHidden
          />
          <View style={styles.commentBody}>
            <Text style={styles.reference} numberOfLines={1}>
              {lineCommentReference(comment)}
            </Text>
            <Text style={styles.commentText} numberOfLines={2}>
              {comment.text}
            </Text>
          </View>
          <Pressable
            hitSlop={8}
            onPress={() => removeLineComment(agentPath, comment.id)}
            accessibilityRole="button"
            accessibilityLabel={`Remove the comment on ${lineCommentReference(comment)}`}
          >
            <SymbolView
              name="xmark.circle.fill"
              size={20}
              tintColor={colors.gray}
            />
          </Pressable>
        </View>
      ))}
    </View>
  )
}

const styles = StyleSheet.create({
  bar: {
    position: "absolute",
    left: 16,
    right: 16,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 22,
    backgroundColor: colors.secondaryBackground,
    shadowColor: "#000",
    shadowOpacity: 0.15,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
  },
  pressed: { opacity: 0.7 },
  barText: { ...type.subheadline, color: colors.label, flex: 1 },
  list: { marginHorizontal: 12, marginBottom: 6, gap: 6 },
  comment: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 14,
    backgroundColor: colors.secondaryBackground,
  },
  commentBody: { flex: 1 },
  reference: { ...type.caption, color: colors.secondaryLabel },
  commentText: { ...type.subheadline, color: colors.label },
})
