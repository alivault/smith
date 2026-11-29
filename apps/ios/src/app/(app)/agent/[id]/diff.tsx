/**
 * The diff of a changed file in the working tree (`path`, `status`), or of
 * a file in a commit (`commit`, `path`), with stage, unstage, and discard
 * for a working tree file.
 */
import * as Haptics from "@/lib/haptics"
import { router, Stack, useLocalSearchParams } from "expo-router"
import { useState } from "react"
import { ActivityIndicator, Alert, StyleSheet, Text, View } from "react-native"

import { fileState, useLoad, useWorkspace } from "@/lib/workspace"
import { addLineComment } from "@/lib/line-comments"
import { diffStats, DiffView, parseDiff, type DiffLine } from "@/ui/git"
import { LineCommentsBar, promptLineComment } from "@/ui/line-comments"
import { colors, type } from "@/ui/theme"

export default function DiffScreen() {
  const params = useLocalSearchParams<{
    path: string
    status?: string
    previousPath?: string
    commit?: string
  }>()
  const path = String(params.path)
  const { agentPath, cwd, api } = useWorkspace()
  const [wrap, setWrap] = useState(true)
  const diff = useLoad(
    () =>
      params.commit
        ? api.commitDiff(params.commit, path, params.previousPath)
        : api.diff(path),
    [api, path, params.commit]
  )
  const state = params.status ? fileState(params.status) : undefined
  const name = path.split("/").pop() ?? path
  const stats = diff.data ? diffStats(parseDiff(diff.data.patch)) : undefined
  const file = {
    path,
    status: params.status ?? "",
    ...(params.previousPath ? { previousPath: params.previousPath } : {}),
  }

  const act = (label: string, action: () => Promise<unknown>) =>
    void action()
      .then(() => {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
        router.back()
      })
      .catch((reason: unknown) =>
        Alert.alert(
          `${label} failed`,
          reason instanceof Error ? reason.message : String(reason)
        )
      )

  // Comment on a line for the next message, as in the web's diff.
  const comment = (line: DiffLine) => {
    const removed = line.kind === "remove"
    const lineNumber = removed ? line.oldNumber : line.newNumber
    if (lineNumber === undefined) return
    const side = removed ? "deletions" : "additions"
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)
    promptLineComment(
      `${name}:L${lineNumber} (${removed ? "old" : "new"})`,
      line.text,
      (text) =>
        addLineComment(agentPath, {
          kind: "diff",
          path,
          lineNumber,
          side,
          source: params.commit
            ? params.commit.slice(0, 7)
            : "working tree changes",
          text,
        })
    )
  }

  return (
    <>
      <Stack.Screen
        options={{
          title: name,
          headerTitle: () => (
            <View style={styles.header}>
              <Text style={styles.title} numberOfLines={1}>
                {name}
              </Text>
              {stats ? (
                <Text style={styles.subtitle}>
                  <Text style={{ color: colors.addedText }}>
                    +{stats.added}
                  </Text>{" "}
                  <Text style={{ color: colors.removedText }}>
                    −{stats.removed}
                  </Text>
                </Text>
              ) : null}
            </View>
          ),
        }}
      />
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Menu icon="ellipsis" accessibilityLabel="More">
          {state && !params.commit ? (
            <Stack.Toolbar.MenuAction
              icon={state.staged ? "minus.circle" : "plus.circle"}
              onPress={() =>
                act(state.staged ? "Unstage" : "Stage", () =>
                  api.stage(state.staged ? "unstage" : "stage", file)
                )
              }
            >
              {state.staged && !state.unstaged ? "Unstage" : "Stage"}
            </Stack.Toolbar.MenuAction>
          ) : null}
          {state?.kind !== "deleted" ? (
            <Stack.Toolbar.MenuAction
              icon="doc.text"
              onPress={() =>
                router.push({
                  pathname: "/agent/[id]/file",
                  params: { id: agentPath, cwd, path },
                })
              }
            >
              Open File
            </Stack.Toolbar.MenuAction>
          ) : null}
          <Stack.Toolbar.MenuAction
            icon="text.word.spacing"
            isOn={wrap}
            onPress={() => setWrap((value) => !value)}
          >
            Wrap Lines
          </Stack.Toolbar.MenuAction>
          {state && !params.commit ? (
            <Stack.Toolbar.MenuAction
              icon="trash"
              destructive
              onPress={() =>
                Alert.alert(
                  `Discard changes to ${name}?`,
                  "You cannot undo this.",
                  [
                    { text: "Cancel", style: "cancel" },
                    {
                      text: "Discard",
                      style: "destructive",
                      onPress: () => act("Discard", () => api.discard(file)),
                    },
                  ]
                )
              }
            >
              Discard Changes
            </Stack.Toolbar.MenuAction>
          ) : null}
        </Stack.Toolbar.Menu>
      </Stack.Toolbar>
      {diff.data ? (
        diff.data.patch.trim() ? (
          <DiffView
            patch={diff.data.patch}
            wrap={wrap}
            onLongPressLine={comment}
          />
        ) : (
          <View style={styles.center}>
            <Text style={styles.empty}>
              {state?.kind === "untracked"
                ? "A new file that git does not track yet."
                : "No text changes (a binary file, or only the mode)."}
            </Text>
          </View>
        )
      ) : (
        <View style={styles.center}>
          {diff.error ? (
            <Text style={styles.error}>{diff.error}</Text>
          ) : (
            <ActivityIndicator />
          )}
        </View>
      )}
      <LineCommentsBar agentPath={agentPath} />
    </>
  )
}

const styles = StyleSheet.create({
  header: { alignItems: "center", maxWidth: 240 },
  title: { ...type.headline, color: colors.label },
  subtitle: { ...type.caption, color: colors.secondaryLabel },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.background,
  },
  empty: {
    ...type.subheadline,
    color: colors.secondaryLabel,
    marginHorizontal: 32,
    textAlign: "center",
  },
  error: {
    ...type.footnote,
    color: colors.red,
    marginHorizontal: 32,
    textAlign: "center",
  },
})
