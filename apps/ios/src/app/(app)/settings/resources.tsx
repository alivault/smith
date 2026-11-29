/**
 * What uses memory on the shown machine (`/api/resources`): the server,
 * terminals, background jobs, and the agent browser. It loads again each
 * 5 s while it is open.
 */
import { router, Stack } from "expo-router"
import { useCallback, useEffect } from "react"
import { ActivityIndicator, ScrollView, StyleSheet } from "react-native"

import { formatBytes, useServerValue, useSettingsApi } from "@/lib/settings"
import { GroupRow, GroupSection } from "@/ui/grouped"
import { colors } from "@/ui/theme"

function duration(seconds: number) {
  if (seconds < 60) return `${Math.round(seconds)} s`
  if (seconds < 3600) return `${Math.round(seconds / 60)} min`
  if (seconds < 86_400) return `${Math.round(seconds / 3600)} h`
  return `${Math.round(seconds / 86_400)} d`
}

export default function ResourcesScreen() {
  const api = useSettingsApi()
  const load = useCallback(() => api.resources(), [api])
  const { value, error, reload } = useServerValue(load)

  useEffect(() => {
    const timer = setInterval(() => void reload(), 5000)
    return () => clearInterval(timer)
  }, [reload])

  return (
    <ScrollView
      style={styles.screen}
      contentInsetAdjustmentBehavior="automatic"
    >
      <Stack.Screen options={{ title: "Resources" }} />
      {!value ? (
        error ? (
          <GroupSection>
            <GroupRow
              icon="exclamationmark.triangle"
              iconColor={colors.orange}
              title="Could not load the resources"
              subtitle={error}
            />
          </GroupSection>
        ) : (
          <ActivityIndicator style={styles.loading} />
        )
      ) : (
        <>
          <GroupSection header="Machine">
            <GroupRow
              icon="memorychip"
              title="Memory Used"
              detail={`${formatBytes(value.machine.total - value.machine.free)} / ${formatBytes(value.machine.total)}`}
            />
          </GroupSection>
          <GroupSection header="Smith Server">
            <GroupRow
              icon="server.rack"
              title="Memory"
              detail={formatBytes(value.server.rss)}
            />
            <GroupRow
              icon="clock"
              title="Running"
              detail={duration(value.server.uptime)}
            />
            <GroupRow
              icon="number"
              title="Process"
              detail={String(value.server.pid)}
            />
          </GroupSection>
          <GroupSection
            header="Terminals"
            footer={`Backend: ${value.terminals.backend}. Saved output: ${formatBytes(value.terminals.backlogBytes)}.`}
          >
            <GroupRow
              icon="terminal"
              title="Shells"
              detail={String(value.terminals.shells)}
            />
            <GroupRow
              icon="gearshape.2"
              title="Jobs"
              detail={String(value.terminals.jobs)}
            />
            <GroupRow
              icon="xmark.circle"
              title="Ended, Kept"
              detail={String(value.terminals.exited)}
            />
          </GroupSection>
          <GroupSection
            header="Background Jobs"
            footer={
              value.jobs.length === 0
                ? "No job runs now."
                : "Tap a job to open its agent."
            }
          >
            {value.jobs.map((job) => (
              <GroupRow
                key={job.id}
                icon="gearshape"
                title={job.name || job.command}
                subtitle={[job.agentTitle, `${job.processes} processes`]
                  .filter(Boolean)
                  .join(" · ")}
                detail={job.memory ? formatBytes(job.memory) : undefined}
                chevron={Boolean(job.agentPath)}
                onPress={
                  job.agentPath
                    ? () =>
                        router.push({
                          pathname: "/agent/[id]",
                          params: { id: job.agentPath! },
                        })
                    : undefined
                }
              />
            ))}
          </GroupSection>
          <GroupSection header="Agent Browser">
            <GroupRow
              icon="safari"
              title={value.browser.running ? "Running" : "Not Running"}
              detail={
                value.browser.running
                  ? `${value.browser.contexts} contexts · ${formatBytes(value.browser.rss)}`
                  : undefined
              }
            />
          </GroupSection>
        </>
      )}
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.groupedBackground },
  loading: { marginTop: 40 },
})
