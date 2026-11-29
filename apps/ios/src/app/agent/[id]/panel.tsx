/**
 * The Agent panel of the web, as a screen: the agent's plan, background
 * jobs, timers and watches, subagents, browser, scratchpad, tool profile,
 * and instructions. It opens from the conversation header.
 */
import * as Haptics from "@/lib/haptics"
import { router, Stack, useLocalSearchParams } from "expo-router"
import type { SFSymbol } from "expo-symbols"
import { useEffect, useState } from "react"
import {
  ActionSheetIOS,
  ActivityIndicator,
  Alert,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native"

import { plainText, projectName, relativeTime } from "@/lib/format"
import {
  jobRunning,
  usePanel,
  type PanelJob,
  type Subagent,
  type TimerItem,
  type TodoItem,
  type TodoStatus,
} from "@/lib/use-panel"
import { onGitChanged } from "@/lib/events"
import { useLoad, useWorkspace } from "@/lib/workspace"
import { GroupRow, GroupSection } from "@/ui/grouped"
import { ContextMenuRow } from "@/ui/menu"
import { colors, type } from "@/ui/theme"

const TODO_ICONS: Record<TodoStatus, { icon: SFSymbol; color: unknown }> = {
  pending: { icon: "circle", color: colors.tertiaryLabel },
  active: { icon: "circle.lefthalf.filled", color: colors.tint },
  done: { icon: "checkmark.circle.fill", color: colors.green },
  blocked: { icon: "exclamationmark.circle.fill", color: colors.orange },
}

const TODO_LABELS: Record<TodoStatus, string> = {
  pending: "To Do",
  active: "In Progress",
  done: "Done",
  blocked: "Blocked",
}

/** A tap moves an item on: to do, in progress, done, and back. */
const NEXT_STATUS: Record<TodoStatus, TodoStatus> = {
  pending: "active",
  active: "done",
  done: "pending",
  blocked: "active",
}

function errorText(reason: unknown) {
  return reason instanceof Error ? reason.message : String(reason)
}

function bytes(value: number) {
  if (value < 1024) return `${value} B`
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`
  return `${(value / 1024 / 1024).toFixed(1)} MB`
}

function jobDetail(job: PanelJob) {
  if (job.waiting) return "Waits for input"
  switch (job.status) {
    case "running":
      return "Running"
    case "exited":
      return job.exitCode ? `Exit ${job.exitCode}` : "Done"
    case "stopped":
      return "Stopped"
    case "lost":
      return "Lost"
    case "failed":
      return "Failed"
  }
}

function timerDetail(item: TimerItem, now: number) {
  if (item.status !== "pending")
    return item.status === "done"
      ? "Done"
      : item.status === "cancelled"
        ? "Cancelled"
        : "Timed out"
  if (item.nextAt) {
    const seconds = Math.max(0, Math.round((item.nextAt - now) / 1000))
    if (seconds < 60) return `in ${seconds}s`
    if (seconds < 3600) return `in ${Math.round(seconds / 60)}m`
    return `in ${Math.round(seconds / 3600)}h`
  }
  return item.kind === "watch" ? "Watching" : "Waiting"
}

/** Re-render every second, for countdowns. */
function useNow(active: boolean) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    if (!active) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [active])
  return now
}

export default function PanelScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const agentPath = String(id)
  const { state, error, reload, api } = usePanel(agentPath)
  const [refreshing, setRefreshing] = useState(false)
  const [profiles, setProfiles] = useState<
    Array<{ name: string; description?: string }>
  >([])
  const now = useNow(Boolean(state?.timers.some((t) => t.status === "pending")))
  const workspace = useWorkspace()
  const git = useLoad(() => workspace.api.status(), [workspace.api])
  useEffect(
    () =>
      onGitChanged((cwd) => {
        if (cwd === workspace.cwd) git.reload()
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [workspace.cwd]
  )
  const openWorkspace = (screen: "terminal" | "files" | "changes" | "github") =>
    router.push({
      pathname: `/agent/[id]/${screen}`,
      params: { id: agentPath, cwd: workspace.cwd },
    })

  useEffect(() => {
    void api
      .profiles()
      .then((result) => setProfiles(result.profiles))
      .catch(() => undefined)
  }, [api])

  const run = (action: Promise<unknown>, failure: string) =>
    void action
      .then(() => reload())
      .catch((reason: unknown) => Alert.alert(failure, errorText(reason)))

  const todoChange = (body: Record<string, unknown>) =>
    run(api.todo(body), "Could not change the plan")

  const addTodo = () =>
    Alert.prompt("Add to the Plan", undefined, (text) => {
      if (text?.trim()) todoChange({ op: "add", text: text.trim() })
    })

  const todoActions = (item: TodoItem) => {
    const statuses: TodoStatus[] = ["pending", "active", "done", "blocked"]
    const options = [
      ...statuses.map((status) => TODO_LABELS[status]),
      "Edit…",
      "Remove",
      "Cancel",
    ]
    ActionSheetIOS.showActionSheetWithOptions(
      {
        title: item.text,
        options,
        destructiveButtonIndex: statuses.length + 1,
        cancelButtonIndex: statuses.length + 2,
      },
      (index) => {
        if (index < statuses.length)
          todoChange({ op: "update", id: item.id, status: statuses[index] })
        else if (index === statuses.length)
          Alert.prompt(
            "Edit",
            undefined,
            (text) => {
              if (text?.trim())
                todoChange({ op: "update", id: item.id, text: text.trim() })
            },
            "plain-text",
            item.text
          )
        else if (index === statuses.length + 1)
          todoChange({ op: "remove", id: item.id })
      }
    )
  }

  const timerActions = (item: TimerItem) => {
    if (item.status !== "pending") return
    Alert.alert(
      item.kind === "watch" ? "Stop watching?" : "Cancel the timer?",
      item.label,
      [
        { text: "Keep", style: "cancel" },
        {
          text: item.kind === "watch" ? "Stop" : "Cancel Timer",
          style: "destructive",
          onPress: () =>
            run(api.cancelTimer(item.id), "Could not cancel the timer"),
        },
      ]
    )
  }

  const subagentActions = (agent: Subagent) => {
    const options = ["Open", ...(agent.busy ? ["Stop"] : []), "Cancel"]
    ActionSheetIOS.showActionSheetWithOptions(
      {
        title: agent.title,
        options,
        destructiveButtonIndex: agent.busy ? 1 : undefined,
        cancelButtonIndex: options.length - 1,
      },
      (index) => {
        if (index === 0) openAgent(agent)
        if (agent.busy && index === 1)
          run(api.stopAgent(`smith:${agent.id}`), "Could not stop the agent")
      }
    )
  }

  const openAgent = (agent: Subagent) =>
    router.push({
      pathname: "/agent/[id]",
      params: { id: `smith:${agent.id}`, title: agent.title },
    })

  if (!state)
    return (
      <View style={styles.center}>
        {error ? (
          <Text style={styles.error}>{error}</Text>
        ) : (
          <ActivityIndicator />
        )}
      </View>
    )

  const doneCount = state.todo.filter((item) => item.status === "done").length

  return (
    <>
      <Stack.Screen options={{ title: "Agent" }} />
      <ScrollView
        style={styles.screen}
        contentInsetAdjustmentBehavior="automatic"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={async () => {
              setRefreshing(true)
              await reload()
              setRefreshing(false)
            }}
          />
        }
      >
        <GroupSection header="Workspace">
          <GroupRow
            icon="terminal"
            title="Terminal"
            chevron
            onPress={() => openWorkspace("terminal")}
          />
          <GroupRow
            icon="folder"
            title="Files"
            chevron
            onPress={() => openWorkspace("files")}
          />
          <GroupRow
            icon="arrow.triangle.branch"
            title="Changes"
            {...(git.data?.gitStatus?.inline
              ? { detail: git.data.gitStatus.inline }
              : git.data && !git.data.gitStatus
                ? { detail: "No git" }
                : {})}
            chevron
            onPress={() => openWorkspace("changes")}
          />
          <GroupRow
            icon="chevron.left.forwardslash.chevron.right"
            title="GitHub"
            chevron
            onPress={() => openWorkspace("github")}
          />
        </GroupSection>

        <GroupSection
          header={
            state.todo.length > 0
              ? `Plan · ${doneCount} of ${state.todo.length} done`
              : "Plan"
          }
          footer={
            state.todo.length > 0
              ? "Tap an item to move it on; touch and hold for more."
              : "The agent's to-do list. It shows here when the agent makes one."
          }
          trailing={
            <View style={styles.trailing}>
              {doneCount > 0 ? (
                <Pressable
                  onPress={() => todoChange({ op: "clear", scope: "done" })}
                  hitSlop={8}
                >
                  <Text style={styles.headerAction}>Clear Done</Text>
                </Pressable>
              ) : null}
              <Pressable onPress={addTodo} hitSlop={8}>
                <Text style={styles.headerAction}>Add</Text>
              </Pressable>
            </View>
          }
        >
          {state.todo.map((item) => {
            const icon = TODO_ICONS[item.status]
            return (
              <GroupRow
                key={item.id}
                icon={icon.icon}
                iconColor={icon.color as never}
                title={item.text}
                titleLines={3}
                {...(item.note ? { subtitle: item.note } : {})}
                onPress={() => {
                  void Haptics.selectionAsync()
                  todoChange({
                    op: "update",
                    id: item.id,
                    status: NEXT_STATUS[item.status],
                  })
                }}
                onLongPress={() => todoActions(item)}
                accessibilityLabel={`${item.text}, ${TODO_LABELS[item.status]}`}
              />
            )
          })}
        </GroupSection>

        {state.jobs.length > 0 ? (
          <GroupSection header="Background Jobs">
            {state.jobs.map((job) => (
              <GroupRow
                key={job.id}
                {...(jobRunning(job)
                  ? { iconNode: <ActivityIndicator size="small" /> }
                  : {
                      icon: (job.status === "exited" && !job.exitCode
                        ? "checkmark.circle"
                        : "xmark.circle") as SFSymbol,
                      iconColor:
                        job.status === "exited" && !job.exitCode
                          ? colors.green
                          : colors.secondaryLabel,
                    })}
                title={job.name}
                subtitle={job.command}
                subtitleLines={1}
                detail={jobDetail(job)}
                chevron
                onPress={() =>
                  router.push({
                    pathname: "/agent/[id]/job",
                    params: { id: agentPath, jobId: job.id, name: job.name },
                  })
                }
              />
            ))}
          </GroupSection>
        ) : null}

        {state.timers.length > 0 ? (
          <GroupSection header="Timers and Watches">
            {state.timers.map((item) => (
              <GroupRow
                key={item.id}
                icon={item.kind === "watch" ? "eye" : "timer"}
                iconColor={
                  item.status === "pending" ? colors.tint : colors.tertiaryLabel
                }
                title={item.label}
                subtitle={[
                  item.message !== item.label ? item.message : "",
                  item.every ? `every ${item.every}` : "",
                  item.cron ? `cron ${item.cron}` : "",
                  item.runs > 0 ? `${item.runs} runs` : "",
                ]
                  .filter(Boolean)
                  .join(" · ")}
                detail={timerDetail(item, now)}
                onLongPress={() => timerActions(item)}
                {...(item.status === "pending"
                  ? { onPress: () => timerActions(item) }
                  : {})}
              />
            ))}
          </GroupSection>
        ) : null}

        {state.subagents.length > 0 ? (
          <GroupSection header="Subagents">
            {state.subagents.map((agent) => (
              <GroupRow
                key={agent.id}
                {...(agent.busy && !agent.needsInput
                  ? { iconNode: <ActivityIndicator size="small" /> }
                  : {
                      icon: (agent.needsInput
                        ? "questionmark.bubble.fill"
                        : agent.waiting
                          ? "hourglass"
                          : "person.crop.circle") as SFSymbol,
                      iconColor: agent.needsInput
                        ? colors.orange
                        : colors.secondaryLabel,
                    })}
                title={agent.title}
                subtitle={
                  agent.waiting
                    ? `⏳ ${agent.waiting}`
                    : agent.lastMessagePreview
                      ? plainText(agent.lastMessagePreview)
                      : projectName(agent.cwd)
                }
                detail={
                  agent.lastMessageAt
                    ? relativeTime(new Date(agent.lastMessageAt).toISOString())
                    : undefined
                }
                chevron
                onPress={() => openAgent(agent)}
                onLongPress={() => subagentActions(agent)}
              />
            ))}
          </GroupSection>
        ) : null}

        <GroupSection
          header="Browser"
          footer="The agent's browser, live. Log in or click for the agent when it asks."
        >
          <GroupRow
            icon="safari"
            title="Agent Browser"
            chevron
            onPress={() =>
              router.push({
                pathname: "/agent/[id]/browser",
                params: { id: agentPath },
              })
            }
          />
        </GroupSection>

        {state.scratch.length > 0 ? (
          <GroupSection
            header="Scratchpad"
            footer="Large tool output that the agent reads in parts. Touch and hold an entry to delete it."
            trailing={
              <Pressable
                onPress={() =>
                  Alert.alert("Delete all scratch entries?", undefined, [
                    { text: "Cancel", style: "cancel" },
                    {
                      text: "Delete All",
                      style: "destructive",
                      onPress: () =>
                        run(api.deleteScratch("all"), "Could not delete"),
                    },
                  ])
                }
                hitSlop={8}
              >
                <Text style={styles.headerAction}>Clear All</Text>
              </Pressable>
            }
          >
            {state.scratch.map((entry) => (
              <GroupRow
                key={entry.id}
                icon="doc.text"
                title={entry.name}
                subtitle={[
                  entry.source,
                  `${entry.lines} lines`,
                  bytes(entry.bytes),
                ]
                  .filter(Boolean)
                  .join(" · ")}
                chevron
                onLongPress={() =>
                  ActionSheetIOS.showActionSheetWithOptions(
                    {
                      title: entry.name,
                      options: ["Delete", "Cancel"],
                      destructiveButtonIndex: 0,
                      cancelButtonIndex: 1,
                    },
                    (index) => {
                      if (index === 0)
                        run(api.deleteScratch(entry.id), "Could not delete")
                    }
                  )
                }
                onPress={() =>
                  router.push({
                    pathname: "/agent/[id]/doc",
                    params: {
                      id: agentPath,
                      kind: "scratch",
                      key: entry.id,
                      title: entry.name,
                    },
                  })
                }
              />
            ))}
          </GroupSection>
        ) : null}

        <GroupSection header="Tools">
          <ContextMenuRow
            tap
            title="Tool Profile"
            items={profiles.map((profile) => ({
              title: profile.name,
              checked: profile.name === (state.profile ?? "full"),
              onPress: () =>
                run(
                  api.setProfile(profile.name),
                  "Could not change the profile"
                ),
            }))}
          >
            <GroupRow
              icon="wrench.and.screwdriver"
              title="Profile"
              detail={state.profile ?? "full"}
              chevron
            />
          </ContextMenuRow>
        </GroupSection>

        <GroupSection header="Instructions">
          {(state.instructions?.files ?? []).map((file) => (
            <GroupRow
              key={file.path}
              icon="doc.plaintext"
              title={file.path.split("/").pop() ?? file.path}
              subtitle={file.path}
              subtitleLines={1}
              chevron
              onPress={() =>
                router.push({
                  pathname: "/agent/[id]/doc",
                  params: {
                    id: agentPath,
                    kind: "instruction",
                    key: file.path,
                    title: file.path.split("/").pop() ?? file.path,
                  },
                })
              }
            />
          ))}
          <GroupRow
            icon="text.alignleft"
            title="System Prompt"
            chevron
            onPress={() =>
              router.push({
                pathname: "/agent/[id]/prompt",
                params: { id: agentPath },
              })
            }
          />
        </GroupSection>
        <View style={{ height: 40 }} />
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
  error: { ...type.footnote, color: colors.red, marginHorizontal: 32 },
  trailing: { flexDirection: "row", gap: 16 },
  headerAction: { ...type.footnote, color: colors.tint, fontWeight: "600" },
})
