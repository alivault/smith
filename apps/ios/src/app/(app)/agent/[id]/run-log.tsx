/**
 * The log of a GitHub Actions job, scrolled to its end, where a failure
 * usually is.
 */
import { Stack, useLocalSearchParams } from "expo-router"
import { useMemo, useRef } from "react"
import {
  ActivityIndicator,
  FlatList,
  Linking,
  StyleSheet,
  Text,
  View,
} from "react-native"

import { useGithub } from "@/lib/github"
import { useLoad } from "@/lib/workspace"
import { colors, type } from "@/ui/theme"

/** Timestamps and ANSI colors out of a log line. */
function clean(line: string) {
  return (
    line
      .replace(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z ?/, "")
      // ANSI colors.
      // oxlint-disable-next-line no-control-regex
      .replace(/\u001b\[[0-9;]*m/g, "")
  )
}

export default function RunLogScreen() {
  const params = useLocalSearchParams<{
    run: string
    job: string
    title?: string
    url?: string
  }>()
  const { api } = useGithub()
  const list = useRef<FlatList<string>>(null)
  const log = useLoad(
    () => api.jobLog(Number(params.run), Number(params.job)),
    [api, params.run, params.job]
  )
  const lines = useMemo(
    () => (log.data?.log ? log.data.log.split("\n").map(clean) : []),
    [log.data]
  )

  return (
    <>
      <Stack.Screen options={{ title: params.title ?? "Log" }} />
      {params.url ? (
        <Stack.Toolbar placement="right">
          <Stack.Toolbar.Button
            icon="safari"
            accessibilityLabel="Open on GitHub"
            onPress={() => void Linking.openURL(params.url!)}
          />
        </Stack.Toolbar>
      ) : null}
      {!log.data ? (
        <View style={styles.center}>
          {log.error ? (
            <Text style={styles.error}>{log.error}</Text>
          ) : (
            <ActivityIndicator />
          )}
        </View>
      ) : lines.length === 0 ? (
        <View style={styles.center}>
          <Text style={styles.empty}>
            GitHub has no log for this job (logs expire, and a job that did not
            run has none).
          </Text>
        </View>
      ) : (
        <FlatList
          ref={list}
          data={lines}
          keyExtractor={(_, index) => String(index)}
          style={styles.screen}
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={styles.content}
          initialNumToRender={80}
          onContentSizeChange={() =>
            list.current?.scrollToEnd({ animated: false })
          }
          ListHeaderComponent={
            log.data.truncated ? (
              <Text style={styles.note}>The start of the log is cut.</Text>
            ) : null
          }
          renderItem={({ item }) => (
            <Text
              style={[
                styles.line,
                /error|fail/i.test(item) && { color: colors.removedText },
                item.startsWith("##[group]") && styles.group,
              ]}
              selectable
            >
              {item.replace(/^##\[(group|endgroup)\]/, "") || " "}
            </Text>
          )}
        />
      )}
    </>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: 10, paddingBottom: 40 },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 32,
    backgroundColor: colors.background,
  },
  line: { ...type.mono, fontSize: 11, lineHeight: 15, color: colors.label },
  group: { fontWeight: "700", marginTop: 6 },
  note: { ...type.footnote, color: colors.secondaryLabel, marginBottom: 8 },
  empty: {
    ...type.subheadline,
    color: colors.secondaryLabel,
    textAlign: "center",
  },
  error: {
    ...type.footnote,
    color: colors.red,
    textAlign: "center",
  },
})
