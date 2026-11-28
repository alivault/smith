import * as Haptics from "expo-haptics"
import { router, Stack } from "expo-router"
import { SymbolView } from "expo-symbols"
import { useState } from "react"
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native"
import { KeyboardAwareScrollView } from "react-native-keyboard-controller"

import { apiPost } from "@/lib/api"
import { projectName, shortPath } from "@/lib/format"
import { contextIds, useServer } from "@/lib/server"
import { useAgents } from "@/lib/use-agents"
import { colors, type } from "@/ui/theme"

export default function NewAgentScreen() {
  const { server, installId } = useServer()
  const { data } = useAgents()
  const [project, setProject] = useState<string | undefined>(data.projects[0])
  const [otherPath, setOtherPath] = useState("")
  const [prompt, setPrompt] = useState("")
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string>()

  const usingOther = project === undefined
  const cwd = usingOther ? otherPath.trim() : project
  const canStart = Boolean(cwd) && prompt.trim().length > 0 && !sending

  const start = async () => {
    if (!canStart || !cwd) return
    setSending(true)
    setError(undefined)
    const context = contextIds(installId).chat
    try {
      // Select a draft in the project, then send its first prompt; the
      // server makes the agent (as the web composer does).
      const draft = await apiPost<{ cwd: string; agentKey: string }>(
        server,
        "/api/agent/new",
        { cwd },
        { context }
      )
      const result = await apiPost<{ agentPath: string }>(
        server,
        "/api/prompt",
        { message: prompt, draftCwd: draft.cwd },
        { context, agentKey: draft.agentKey }
      )
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
      router.dismiss()
      router.push({
        pathname: "/agent/[id]",
        params: { id: result.agentPath, title: prompt.trim().slice(0, 60) },
      })
    } catch (reason) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error)
      setError(reason instanceof Error ? reason.message : String(reason))
      setSending(false)
    }
  }

  return (
    <>
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button
          icon="xmark"
          accessibilityLabel="Cancel"
          onPress={() => router.dismiss()}
        />
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button
          icon="arrow.up"
          variant="prominent"
          accessibilityLabel="Start"
          disabled={!canStart}
          onPress={() => void start()}
        />
      </Stack.Toolbar>
      <KeyboardAwareScrollView
        style={styles.screen}
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        bottomOffset={24}
      >
        <Text style={styles.sectionHeader}>PROMPT</Text>
        <View style={styles.group}>
          <TextInput
            style={styles.prompt}
            value={prompt}
            onChangeText={setPrompt}
            placeholder="What should the agent do?"
            placeholderTextColor={colors.tertiaryLabel}
            multiline
            autoFocus
            accessibilityLabel="Prompt"
            testID="new-agent-prompt"
          />
        </View>

        <Text style={styles.sectionHeader}>PROJECT</Text>
        <View style={styles.group}>
          {data.projects.map((path, index) => (
            <Pressable
              key={path}
              onPress={() => setProject(path)}
              style={({ pressed }) => [styles.row, pressed && styles.pressed]}
              accessibilityRole="radio"
              accessibilityState={{ selected: project === path }}
            >
              <View style={[styles.rowInner, index > 0 && styles.rowSeparator]}>
                <SymbolView name="folder" size={20} tintColor={colors.tint} />
                <View style={styles.rowText}>
                  <Text style={styles.rowTitle} numberOfLines={1}>
                    {projectName(path)}
                  </Text>
                  <Text style={styles.rowSubtitle} numberOfLines={1}>
                    {shortPath(path)}
                  </Text>
                </View>
                {project === path ? (
                  <SymbolView
                    name="checkmark"
                    size={16}
                    weight="semibold"
                    tintColor={colors.tint}
                  />
                ) : null}
              </View>
            </Pressable>
          ))}
          <Pressable
            onPress={() => setProject(undefined)}
            style={({ pressed }) => [styles.row, pressed && styles.pressed]}
            accessibilityRole="radio"
            accessibilityState={{ selected: usingOther }}
          >
            <View
              style={[
                styles.rowInner,
                data.projects.length > 0 && styles.rowSeparator,
              ]}
            >
              <SymbolView
                name="folder.badge.plus"
                size={20}
                tintColor={colors.tint}
              />
              <TextInput
                style={[styles.rowTitle, styles.pathInput]}
                value={otherPath}
                onChangeText={setOtherPath}
                onFocus={() => setProject(undefined)}
                placeholder="Other folder on your Mac (~/code/app)"
                placeholderTextColor={colors.tertiaryLabel}
                autoCapitalize="none"
                autoCorrect={false}
                accessibilityLabel="Folder path"
              />
              {usingOther ? (
                <SymbolView
                  name="checkmark"
                  size={16}
                  weight="semibold"
                  tintColor={colors.tint}
                />
              ) : null}
            </View>
          </Pressable>
        </View>

        {sending ? <ActivityIndicator style={{ marginTop: 16 }} /> : null}
        {error ? <Text style={styles.error}>{error}</Text> : null}
      </KeyboardAwareScrollView>
    </>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.groupedBackground },
  sectionHeader: {
    ...type.footnote,
    color: colors.secondaryLabel,
    marginTop: 24,
    marginBottom: 6,
    marginHorizontal: 36,
  },
  group: {
    backgroundColor: colors.secondaryGroupedBackground,
    borderRadius: 26,
    marginHorizontal: 16,
    overflow: "hidden",
  },
  prompt: {
    ...type.body,
    color: colors.label,
    minHeight: 120,
    paddingHorizontal: 20,
    paddingTop: 14,
    paddingBottom: 14,
    textAlignVertical: "top",
  },
  row: { paddingLeft: 20 },
  pressed: { backgroundColor: colors.fill },
  rowInner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    minHeight: 56,
    paddingRight: 20,
  },
  rowSeparator: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.separator,
  },
  rowText: { flex: 1 },
  rowTitle: { ...type.body, color: colors.label },
  rowSubtitle: { ...type.footnote, color: colors.secondaryLabel },
  pathInput: { flex: 1, minHeight: 44 },
  error: {
    ...type.footnote,
    color: colors.red,
    marginHorizontal: 36,
    marginTop: 12,
  },
})
