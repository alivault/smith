/**
 * The agent's git repository (the web's Changes tab): the branch, the
 * changed files (staged and not), a commit box, and the recent commits.
 * A file opens its diff; touch and hold for stage, discard, and open. The
 * screen loads again when the server says that the repository changed.
 */
import * as Haptics from "@/lib/haptics"
import { router, Stack } from "expo-router"
import { SymbolView } from "expo-symbols"
import { useEffect, useMemo, useState } from "react"
import {
  ActionSheetIOS,
  ActivityIndicator,
  Alert,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native"
import { KeyboardAvoidingView } from "react-native-keyboard-controller"

import { onGitChanged } from "@/lib/events"
import {
  fileState,
  useLoad,
  useWorkspace,
  type GitCommit,
  type GitFile,
  type GitOutput,
  splitPath,
} from "@/lib/workspace"
import { StatusBadge } from "@/ui/git"
import { GroupRow, GroupSection } from "@/ui/grouped"
import { colors, type } from "@/ui/theme"

function errorText(reason: unknown) {
  return reason instanceof Error ? reason.message : String(reason)
}

/** The output of a git command, for an alert: the last lines. */
function outputText(output: GitOutput) {
  const text = [output.stdout, output.stderr]
    .map((part) => part?.trim())
    .filter(Boolean)
    .join("\n")
  return text.split("\n").slice(-12).join("\n")
}

export default function ChangesScreen() {
  const { agentPath, cwd, api } = useWorkspace()
  const [commitsLimit, setCommitsLimit] = useState(20)
  const [message, setMessage] = useState("")
  const [includeUnstaged, setIncludeUnstaged] = useState(true)
  const [busy, setBusy] = useState<string>()
  const [refreshing, setRefreshing] = useState(false)

  const status = useLoad(() => api.status(), [api])
  const changes = useLoad(
    () => api.changes("all", commitsLimit),
    [api, commitsLimit]
  )

  // Load again when the repository changes (a commit by the agent, a
  // save, a checkout in a terminal).
  useEffect(
    () =>
      onGitChanged((changed, root) => {
        if (changed === cwd || root === cwd || cwd.startsWith(`${root}/`)) {
          status.reload()
          changes.reload()
        }
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cwd]
  )

  const files = changes.data?.files ?? []
  const staged = useMemo(
    () => files.filter((file) => fileState(file.status).staged),
    [files]
  )
  const unstaged = useMemo(
    () => files.filter((file) => fileState(file.status).unstaged),
    [files]
  )
  const unpushed = new Set(changes.data?.unpushedCommitHashes ?? [])
  const git = status.data?.gitStatus

  const reload = () => {
    status.reload()
    changes.reload()
  }

  const run = async (
    label: string,
    action: () => Promise<GitOutput>,
    options: { quiet?: boolean } = {}
  ) => {
    setBusy(label)
    try {
      const output = await action()
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
      const text = outputText(output)
      if (!options.quiet && text) Alert.alert(label, text)
      return true
    } catch (reason) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error)
      Alert.alert(`${label} failed`, errorText(reason))
      return false
    } finally {
      setBusy(undefined)
      reload()
    }
  }

  const openDiff = (file: GitFile) =>
    router.push({
      pathname: "/agent/[id]/diff",
      params: {
        id: agentPath,
        cwd,
        path: file.path,
        status: file.status,
        ...(file.previousPath ? { previousPath: file.previousPath } : {}),
      },
    })

  const confirmDiscard = (file?: GitFile) =>
    Alert.alert(
      file ? `Discard changes to ${file.path}?` : "Discard all changes?",
      fileState(file?.status ?? "").kind === "untracked"
        ? "The file is deleted. You cannot undo this."
        : "You cannot undo this.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Discard",
          style: "destructive",
          onPress: () =>
            void run("Discard", () => api.discard(file), { quiet: true }),
        },
      ]
    )

  const fileActions = (file: GitFile, isStaged: boolean) =>
    ActionSheetIOS.showActionSheetWithOptions(
      {
        title: file.path,
        options: [
          isStaged ? "Unstage" : "Stage",
          "Show Changes",
          "Open File",
          "Discard Changes",
          "Cancel",
        ],
        destructiveButtonIndex: 3,
        cancelButtonIndex: 4,
      },
      (index) => {
        if (index === 0)
          void run(
            isStaged ? "Unstage" : "Stage",
            () => api.stage(isStaged ? "unstage" : "stage", file),
            { quiet: true }
          )
        if (index === 1) openDiff(file)
        if (index === 2)
          router.push({
            pathname: "/agent/[id]/file",
            params: { id: agentPath, cwd, path: file.path },
          })
        if (index === 3) confirmDiscard(file)
      }
    )

  const generate = async () => {
    setBusy("Write message")
    try {
      const result = await api.commitMessage()
      setMessage(result.message)
    } catch (reason) {
      Alert.alert("Could not write a message", errorText(reason))
    } finally {
      setBusy(undefined)
    }
  }

  const commit = async (push: boolean) => {
    const text = message.trim()
    if (!text) return
    const done = await run(
      push ? "Commit and Push" : "Commit",
      () => api.commit(text, push, staged.length === 0 || includeUnstaged),
      { quiet: !push }
    )
    if (done) setMessage("")
  }

  const switchBranch = () =>
    router.push({
      pathname: "/agent/[id]/branches",
      params: { id: agentPath, cwd },
    })

  const fileRow = (file: GitFile, isStaged: boolean) => {
    const { name, folder } = splitPath(file.path)
    return (
      <GroupRow
        key={`${isStaged}:${file.path}`}
        iconNode={<StatusBadge status={file.status} />}
        title={name}
        subtitle={
          file.previousPath ? `${file.previousPath} →` : folder || undefined
        }
        subtitleLines={1}
        chevron
        onPress={() => openDiff(file)}
        onLongPress={() => fileActions(file, isStaged)}
        accessibilityLabel={`${file.path}, ${fileState(file.status).kind}`}
      />
    )
  }

  const commitRow = (commit: GitCommit) => (
    <GroupRow
      key={commit.fullHash || commit.hash}
      icon={
        unpushed.has(commit.hash) || unpushed.has(commit.fullHash)
          ? "arrow.up.circle"
          : "smallcircle.filled.circle"
      }
      iconColor={
        unpushed.has(commit.hash) || unpushed.has(commit.fullHash)
          ? colors.orange
          : colors.tertiaryLabel
      }
      title={commit.subject || commit.hash}
      subtitle={[commit.hash, commit.author, commit.relativeDate]
        .filter(Boolean)
        .join(" · ")}
      subtitleLines={1}
      chevron
      onPress={() =>
        router.push({
          pathname: "/agent/[id]/commit",
          params: {
            id: agentPath,
            cwd,
            commit: commit.fullHash || commit.hash,
            subject: commit.subject,
            author: commit.author,
            date: commit.relativeDate,
          },
        })
      }
    />
  )

  if (!changes.data && !status.data)
    return (
      <View style={styles.center}>
        <Stack.Screen options={{ title: "Changes" }} />
        {changes.error ? (
          <Text style={styles.error}>{changes.error}</Text>
        ) : (
          <ActivityIndicator />
        )}
      </View>
    )

  if (status.data && !git)
    return (
      <View style={styles.center}>
        <Stack.Screen options={{ title: "Changes" }} />
        <SymbolView
          name="arrow.triangle.branch"
          size={44}
          tintColor={colors.tertiaryLabel}
        />
        <Text style={styles.empty}>This folder is not a git repository.</Text>
      </View>
    )

  const track = [
    git?.ahead ? `↑${git.ahead}` : "",
    git?.behind ? `↓${git.behind}` : "",
  ]
    .filter(Boolean)
    .join(" ")

  return (
    <>
      <Stack.Screen options={{ title: "Changes" }} />
      <Stack.Toolbar placement="right">
        {busy ? (
          <Stack.Toolbar.View>
            <ActivityIndicator />
          </Stack.Toolbar.View>
        ) : null}
        <Stack.Toolbar.Menu icon="ellipsis" accessibilityLabel="Git Actions">
          <Stack.Toolbar.MenuAction
            icon="arrow.down"
            onPress={() => void run("Pull", () => api.pull())}
          >
            Pull
          </Stack.Toolbar.MenuAction>
          <Stack.Toolbar.MenuAction
            icon="arrow.up"
            onPress={() => void run("Push", () => api.push())}
          >
            Push
          </Stack.Toolbar.MenuAction>
          <Stack.Toolbar.MenuAction
            icon="arrow.triangle.branch"
            onPress={switchBranch}
          >
            Branches…
          </Stack.Toolbar.MenuAction>
          <Stack.Toolbar.MenuAction
            icon="arrow.triangle.pull"
            onPress={() =>
              router.push({
                pathname: "/agent/[id]/create-pr",
                params: { id: agentPath, cwd },
              })
            }
          >
            Create Pull Request…
          </Stack.Toolbar.MenuAction>
          <Stack.Toolbar.MenuAction
            icon="plus.circle"
            disabled={unstaged.length === 0}
            onPress={() =>
              void run("Stage All", () => api.stage("stage"), { quiet: true })
            }
          >
            Stage All
          </Stack.Toolbar.MenuAction>
          <Stack.Toolbar.MenuAction
            icon="minus.circle"
            disabled={staged.length === 0}
            onPress={() =>
              void run("Unstage All", () => api.stage("unstage"), {
                quiet: true,
              })
            }
          >
            Unstage All
          </Stack.Toolbar.MenuAction>
          <Stack.Toolbar.MenuAction
            icon="trash"
            destructive
            disabled={files.length === 0}
            onPress={() => confirmDiscard()}
          >
            Discard All Changes
          </Stack.Toolbar.MenuAction>
        </Stack.Toolbar.Menu>
      </Stack.Toolbar>
      <KeyboardAvoidingView behavior="padding" style={styles.screen}>
        <ScrollView
          style={styles.screen}
          contentInsetAdjustmentBehavior="automatic"
          keyboardDismissMode="interactive"
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => {
                setRefreshing(true)
                reload()
                setTimeout(() => setRefreshing(false), 500)
              }}
            />
          }
        >
          <GroupSection>
            <GroupRow
              icon="arrow.triangle.branch"
              title={git?.branch ?? git?.label ?? "Detached HEAD"}
              {...(track ? { detail: track } : {})}
              {...(git?.detached && git.revision
                ? { subtitle: `Detached at ${git.revision}` }
                : {})}
              chevron
              onPress={switchBranch}
              accessibilityLabel={`Branch ${git?.branch ?? ""}, ${git?.title ?? ""}`}
            />
          </GroupSection>

          {files.length > 0 ? (
            <GroupSection header="Commit">
              <View style={styles.commitBox}>
                <TextInput
                  value={message}
                  onChangeText={setMessage}
                  placeholder="Message"
                  placeholderTextColor={colors.tertiaryLabel}
                  multiline
                  style={styles.message}
                  accessibilityLabel="Commit message"
                />
                <Pressable
                  onPress={() => void generate()}
                  disabled={Boolean(busy)}
                  hitSlop={8}
                  style={styles.sparkle}
                  accessibilityLabel="Write a commit message"
                >
                  <SymbolView
                    name="sparkles"
                    size={18}
                    tintColor={busy ? colors.tertiaryLabel : colors.tint}
                  />
                </Pressable>
              </View>
              {staged.length > 0 && unstaged.length > 0 ? (
                <GroupRow
                  title="Include Unstaged Changes"
                  accessory={
                    <Switch
                      value={includeUnstaged}
                      onValueChange={setIncludeUnstaged}
                    />
                  }
                />
              ) : null}
              <View style={styles.commitButtons}>
                <Pressable
                  disabled={!message.trim() || Boolean(busy)}
                  onPress={() => void commit(false)}
                  style={({ pressed }) => [
                    styles.button,
                    styles.buttonPlain,
                    (pressed || !message.trim() || busy) && styles.dim,
                  ]}
                >
                  <Text style={[styles.buttonText, { color: colors.tint }]}>
                    Commit
                  </Text>
                </Pressable>
                <Pressable
                  disabled={!message.trim() || Boolean(busy)}
                  onPress={() => void commit(true)}
                  style={({ pressed }) => [
                    styles.button,
                    styles.buttonProminent,
                    (pressed || !message.trim() || busy) && styles.dim,
                  ]}
                >
                  <Text style={[styles.buttonText, { color: "white" }]}>
                    Commit and Push
                  </Text>
                </Pressable>
              </View>
            </GroupSection>
          ) : null}

          {staged.length > 0 ? (
            <GroupSection
              header={`Staged · ${staged.length}`}
              trailing={
                <Pressable
                  hitSlop={8}
                  onPress={() =>
                    void run("Unstage All", () => api.stage("unstage"), {
                      quiet: true,
                    })
                  }
                >
                  <Text style={styles.headerAction}>Unstage All</Text>
                </Pressable>
              }
            >
              {staged.map((file) => fileRow(file, true))}
            </GroupSection>
          ) : null}

          {unstaged.length > 0 ? (
            <GroupSection
              header={`${staged.length > 0 ? "Not Staged" : "Changes"} · ${unstaged.length}`}
              footer="Touch and hold a file to stage or discard it."
              trailing={
                <Pressable
                  hitSlop={8}
                  onPress={() =>
                    void run("Stage All", () => api.stage("stage"), {
                      quiet: true,
                    })
                  }
                >
                  <Text style={styles.headerAction}>Stage All</Text>
                </Pressable>
              }
            >
              {unstaged.map((file) => fileRow(file, false))}
            </GroupSection>
          ) : null}

          {files.length === 0 && changes.data ? (
            <GroupSection footer="The working tree is clean.">
              <GroupRow
                icon="checkmark.circle"
                iconColor={colors.green}
                title="No Changes"
              />
            </GroupSection>
          ) : null}

          {changes.data && changes.data.commits.length > 0 ? (
            <GroupSection
              header={
                changes.data.commitsTotal
                  ? `Commits · ${changes.data.commitsTotal}`
                  : "Commits"
              }
              trailing={
                <Pressable
                  hitSlop={8}
                  onPress={() =>
                    router.push({
                      pathname: "/agent/[id]/commits",
                      params: { id: agentPath, cwd },
                    })
                  }
                  accessibilityRole="button"
                >
                  <Text style={styles.headerAction}>Search</Text>
                </Pressable>
              }
            >
              {[
                ...changes.data.commits.map(commitRow),
                ...(changes.data.commitsHasMore
                  ? [
                      <GroupRow
                        key="more"
                        title="Show More"
                        onPress={() => setCommitsLimit((limit) => limit + 30)}
                      />,
                    ]
                  : []),
              ]}
            </GroupSection>
          ) : null}
          <View style={{ height: 48 }} />
        </ScrollView>
      </KeyboardAvoidingView>
    </>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.groupedBackground },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 12,
    backgroundColor: colors.groupedBackground,
  },
  empty: { ...type.subheadline, color: colors.secondaryLabel },
  error: {
    ...type.footnote,
    color: colors.red,
    marginHorizontal: 32,
    textAlign: "center",
  },
  headerAction: { ...type.footnote, color: colors.tint, fontWeight: "600" },
  commitBox: {
    flexDirection: "row",
    alignItems: "flex-start",
    paddingLeft: 16,
    paddingRight: 12,
    paddingVertical: 10,
    backgroundColor: colors.secondaryGroupedBackground,
  },
  message: {
    flex: 1,
    ...type.body,
    color: colors.label,
    minHeight: 66,
    maxHeight: 160,
    paddingTop: 0,
  },
  sparkle: { padding: 4 },
  commitButtons: {
    flexDirection: "row",
    gap: 10,
    padding: 12,
    backgroundColor: colors.secondaryGroupedBackground,
  },
  button: {
    flex: 1,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
  },
  buttonPlain: { backgroundColor: colors.tertiaryFill },
  buttonProminent: { backgroundColor: colors.tint },
  buttonText: { ...type.headline },
  dim: { opacity: 0.45 },
})
