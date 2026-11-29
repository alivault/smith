/**
 * A commit: its message, author, the files it changed (each opens its
 * diff), and the web's commit actions (revert, cherry-pick, tag, reset).
 */
import * as Clipboard from "expo-clipboard"
import { router, Stack, useLocalSearchParams } from "expo-router"
import {
  ActionSheetIOS,
  ActivityIndicator,
  Alert,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native"

import { splitPath, useLoad, useWorkspace } from "@/lib/workspace"
import { StatusBadge } from "@/ui/git"
import { GroupRow, GroupSection } from "@/ui/grouped"
import { colors, type } from "@/ui/theme"

export default function CommitScreen() {
  const params = useLocalSearchParams<{
    commit: string
    subject?: string
    author?: string
    date?: string
  }>()
  const commit = String(params.commit)
  const short = commit.slice(0, 7)
  const { agentPath, cwd, api } = useWorkspace()
  const body = useLoad(() => api.commitBody(commit), [api, commit])
  const files = useLoad(() => api.commitFiles(commit), [api, commit])

  const act = (
    label: string,
    action: string,
    extra: { tagName?: string; resetMode?: string } = {}
  ) =>
    void api
      .commitAction(action, commit, extra)
      .then((output) => {
        const text = [output.stdout, output.stderr].filter(Boolean).join("\n")
        Alert.alert(
          label,
          text.trim().split("\n").slice(-10).join("\n") || "Done."
        )
      })
      .catch((reason: unknown) =>
        Alert.alert(
          `${label} failed`,
          reason instanceof Error ? reason.message : String(reason)
        )
      )

  const confirm = (title: string, message: string, run: () => void) =>
    Alert.alert(title, message, [
      { text: "Cancel", style: "cancel" },
      { text: "Continue", onPress: run },
    ])

  const reset = () =>
    ActionSheetIOS.showActionSheetWithOptions(
      {
        title: `Reset the branch to ${short}`,
        message:
          "Soft keeps the changes staged, mixed keeps them in the files, and hard deletes them.",
        options: ["Soft", "Mixed", "Hard", "Cancel"],
        destructiveButtonIndex: 2,
        cancelButtonIndex: 3,
      },
      (index) => {
        const mode = ["soft", "mixed", "hard"][index]
        if (mode) act("Reset", "reset", { resetMode: mode })
      }
    )

  const message = body.data?.message ?? params.subject ?? ""
  const [subject, ...rest] = message.split("\n")
  const details = rest.join("\n").trim()

  return (
    <>
      <Stack.Screen options={{ title: short }} />
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Menu icon="ellipsis" accessibilityLabel="More">
          <Stack.Toolbar.MenuAction
            icon="doc.on.doc"
            onPress={() => void Clipboard.setStringAsync(commit)}
          >
            Copy Hash
          </Stack.Toolbar.MenuAction>
          <Stack.Toolbar.MenuAction
            icon="arrow.uturn.backward"
            onPress={() =>
              confirm(
                `Revert ${short}?`,
                "Makes a new commit that undoes this one.",
                () => act("Revert", "revert")
              )
            }
          >
            Revert
          </Stack.Toolbar.MenuAction>
          <Stack.Toolbar.MenuAction
            icon="arrow.right.doc.on.clipboard"
            onPress={() =>
              confirm(
                `Cherry-pick ${short}?`,
                "Applies this commit on the current branch.",
                () => act("Cherry-pick", "cherry-pick")
              )
            }
          >
            Cherry-Pick
          </Stack.Toolbar.MenuAction>
          <Stack.Toolbar.MenuAction
            icon="tag"
            onPress={() =>
              Alert.prompt("New Tag", `A tag at ${short}`, (tagName) => {
                if (tagName?.trim())
                  act("Tag", "tag", { tagName: tagName.trim() })
              })
            }
          >
            Tag…
          </Stack.Toolbar.MenuAction>
          <Stack.Toolbar.MenuAction
            icon="arrow.counterclockwise"
            destructive
            onPress={reset}
          >
            Reset to Here…
          </Stack.Toolbar.MenuAction>
        </Stack.Toolbar.Menu>
      </Stack.Toolbar>
      <ScrollView
        style={styles.screen}
        contentInsetAdjustmentBehavior="automatic"
      >
        <View style={styles.message}>
          <Text style={styles.subject} selectable>
            {subject}
          </Text>
          {details ? (
            <Text style={styles.body} selectable>
              {details}
            </Text>
          ) : null}
          <Text style={styles.meta}>
            {[params.author, params.date, short].filter(Boolean).join(" · ")}
          </Text>
        </View>
        {files.data ? (
          <GroupSection header={`Files · ${files.data.files.length}`}>
            {files.data.files.map((file) => {
              const { name, folder } = splitPath(file.path)
              return (
                <GroupRow
                  key={file.path}
                  iconNode={<StatusBadge status={`${file.status} `} />}
                  title={name}
                  {...(folder ? { subtitle: folder } : {})}
                  subtitleLines={1}
                  detail={`+${file.linesAdded ?? 0} −${file.linesDeleted ?? 0}`}
                  chevron
                  onPress={() =>
                    router.push({
                      pathname: "/agent/[id]/diff",
                      params: {
                        id: agentPath,
                        cwd,
                        commit,
                        path: file.path,
                        ...(file.previousPath
                          ? { previousPath: file.previousPath }
                          : {}),
                      },
                    })
                  }
                />
              )
            })}
          </GroupSection>
        ) : (
          <View style={styles.loading}>
            {files.error ? (
              <Text style={styles.error}>{files.error}</Text>
            ) : (
              <ActivityIndicator />
            )}
          </View>
        )}
        <View style={{ height: 48 }} />
      </ScrollView>
    </>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.groupedBackground },
  message: {
    marginHorizontal: 16,
    marginTop: 16,
    padding: 16,
    gap: 8,
    borderRadius: 26,
    backgroundColor: colors.secondaryGroupedBackground,
  },
  subject: { ...type.headline, color: colors.label },
  body: { ...type.subheadline, color: colors.label },
  meta: { ...type.footnote, color: colors.secondaryLabel },
  loading: { padding: 32, alignItems: "center" },
  error: { ...type.footnote, color: colors.red, textAlign: "center" },
})
