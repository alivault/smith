/**
 * A GitHub issue: its description and comments, with comment, close, and
 * reopen.
 */
import * as Haptics from "@/lib/haptics"
import { Stack, useLocalSearchParams } from "expo-router"
import { useState } from "react"
import {
  ActivityIndicator,
  Alert,
  Linking,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native"

import { relativeTime } from "@/lib/format"
import { useGithub } from "@/lib/github"
import { useLoad } from "@/lib/workspace"
import { CommentCard } from "@/ui/comment-card"
import { colors, type } from "@/ui/theme"

export default function IssueScreen() {
  const params = useLocalSearchParams<{ number: string }>()
  const number = Number(params.number)
  const { api } = useGithub()
  const issue = useLoad(() => api.issue(number), [api, number])
  const [busy, setBusy] = useState(false)
  const [refreshing, setRefreshing] = useState(false)

  const act = async (label: string, action: () => Promise<unknown>) => {
    setBusy(true)
    try {
      await action()
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
      issue.reload()
    } catch (reason) {
      Alert.alert(
        `${label} failed`,
        reason instanceof Error ? reason.message : String(reason)
      )
    } finally {
      setBusy(false)
    }
  }

  const data = issue.data
  if (!data)
    return (
      <View style={styles.center}>
        <Stack.Screen options={{ title: `#${number}` }} />
        {issue.error ? (
          <Text style={styles.error}>{issue.error}</Text>
        ) : (
          <ActivityIndicator />
        )}
      </View>
    )
  const open = data.state === "OPEN"

  return (
    <>
      <Stack.Screen options={{ title: `#${number}` }} />
      <Stack.Toolbar placement="right">
        {busy ? (
          <Stack.Toolbar.View>
            <ActivityIndicator />
          </Stack.Toolbar.View>
        ) : null}
        <Stack.Toolbar.Menu icon="ellipsis" accessibilityLabel="Actions">
          <Stack.Toolbar.MenuAction
            icon="text.bubble"
            onPress={() =>
              Alert.prompt("Comment", `On #${number}`, (text) => {
                if (text?.trim())
                  void act("Comment", () => api.commentIssue(number, text))
              })
            }
          >
            Comment…
          </Stack.Toolbar.MenuAction>
          <Stack.Toolbar.MenuAction
            icon="safari"
            onPress={() => void Linking.openURL(data.url)}
          >
            Open on GitHub
          </Stack.Toolbar.MenuAction>
          <Stack.Toolbar.MenuAction
            icon={open ? "checkmark.circle" : "arrow.uturn.backward.circle"}
            onPress={() =>
              void act(open ? "Close" : "Reopen", () =>
                api.setIssueState(number, open ? "closed" : "open")
              )
            }
          >
            {open ? "Close Issue" : "Reopen Issue"}
          </Stack.Toolbar.MenuAction>
        </Stack.Toolbar.Menu>
      </Stack.Toolbar>
      <ScrollView
        style={styles.screen}
        contentInsetAdjustmentBehavior="automatic"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true)
              issue.reload()
              setTimeout(() => setRefreshing(false), 600)
            }}
          />
        }
      >
        <View style={styles.head}>
          <Text style={styles.title} selectable>
            {data.title}
          </Text>
          <View style={styles.metaRow}>
            <View
              style={[
                styles.state,
                { backgroundColor: open ? colors.green : colors.indigo },
              ]}
            >
              <Text style={styles.stateText}>{open ? "Open" : "Closed"}</Text>
            </View>
            <Text style={styles.meta} numberOfLines={2}>
              {data.author} opened {relativeTime(data.createdAt)}
              {data.labels.length
                ? ` · ${data.labels.map((label) => label.name).join(", ")}`
                : ""}
            </Text>
          </View>
        </View>
        <View style={styles.timeline}>
          <CommentCard
            comment={{
              author: data.author,
              body: data.body || "_No description._",
              createdAt: data.createdAt,
            }}
          />
          {data.comments.map((comment) => (
            <CommentCard key={comment.id} comment={comment} />
          ))}
        </View>
        <View style={{ height: 48 }} />
      </ScrollView>
    </>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.groupedBackground },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.groupedBackground,
  },
  error: {
    ...type.footnote,
    color: colors.red,
    marginHorizontal: 32,
    textAlign: "center",
  },
  head: { paddingHorizontal: 20, paddingTop: 12, gap: 8 },
  title: { ...type.title2, color: colors.label },
  metaRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  state: { borderRadius: 12, paddingHorizontal: 10, paddingVertical: 3 },
  stateText: { ...type.footnote, color: "white", fontWeight: "600" },
  meta: { ...type.footnote, color: colors.secondaryLabel, flexShrink: 1 },
  timeline: { marginTop: 16, gap: 10 },
})
