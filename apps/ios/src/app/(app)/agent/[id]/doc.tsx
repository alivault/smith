/**
 * A text of the Agent panel: a scratchpad entry, an instruction file
 * (Markdown), or a section of the system prompt. Long texts render in
 * chunks, so a scratchpad entry of megabytes still scrolls.
 */
import * as Clipboard from "expo-clipboard"
import { Stack, useLocalSearchParams } from "expo-router"
import { useEffect, useMemo, useState } from "react"
import {
  ActivityIndicator,
  FlatList,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  View,
} from "react-native"

import { useAgentApi } from "@/lib/use-panel"
import { Markdown } from "@/ui/markdown"
import { colors, type } from "@/ui/theme"

const CHUNK_LINES = 200

export default function DocScreen() {
  const params = useLocalSearchParams<{
    id: string
    kind: "scratch" | "instruction" | "section"
    key: string
    title?: string
  }>()
  const api = useAgentApi(String(params.id))
  const [text, setText] = useState<string>()
  const [error, setError] = useState<string>()

  useEffect(() => {
    const load =
      params.kind === "scratch"
        ? api.scratch(params.key).then((result) => result.text)
        : params.kind === "instruction"
          ? api.instruction(params.key).then((result) => result.text)
          : api
              .systemPrompt()
              .then(
                (result) =>
                  result.sections.find((section) => section.id === params.key)
                    ?.text ?? ""
              )
    load
      .then(setText)
      .catch((reason: unknown) =>
        setError(reason instanceof Error ? reason.message : String(reason))
      )
  }, [api, params.kind, params.key])

  const chunks = useMemo(() => {
    if (text === undefined) return []
    const lines = text.split("\n")
    const result: string[] = []
    for (let index = 0; index < lines.length; index += CHUNK_LINES)
      result.push(lines.slice(index, index + CHUNK_LINES).join("\n"))
    return result
  }, [text])

  const markdown = params.kind === "instruction" && /\.mdx?$/i.test(params.key)

  return (
    <>
      <Stack.Screen options={{ title: params.title ?? params.key }} />
      {text !== undefined ? (
        <Stack.Toolbar placement="right">
          <Stack.Toolbar.Menu icon="ellipsis" accessibilityLabel="More">
            <Stack.Toolbar.MenuAction
              icon="doc.on.doc"
              onPress={() => void Clipboard.setStringAsync(text)}
            >
              Copy
            </Stack.Toolbar.MenuAction>
            <Stack.Toolbar.MenuAction
              icon="square.and.arrow.up"
              onPress={() => void Share.share({ message: text })}
            >
              Share
            </Stack.Toolbar.MenuAction>
          </Stack.Toolbar.Menu>
        </Stack.Toolbar>
      ) : null}
      {text === undefined ? (
        <View style={styles.center}>
          {error ? (
            <Text style={styles.error}>{error}</Text>
          ) : (
            <ActivityIndicator />
          )}
        </View>
      ) : markdown ? (
        <ScrollView
          style={styles.screen}
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={styles.content}
        >
          <Markdown text={text} />
        </ScrollView>
      ) : (
        <FlatList
          style={styles.screen}
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={styles.content}
          data={chunks}
          keyExtractor={(_, index) => String(index)}
          renderItem={({ item }) => (
            <Text style={styles.mono} selectable>
              {item}
            </Text>
          )}
          initialNumToRender={4}
          windowSize={7}
        />
      )}
    </>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: 16, paddingBottom: 48 },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.background,
  },
  mono: { ...type.mono, fontSize: 12, lineHeight: 16, color: colors.label },
  error: { ...type.footnote, color: colors.red, marginHorizontal: 32 },
})
