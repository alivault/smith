/** A GitHub comment or review: the author, the time, and the Markdown. */
import { StyleSheet, Text, View } from "react-native"

import { relativeTime } from "@/lib/format"
import type { GhComment } from "@/lib/github"

import { Markdown } from "./markdown"
import { colors, type } from "./theme"

export function CommentCard({
  comment,
  badge,
}: {
  comment: Pick<GhComment, "author" | "body" | "createdAt">
  badge?: string
}) {
  return (
    <View style={styles.comment}>
      <Text style={styles.commentMeta}>
        <Text style={styles.commentAuthor}>{comment.author}</Text>
        {badge ? ` · ${badge}` : ""} · {relativeTime(comment.createdAt)}
      </Text>
      {comment.body.trim() ? <Markdown text={comment.body} /> : null}
    </View>
  )
}

const styles = StyleSheet.create({
  comment: {
    marginHorizontal: 16,
    padding: 14,
    gap: 6,
    borderRadius: 20,
    backgroundColor: colors.secondaryGroupedBackground,
  },
  commentMeta: { ...type.footnote, color: colors.secondaryLabel },
  commentAuthor: { fontWeight: "600", color: colors.label },
})
