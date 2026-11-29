/**
 * A background job of an agent: its live output in a terminal, input when
 * it runs (for a prompt that waits for input), and Stop.
 */
import { router, Stack, useLocalSearchParams } from "expo-router"
import { useMemo, useRef, useState } from "react"
import { Alert, StyleSheet, Text, View } from "react-native"
import { KeyboardAvoidingView } from "react-native-keyboard-controller"
import { useSafeAreaInsets } from "react-native-safe-area-context"

import { agentContext, useServer } from "@/lib/server"
import { jobRunning, usePanel } from "@/lib/use-panel"
import { KeyBar } from "@/terminal/key-bar"
import {
  TerminalView,
  type TerminalHandle,
  type TerminalStatus,
} from "@/terminal/terminal-view"
import { colors, type } from "@/ui/theme"

export default function JobScreen() {
  const params = useLocalSearchParams<{
    id: string
    jobId: string
    name?: string
  }>()
  const agentPath = String(params.id)
  const { server, installId } = useServer()
  const { state, api, reload } = usePanel(agentPath)
  const terminal = useRef<TerminalHandle>(null)
  const [status, setStatus] = useState<TerminalStatus>({ state: "connecting" })
  const [ctrl, setCtrl] = useState(false)
  const insets = useSafeAreaInsets()
  const query = useMemo(
    () => ({ context: agentContext(installId, agentPath), agent: agentPath }),
    [installId, agentPath]
  )
  const job = state?.jobs.find((entry) => entry.id === params.jobId)
  const running = job ? jobRunning(job) : status.state === "open"

  const subtitle = job?.waiting
    ? `Waits for input: ${job.waiting.prompt}`
    : job && !jobRunning(job)
      ? job.status === "exited"
        ? `Exited with ${job.exitCode ?? 0}`
        : job.status === "stopped"
          ? "Stopped"
          : job.status === "lost"
            ? "Lost"
            : "Failed"
      : status.state === "exited"
        ? `Exited with ${status.exitCode}`
        : status.state === "error"
          ? status.message
          : status.state === "connecting"
            ? "Connecting…"
            : job?.command

  const stop = () =>
    Alert.alert("Stop the job?", job?.name ?? params.name, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Stop",
        style: "destructive",
        onPress: () =>
          void api
            .stopJob(params.jobId)
            .then(() => reload())
            .catch((reason: unknown) =>
              Alert.alert(
                "Could not stop the job",
                reason instanceof Error ? reason.message : String(reason)
              )
            ),
      },
    ])

  return (
    <>
      <Stack.Screen
        options={{
          title: job?.name ?? params.name ?? "Job",
          headerTitle: () => (
            <View style={styles.header}>
              <Text style={styles.title} numberOfLines={1}>
                {job?.name ?? params.name ?? "Job"}
              </Text>
              {subtitle ? (
                <Text style={styles.subtitle} numberOfLines={1}>
                  {subtitle}
                </Text>
              ) : null}
            </View>
          ),
        }}
      />
      {running ? (
        <Stack.Toolbar placement="right">
          <Stack.Toolbar.Button
            icon="stop.fill"
            accessibilityLabel="Stop"
            onPress={stop}
          />
        </Stack.Toolbar>
      ) : null}
      <KeyboardAvoidingView behavior="padding" style={styles.screen}>
        <TerminalView
          ref={terminal}
          server={server}
          query={query}
          clientKey={`job:${params.jobId}`}
          readOnly={!running}
          ctrl={ctrl}
          onCtrlUsed={() => setCtrl(false)}
          onStatus={setStatus}
          style={{ marginTop: 0 }}
        />
        {running ? (
          <View style={{ paddingBottom: Math.max(0, insets.bottom - 20) }}>
            <KeyBar
              ctrl={ctrl}
              onCtrl={() => setCtrl((value) => !value)}
              onKey={(data) => terminal.current?.input(data)}
              onHideKeyboard={() => terminal.current?.blur()}
            />
          </View>
        ) : null}
      </KeyboardAvoidingView>
      {status.state === "error" ? (
        <Text style={styles.error} onPress={() => router.back()}>
          {status.message}
        </Text>
      ) : null}
    </>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  header: { alignItems: "center", maxWidth: 260 },
  title: { ...type.headline, color: colors.label },
  subtitle: { ...type.caption, color: colors.secondaryLabel },
  error: {
    ...type.footnote,
    color: colors.red,
    position: "absolute",
    top: 120,
    left: 24,
    right: 24,
    textAlign: "center",
  },
})
