/**
 * The diff of a pull request: all files, or one file (`path`).
 */
import { Stack, useLocalSearchParams } from "expo-router"
import { useMemo, useState } from "react"
import { ActivityIndicator, StyleSheet, Text, View } from "react-native"

import { useGithub } from "@/lib/github"
import { useLoad } from "@/lib/workspace"
import { DiffView } from "@/ui/git"
import { colors, type } from "@/ui/theme"

/** The part of a multi-file patch for one file. */
function filePatch(patch: string, path: string) {
  const parts = patch.split(/(?=^diff --git )/m)
  return (
    parts.find((part) => {
      const header = part.split("\n", 1)[0] ?? ""
      return header.endsWith(` b/${path}`) || header.includes(` a/${path} `)
    }) ?? ""
  )
}

export default function PullRequestDiffScreen() {
  const params = useLocalSearchParams<{ number: string; path?: string }>()
  const number = Number(params.number)
  const { api } = useGithub()
  const [wrap, setWrap] = useState(true)
  const diff = useLoad(() => api.prDiff(number), [api, number])
  const patch = useMemo(
    () =>
      diff.data
        ? params.path
          ? filePatch(diff.data.patch, params.path)
          : diff.data.patch
        : "",
    [diff.data, params.path]
  )
  return (
    <>
      <Stack.Screen
        options={{
          title: params.path
            ? (params.path.split("/").pop() ?? params.path)
            : `#${number} Changes`,
        }}
      />
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button
          icon="text.word.spacing"
          accessibilityLabel={wrap ? "Do not wrap lines" : "Wrap lines"}
          selected={wrap}
          onPress={() => setWrap((value) => !value)}
        />
      </Stack.Toolbar>
      {diff.data ? (
        <DiffView patch={patch} wrap={wrap} />
      ) : (
        <View style={styles.center}>
          {diff.error ? (
            <Text style={styles.error}>{diff.error}</Text>
          ) : (
            <ActivityIndicator />
          )}
        </View>
      )}
    </>
  )
}

const styles = StyleSheet.create({
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.background,
  },
  error: {
    ...type.footnote,
    color: colors.red,
    marginHorizontal: 32,
    textAlign: "center",
  },
})
