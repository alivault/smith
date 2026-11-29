/**
 * A project file (the web's file viewer and editor): the text with line
 * numbers and syntax colors, or the image. `line` and `endLine` (from a
 * link or the agent's `open_file`) scroll to those lines and mark them.
 * Edit changes the file on the Mac; the save fails when the file changed
 * since it loaded. The viewer loads the file again when it changes.
 */
import * as Clipboard from "expo-clipboard"
import * as Haptics from "@/lib/haptics"
import { Stack, useLocalSearchParams } from "expo-router"
import { SymbolView } from "expo-symbols"
import { useEffect, useMemo, useRef, useState } from "react"
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Image,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native"
import { KeyboardAvoidingView } from "react-native-keyboard-controller"

import { useHighlight, type Token } from "@/lib/highlight"
import { addLineComment, lineCommentSnippet } from "@/lib/line-comments"
import { useServer } from "@/lib/server"
import { languageOf, useWorkspace, type ProjectFile } from "@/lib/workspace"
import { LineCommentsBar, promptLineComment } from "@/ui/line-comments"
import { Markdown } from "@/ui/markdown"
import { colors, type } from "@/ui/theme"

const POLL_MS = 4000

/** Split tokens into lines. */
function lineTokens(tokens: Token[]) {
  const lines: Token[][] = [[]]
  for (const token of tokens) {
    const parts = token.text.split("\n")
    parts.forEach((part, index) => {
      if (index > 0) lines.push([])
      if (part) lines.at(-1)!.push({ ...token, text: part })
    })
  }
  return lines
}

