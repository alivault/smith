/**
 * A GitHub Actions run: its jobs and their steps, a job's log, and rerun
 * or cancel.
 */
import * as Haptics from "@/lib/haptics"
import { router, Stack, useLocalSearchParams } from "expo-router"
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
import { resultIcon, useGithub } from "@/lib/github"
import { useLoad } from "@/lib/workspace"
import { GroupRow, GroupSection } from "@/ui/grouped"
import { colors, type } from "@/ui/theme"

function duration(start: string, end: string) {
  const ms = Date.parse(end) - Date.parse(start)
  if (!Number.isFinite(ms) || ms < 0) return ""
  const seconds = Math.round(ms / 1000)
  return seconds < 60
    ? `${seconds}s`
    : `${Math.floor(seconds / 60)}m ${seconds % 60}s`
}

export default function RunScreen() {
  const params = useLocalSearchParams<{ number: string; title?: string }>()
  const id = Number(params.number)
  const { agentPath, cwd, api } = useGithub()
  const run = useLoad(() => api.run(id), [api, id])
  const [busy, setBusy] = useState(false)
  const [refreshing, setRefreshing] = useState(false)

  const act = async (label: string, action: () => Promise<unknown>) => {
    setBusy(true)
    try {
      await action()
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
      run.reload()
    } catch (reason) {
      Alert.alert(
        `${label} failed`,
        reason instanceof Error ? reason.message : String(reason)
      )
    } finally {
      setBusy(false)
    }
  }

  const data = run.data
  if (!data)
    return (
      <View style={styles.center}>
        <Stack.Screen options={{ title: params.title ?? "Run" }} />
        {run.error ? (
          <Text style={styles.error}>{run.error}</Text>
        ) : (
          <ActivityIndicator />
        )}
      </View>
    )
  const result = resultIcon(data.status, data.conclusion)
  const running = data.status !== "completed"
  const failed = (data.jobs ?? []).some((job) => job.conclusion === "failure")

  return (
    <>
      <Stack.Screen options={{ title: data.workflowName || data.name }} />
      <Stack.Toolbar placement="right">
        {busy ? (
          <Stack.Toolbar.View>
            <ActivityIndicator />
          </Stack.Toolbar.View>
        ) : null}
        <Stack.Toolbar.Menu icon="ellipsis" accessibilityLabel="Actions">
          {running ? (
            <Stack.Toolbar.MenuAction
              icon="stop.circle"
              destructive
              onPress={() => void act("Cancel", () => api.cancelRun(id))}
            >
              Cancel Run
            </Stack.Toolbar.MenuAction>
          ) : null}
          {!running && failed ? (
            <Stack.Toolbar.MenuAction
              icon="arrow.clockwise"
              onPress={() => void act("Rerun", () => api.rerun(id, true))}
            >
              Rerun Failed Jobs
            </Stack.Toolbar.MenuAction>
          ) : null}
          {!running ? (
            <Stack.Toolbar.MenuAction
              icon="arrow.clockwise.circle"
              onPress={() => void act("Rerun", () => api.rerun(id, false))}
            >
              Rerun All Jobs
            </Stack.Toolbar.MenuAction>
          ) : null}
          <Stack.Toolbar.MenuAction
            icon="safari"
            onPress={() => void Linking.openURL(data.url)}
          >
            Open on GitHub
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
              run.reload()
              setTimeout(() => setRefreshing(false), 600)
            }}
          />
        }
      >
        <GroupSection>
          <GroupRow
            icon={result.icon}
            iconColor={result.color}
            title={data.displayTitle || data.name}
            titleLines={3}
            subtitle={[
              data.headBranch,
              data.event,
              data.headSha.slice(0, 7),
              relativeTime(data.createdAt),
            ]
              .filter(Boolean)
              .join(" · ")}
          />
        </GroupSection>
        {(data.jobs ?? []).map((job) => {
          const jobResult = resultIcon(job.status, job.conclusion)
          return (
            <GroupSection
              key={job.databaseId}
              header={`${job.name}${job.completedAt ? ` · ${duration(job.startedAt, job.completedAt)}` : ""}`}
            >
              {[
                <GroupRow
                  key="log"
                  icon={jobResult.icon}
                  iconColor={jobResult.color}
                  title="Log"
                  chevron
                  onPress={() =>
                    router.push({
                      pathname: "/agent/[id]/run-log",
                      params: {
                        id: agentPath,
                        cwd,
                        run: String(id),
                        job: String(job.databaseId),
                        title: job.name,
                        url: job.url,
                      },
                    })
                  }
                />,
                ...job.steps.map((step) => {
                  const stepResult = resultIcon(step.status, step.conclusion)
                  return (
                    <GroupRow
                      key={step.number}
                      icon={stepResult.icon}
                      iconColor={stepResult.color}
                      title={step.name}
                    />
                  )
                }),
              ]}
            </GroupSection>
          )
        })}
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
})
