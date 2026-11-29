/**
 * A pull request: its state, branches, description, checks, files, reviews
 * and comments, and the web's actions (comment, review, merge, close or
 * reopen, draft or ready, rerun failed checks), review threads (reply,
 * resolve), and Check Out (switch the project, or a new worktree with a new
 * agent). Files open the diff.
 */
import * as Haptics from "@/lib/haptics"
import { router, Stack, useLocalSearchParams } from "expo-router"
import { useState } from "react"
import {
  ActionSheetIOS,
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
import { navigateToAgent } from "@/lib/layout"
import { resultIcon, useGithub, type GhPr } from "@/lib/github"
import { splitPath, useLoad } from "@/lib/workspace"
import { CommentCard } from "@/ui/comment-card"
import { StatusBadge } from "@/ui/git"
import { GroupRow, GroupSection } from "@/ui/grouped"
import { Markdown } from "@/ui/markdown"
import { ThreadCard } from "@/ui/pr-thread"
import { colors, type } from "@/ui/theme"

function errorText(reason: unknown) {
  return reason instanceof Error ? reason.message : String(reason)
}

function stateLabel(pr: GhPr) {
  if (pr.state === "MERGED") return { text: "Merged", color: colors.indigo }
  if (pr.state === "CLOSED") return { text: "Closed", color: colors.red }
  if (pr.isDraft) return { text: "Draft", color: colors.gray }
  return { text: "Open", color: colors.green }
}

/** Ask for text with a native prompt; resolves undefined on cancel. */
function promptText(title: string, message?: string) {
  return new Promise<string | undefined>((resolve) =>
    Alert.prompt(
      title,
      message,
      [
        { text: "Cancel", style: "cancel", onPress: () => resolve(undefined) },
        { text: "Send", onPress: (text?: string) => resolve(text) },
      ],
      "plain-text"
    )
  )
}

export default function PullRequestScreen() {
  const params = useLocalSearchParams<{ number: string; title?: string }>()
  const number = Number(params.number)
  const { agentPath, cwd, api } = useGithub()
  const [busy, setBusy] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const pr = useLoad(() => api.pr(number), [api, number])

  const act = async (label: string, action: () => Promise<unknown>) => {
    setBusy(true)
    try {
      await action()
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
      pr.reload()
    } catch (reason) {
      Alert.alert(`${label} failed`, errorText(reason))
    } finally {
      setBusy(false)
    }
  }

  const comment = async () => {
    const text = await promptText("Comment", `On #${number}`)
    if (text?.trim()) void act("Comment", () => api.commentPr(number, text))
  }

  const review = () =>
    ActionSheetIOS.showActionSheetWithOptions(
      {
        title: "Review",
        options: ["Approve", "Request Changes", "Comment", "Cancel"],
        cancelButtonIndex: 3,
      },
      async (index) => {
        const event = (["APPROVE", "REQUEST_CHANGES", "COMMENT"] as const)[
          index
        ]
        if (!event) return
        const body =
          event === "APPROVE"
            ? ((await promptText("Approve", "An optional comment.")) ?? null)
            : await promptText(
                event === "COMMENT" ? "Review Comment" : "Request Changes",
                "What should change?"
              )
        if (body === undefined) return
        void act("Review", () => api.review(number, event, body ?? ""))
      }
    )

  const merge = async () => {
    setBusy(true)
    let info
    try {
      info = await api.mergeInfo(number)
    } catch (reason) {
      Alert.alert("Could not merge", errorText(reason))
      return
    } finally {
      setBusy(false)
    }
    const labels: Record<string, string> = {
      merge: "Create a Merge Commit",
      squash: "Squash and Merge",
      rebase: "Rebase and Merge",
    }
    const methods = [...info.allowed].sort((a) =>
      a === info.defaultMethod ? -1 : 1
    )
    ActionSheetIOS.showActionSheetWithOptions(
      {
        title: `Merge #${number}`,
        message:
          info.mergeable === "CONFLICTING"
            ? "This pull request has conflicts."
            : info.mergeStateStatus === "BLOCKED"
              ? "Required checks or reviews are missing."
              : undefined,
        options: [...methods.map((method) => labels[method]!), "Cancel"],
        cancelButtonIndex: methods.length,
      },
      (index) => {
        const method = methods[index]
        if (method) void act("Merge", () => api.merge(number, method))
      }
    )
  }

  // Check out the branch, as the web's Check Out dialog: switch the project
  // (when it is clean and the branch is not in another worktree), or a new
  // worktree with a new agent.
  const checkout = async () => {
    setBusy(true)
    let info
    try {
      info = await api.checkoutInfo(number)
    } catch (reason) {
      Alert.alert("Could not check out", errorText(reason))
      return
    } finally {
      setBusy(false)
    }
    const onBranch = info.current === info.branch
    const blocked = info.dirty
      ? `The project (${info.current || "detached"}) has uncommitted changes, so it cannot switch.`
      : info.worktree
        ? `${info.branch} is checked out in ${info.worktree}.`
        : ""
    const options = [
      ...(onBranch || blocked ? [] : [`Switch the Project to ${info.branch}`]),
      ...(info.worktree ? [] : ["New Worktree and Agent"]),
      "Cancel",
    ]
    ActionSheetIOS.showActionSheetWithOptions(
      {
        title: `Check Out #${number}`,
        message: onBranch
          ? `The project is on ${info.branch} already.`
          : blocked ||
            `Switch the project from ${info.current || "a detached HEAD"} to ${info.branch}, or work on it in a new worktree with a new agent.`,
        options,
        cancelButtonIndex: options.length - 1,
      },
      (index) => {
        const choice = options[index]
        if (!choice || choice === "Cancel") return
        const mode = choice.startsWith("Switch") ? "switch" : "worktree"
        void act("Check out", async () => {
          const result = await api.checkout(number, mode)
          if (result.note) Alert.alert("Checked out", result.note)
          if (result.mode === "switch")
            Alert.alert(
              "Checked Out",
              `The project is on ${result.branch} now.`
            )
          else if (result.agentPath)
            navigateToAgent({
              id: result.agentPath,
              title: `PR #${number}`,
            })
        })
      }
    )
  }

  const data = pr.data
  if (!data)
    return (
      <View style={styles.center}>
        <Stack.Screen options={{ title: `#${number}` }} />
        {pr.error ? (
          <Text style={styles.error}>{pr.error}</Text>
        ) : (
          <ActivityIndicator />
        )}
      </View>
    )

  const state = stateLabel(data)
  const open = data.state === "OPEN"
  const timeline = [
    ...data.reviews
      .filter((entry) => entry.state !== "PENDING")
      .map((entry) => ({
        key: entry.id,
        at: entry.submittedAt,
        node: (
          <CommentCard
            key={entry.id}
            comment={{
              author: entry.author,
              body: entry.body,
              createdAt: entry.submittedAt,
            }}
            badge={
              entry.state === "APPROVED"
                ? "approved"
                : entry.state === "CHANGES_REQUESTED"
                  ? "requested changes"
                  : "reviewed"
            }
          />
        ),
      })),
    ...data.comments.map((entry) => ({
      key: entry.id,
      at: entry.createdAt,
      node: <CommentCard key={entry.id} comment={entry} />,
    })),
  ].sort((a, b) => a.at.localeCompare(b.at))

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
            onPress={() => void comment()}
          >
            Comment…
          </Stack.Toolbar.MenuAction>
          {open ? (
            <Stack.Toolbar.MenuAction icon="checkmark.seal" onPress={review}>
              Review…
            </Stack.Toolbar.MenuAction>
          ) : null}
          {open && !data.isDraft ? (
            <Stack.Toolbar.MenuAction
              icon="arrow.triangle.merge"
              onPress={() => void merge()}
            >
              Merge…
            </Stack.Toolbar.MenuAction>
          ) : null}
          {open ? (
            <Stack.Toolbar.MenuAction
              icon={data.isDraft ? "checkmark.circle" : "pencil.circle"}
              onPress={() =>
                void act(data.isDraft ? "Ready" : "Draft", () =>
                  api.setDraft(number, !data.isDraft)
                )
              }
            >
              {data.isDraft ? "Ready for Review" : "Convert to Draft"}
            </Stack.Toolbar.MenuAction>
          ) : null}
          {data.checks.failed > 0 ? (
            <Stack.Toolbar.MenuAction
              icon="arrow.clockwise"
              onPress={() => void act("Rerun", () => api.rerunFailed(number))}
            >
              Rerun Failed Checks
            </Stack.Toolbar.MenuAction>
          ) : null}
          {open ? (
            <Stack.Toolbar.MenuAction
              icon="arrow.down.circle"
              onPress={() => void checkout()}
            >
              Check Out…
            </Stack.Toolbar.MenuAction>
          ) : null}
          <Stack.Toolbar.MenuAction
            icon="safari"
            onPress={() => void Linking.openURL(data.url)}
          >
            Open on GitHub
          </Stack.Toolbar.MenuAction>
          {data.state !== "MERGED" ? (
            <Stack.Toolbar.MenuAction
              icon={open ? "xmark.circle" : "arrow.uturn.backward.circle"}
              destructive={open}
              onPress={() =>
                Alert.alert(
                  open ? `Close #${number}?` : `Reopen #${number}?`,
                  undefined,
                  [
                    { text: "Cancel", style: "cancel" },
                    {
                      text: open ? "Close" : "Reopen",
                      style: open ? "destructive" : "default",
                      onPress: () =>
                        void act(open ? "Close" : "Reopen", () =>
                          api.setPrOpen(number, !open)
                        ),
                    },
                  ]
                )
              }
            >
              {open ? "Close Pull Request" : "Reopen Pull Request"}
            </Stack.Toolbar.MenuAction>
          ) : null}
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
              pr.reload()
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
            <View style={[styles.state, { backgroundColor: state.color }]}>
              <Text style={styles.stateText}>{state.text}</Text>
            </View>
            <Text style={styles.meta} numberOfLines={2}>
              {data.author} wants to merge {data.headRefName} into{" "}
              {data.baseRefName}
            </Text>
          </View>
          <Text style={styles.meta}>
            <Text style={{ color: colors.addedText }}>+{data.additions}</Text>{" "}
            <Text style={{ color: colors.removedText }}>−{data.deletions}</Text>
            {` · ${data.changedFiles} files · opened ${relativeTime(data.createdAt)}`}
          </Text>
        </View>

        {data.body.trim() ? (
          <View style={styles.body}>
            <Markdown text={data.body} />
          </View>
        ) : null}

        {data.checkRuns.length > 0 ? (
          <GroupSection
            header={`Checks · ${data.checks.passed} passed${data.checks.failed ? `, ${data.checks.failed} failed` : ""}${data.checks.pending ? `, ${data.checks.pending} running` : ""}`}
          >
            {data.checkRuns.map((check) => {
              const result = resultIcon(check.state, check.bucket)
              return (
                <GroupRow
                  key={`${check.workflow}/${check.name}`}
                  icon={result.icon}
                  iconColor={result.color}
                  title={check.name}
                  subtitle={check.workflow || check.description}
                  subtitleLines={1}
                  chevron={Boolean(check.runId || check.link)}
                  onPress={() => {
                    if (check.runId)
                      router.push({
                        pathname: "/agent/[id]/run",
                        params: {
                          id: agentPath,
                          cwd,
                          number: check.runId,
                          title: check.workflow || check.name,
                        },
                      })
                    else if (check.link) void Linking.openURL(check.link)
                  }}
                />
              )
            })}
          </GroupSection>
        ) : null}

        <GroupSection header={`Files · ${data.files.length}`}>
          {[
            <GroupRow
              key="all"
              icon="doc.text.magnifyingglass"
              title="All Changes"
              chevron
              onPress={() =>
                router.push({
                  pathname: "/agent/[id]/pr-diff",
                  params: { id: agentPath, cwd, number: String(number) },
                })
              }
            />,
            ...data.files.slice(0, 50).map((file) => (
              <GroupRow
                key={file.path}
                iconNode={
                  <StatusBadge
                    status={
                      file.changeType === "ADDED"
                        ? "A "
                        : file.changeType === "DELETED"
                          ? "D "
                          : file.changeType === "RENAMED"
                            ? "R "
                            : "M "
                    }
                  />
                }
                title={splitPath(file.path).name}
                {...(splitPath(file.path).folder
                  ? { subtitle: splitPath(file.path).folder }
                  : {})}
                subtitleLines={1}
                detail={`+${file.additions} −${file.deletions}`}
                onPress={() =>
                  router.push({
                    pathname: "/agent/[id]/pr-diff",
                    params: {
                      id: agentPath,
                      cwd,
                      number: String(number),
                      path: file.path,
                    },
                  })
                }
              />
            )),
          ]}
        </GroupSection>

        {data.threads.length > 0 ? (
          <View style={styles.timeline}>
            <Text style={styles.sectionHeader}>
              {`REVIEW THREADS · ${data.threads.filter((thread) => !thread.isResolved).length} UNRESOLVED`}
            </Text>
            {data.threads.map((thread) => (
              <ThreadCard
                key={thread.id}
                thread={thread}
                canWrite
                onReply={async (target, body) => {
                  await api.replyToThread(target.id, body)
                  pr.reload()
                }}
                onResolve={async (target, resolved) => {
                  await api.resolveThread(target.id, resolved)
                  pr.reload()
                }}
              />
            ))}
          </View>
        ) : null}

        {timeline.length > 0 ? (
          <View style={styles.timeline}>
            <Text style={styles.sectionHeader}>CONVERSATION</Text>
            {timeline.map((entry) => entry.node)}
          </View>
        ) : null}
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
  body: {
    marginHorizontal: 16,
    marginTop: 16,
    padding: 16,
    borderRadius: 26,
    backgroundColor: colors.secondaryGroupedBackground,
  },
  timeline: { marginTop: 22, gap: 10 },
  sectionHeader: {
    ...type.footnote,
    color: colors.secondaryLabel,
    marginHorizontal: 36,
  },
})