export default function FileScreen() {
  const params = useLocalSearchParams<{
    path: string
    line?: string
    endLine?: string
    note?: string
  }>()
  const path = String(params.path)
  const name = path.split("/").pop() ?? path
  const { agentPath, api } = useWorkspace()
  const { server } = useServer()
  const [file, setFile] = useState<ProjectFile>()
  const [error, setError] = useState<string>()
  const [wrap, setWrap] = useState(true)
  const [preview, setPreview] = useState(/\.mdx?$/i.test(path))
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState("")
  const [saving, setSaving] = useState(false)
  const list = useRef<FlatList<number>>(null)
  const scrolled = useRef(false)

  const startLine = params.line ? Number(params.line) : undefined
  const endLine = params.endLine ? Number(params.endLine) : startLine

  // Load, then check for changes while the viewer is open.
  useEffect(() => {
    let cancelled = false
    let version: string | undefined
    api
      .read(path)
      .then((loaded) => {
        if (cancelled) return
        version = loaded.version
        setFile(loaded)
      })
      .catch((reason: unknown) => {
        if (!cancelled)
          setError(reason instanceof Error ? reason.message : String(reason))
      })
    const timer = setInterval(() => {
      if (!version || editing) return
      api
        .readIfChanged(path, version)
        .then((loaded) => {
          if (cancelled || loaded.unchanged) return
          version = loaded.version
          setFile(loaded)
        })
        .catch(() => undefined)
    }, POLL_MS)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [api, path, editing])

  const content = file?.content ?? ""
  const language = languageOf(path)
  const tokens = useHighlight(
    server,
    content,
    language,
    Boolean(file && !file.image && !editing)
  )
  const lines = useMemo(
    (): Token[][] =>
      tokens
        ? lineTokens(tokens)
        : content.split("\n").map((text) => [{ text }]),
    [tokens, content]
  )
  // A file that ends with a newline has no last empty line to show.
  const count =
    lines.length > 1 && content.endsWith("\n") ? lines.length - 1 : lines.length
  const numbers = useMemo(
    () => Array.from({ length: count }, (_, index) => index),
    [count]
  )
  const gutter = String(count).length

  // Scroll to the asked line one time, when the text is there.
  useEffect(() => {
    if (!file || scrolled.current || !startLine || preview) return
    scrolled.current = true
    const index = Math.max(0, Math.min(count - 1, startLine - 1))
    setTimeout(
      () =>
        list.current?.scrollToIndex({
          index,
          viewPosition: 0.3,
          animated: true,
        }),
      250
    )
  }, [file, startLine, count, preview])

  const save = async () => {
    if (!file) return
    setSaving(true)
    try {
      const saved = await api.write(path, draft, file.version)
      setFile({ ...file, content: draft, version: saved.version })
      setEditing(false)
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
    } catch (reason) {
      Alert.alert(
        "Could not save",
        reason instanceof Error ? reason.message : String(reason)
      )
    } finally {
      setSaving(false)
    }
  }

  const markdown = /\.mdx?$/i.test(path)

  // Comment on a line for the next message; in the marked range (from
  // open_file), on the whole range.
  const comment = (number: number, inRange: boolean) => {
    const start = inRange && startLine ? startLine : number
    const end = inRange && endLine ? endLine : number
    const text = content.split("\n").slice(start - 1, end)
    const reference =
      end > start ? `${name}:L${start}-L${end}` : `${name}:L${start}`
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)
    promptLineComment(reference, text.join("\n"), (value) =>
      addLineComment(agentPath, {
        kind: "file",
        path,
        startLine: start,
        endLine: end,
        snippet: lineCommentSnippet(text),
        text: value,
      })
    )
  }

  const row = ({ item }: { item: number }) => {
    const number = item + 1
    const marked =
      startLine !== undefined &&
      number >= startLine &&
      number <= (endLine ?? startLine)
    return (
      <Pressable
        onLongPress={() => comment(number, marked)}
        delayLongPress={350}
        style={({ pressed }) => [
          styles.line,
          marked && styles.marked,
          pressed && styles.pressedLine,
        ]}
        accessibilityHint="Touch and hold to comment on this line"
      >
        <Text style={styles.number}>{String(number).padStart(gutter)}</Text>
        <Text style={[styles.code, !wrap && styles.noWrap]}>
          {(lines[item] ?? []).map((token, index) =>
            token.color ? (
              <Text key={index} style={{ color: token.color }}>
                {token.text}
              </Text>
            ) : (
              token.text
            )
          )}
          {lines[item]?.length ? "" : " "}
        </Text>
      </Pressable>
    )
  }

  const textList = (
    <FlatList
      ref={list}
      data={numbers}
      keyExtractor={(item) => String(item)}
      renderItem={row}
      style={styles.screen}
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={styles.content}
      initialNumToRender={60}
      maxToRenderPerBatch={80}
      windowSize={15}
      onScrollToIndexFailed={(info) => {
        list.current?.scrollToOffset({
          offset: info.averageItemLength * info.index,
          animated: false,
        })
        setTimeout(
          () =>
            list.current?.scrollToIndex({
              index: info.index,
              viewPosition: 0.3,
              animated: true,
            }),
          200
        )
      }}
      ListHeaderComponent={
        params.note ? (
          <View style={styles.note}>
            <SymbolView name="text.bubble" size={15} tintColor={colors.tint} />
            <Text style={styles.noteText}>{params.note}</Text>
          </View>
        ) : null
      }
    />
  )

  return (
    <>
      <Stack.Screen
        options={{
          title: name,
          // Set both ways: screen options merge, so a value set while
          // editing would stay.
          headerBackVisible: !editing,
          gestureEnabled: !editing,
        }}
      />
      {editing ? (
        <Stack.Toolbar placement="right">
          <Stack.Toolbar.Button onPress={() => setEditing(false)}>
            Cancel
          </Stack.Toolbar.Button>
          <Stack.Toolbar.Button
            variant="done"
            disabled={saving || draft === content}
            onPress={() => void save()}
          >
            Save
          </Stack.Toolbar.Button>
        </Stack.Toolbar>
      ) : file && !file.image ? (
        <Stack.Toolbar placement="right">
          <Stack.Toolbar.Menu icon="ellipsis" accessibilityLabel="More">
            <Stack.Toolbar.MenuAction
              icon="pencil"
              onPress={() => {
                setDraft(content)
                setEditing(true)
              }}
            >
              Edit
            </Stack.Toolbar.MenuAction>
            {markdown ? (
              <Stack.Toolbar.MenuAction
                icon="eye"
                isOn={preview}
                onPress={() => setPreview((value) => !value)}
              >
                Show Preview
              </Stack.Toolbar.MenuAction>
            ) : null}
            <Stack.Toolbar.MenuAction
              icon="text.word.spacing"
              isOn={wrap}
              onPress={() => setWrap((value) => !value)}
            >
              Wrap Lines
            </Stack.Toolbar.MenuAction>
            <Stack.Toolbar.MenuAction
              icon="doc.on.doc"
              onPress={() => void Clipboard.setStringAsync(content)}
            >
              Copy Text
            </Stack.Toolbar.MenuAction>
            <Stack.Toolbar.MenuAction
              icon="link"
              onPress={() => void Clipboard.setStringAsync(path)}
            >
              Copy Path
            </Stack.Toolbar.MenuAction>
            <Stack.Toolbar.MenuAction
              icon="square.and.arrow.up"
              onPress={() => void Share.share({ message: content })}
            >
              Share
            </Stack.Toolbar.MenuAction>
          </Stack.Toolbar.Menu>
        </Stack.Toolbar>
      ) : null}
      {!file ? (
        <View style={styles.center}>
          {error ? (
            <Text style={styles.error}>{error}</Text>
          ) : (
            <ActivityIndicator />
          )}
        </View>
      ) : file.image ? (
        <ScrollView
          style={styles.screen}
          contentContainerStyle={styles.imageWrap}
          maximumZoomScale={6}
          minimumZoomScale={1}
          centerContent
        >
          <Image
            source={{ uri: api.rawUrl(path, file.version) }}
            style={styles.image}
            resizeMode="contain"
            accessibilityLabel={name}
          />
        </ScrollView>
      ) : editing ? (
        <KeyboardAvoidingView behavior="padding" style={styles.screen}>
          <TextInput
            value={draft}
            onChangeText={setDraft}
            multiline
            autoCapitalize="none"
            autoCorrect={false}
            spellCheck={false}
            smartInsertDelete={false}
            style={styles.editor}
            textAlignVertical="top"
            scrollEnabled
            autoFocus
            accessibilityLabel={`Edit ${name}`}
          />
        </KeyboardAvoidingView>
      ) : preview && markdown ? (
        <ScrollView
          style={styles.screen}
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={styles.markdown}
        >
          <Markdown text={content} />
        </ScrollView>
      ) : wrap ? (
        textList
      ) : (
        <ScrollView
          horizontal
          style={styles.screen}
          contentInsetAdjustmentBehavior="automatic"
        >
          {textList}
        </ScrollView>
      )}
      {!editing ? <LineCommentsBar agentPath={agentPath} /> : null}
    </>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { paddingVertical: 8, paddingBottom: 96 },
  pressedLine: { backgroundColor: colors.fill },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.background,
  },
  line: { flexDirection: "row", paddingRight: 12 },
  marked: { backgroundColor: colors.markFill },
  number: {
    ...type.mono,
    fontSize: 12,
    lineHeight: 17,
    color: colors.tertiaryLabel,
    paddingHorizontal: 8,
    textAlign: "right",
  },
  code: {
    ...type.mono,
    fontSize: 12,
    lineHeight: 17,
    color: colors.label,
    flex: 1,
  },
  noWrap: { flex: 0 },
  note: {
    flexDirection: "row",
    gap: 8,
    marginHorizontal: 12,
    marginBottom: 8,
    padding: 10,
    borderRadius: 10,
    backgroundColor: colors.secondaryBackground,
  },
  noteText: { ...type.subheadline, color: colors.label, flex: 1 },
  imageWrap: { flexGrow: 1, alignItems: "center", justifyContent: "center" },
  image: { width: "100%", height: "100%", minHeight: 300 },
  editor: {
    flex: 1,
    ...type.mono,
    fontSize: 13,
    lineHeight: 18,
    color: colors.label,
    padding: 12,
  },
  markdown: { padding: 16, paddingBottom: 48 },
  error: {
    ...type.footnote,
    color: colors.red,
    marginHorizontal: 32,
    textAlign: "center",
  },
})
