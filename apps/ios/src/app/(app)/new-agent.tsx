/**
 * Start an agent, like the web's empty composer: pick a project (or type a
 * folder), the model and thinking level, and a git worktree, then send the
 * first prompt. The server keeps the choices in a draft of this screen's
 * viewer context (`/api/agent/new`), and its event stream sends the
 * draft's models.
 */
import * as Haptics from "@/lib/haptics"
import { router, Stack, useLocalSearchParams } from "expo-router"
import { SymbolView } from "expo-symbols"
import { useEffect, useMemo, useRef, useState } from "react"
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native"
import { KeyboardAwareScrollView } from "react-native-keyboard-controller"

import { apiGet, apiPost, buildUrl } from "@/lib/api"
import { projectName, shortPath } from "@/lib/format"
import { useServer } from "@/lib/server"
import { openEventStream } from "@/lib/sse"
import type { ModelOption } from "@/lib/types"
import { useAgents } from "@/lib/use-agents"
import { modelLabel, thinkingLabel } from "@/ui/composer"
import { Menu, type MenuItem } from "@/ui/menu"
import { colors, type } from "@/ui/theme"

type DraftState = {
  model?: ModelOption
  thinkingLevel?: string
  availableModels: ModelOption[]
  availableThinkingLevels: string[]
}

export default function NewAgentScreen() {
  const params = useLocalSearchParams<{ project?: string }>()
  const { server, installId } = useServer()
  const { data, actions } = useAgents()
  const [project, setProject] = useState<string | undefined>(
    params.project ?? data.projects[0]
  )
  const [otherPath, setOtherPath] = useState("")
  const [prompt, setPrompt] = useState("")
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string>()
  const [draft, setDraft] = useState<DraftState>({
    availableModels: [],
    availableThinkingLevels: [],
  })
  const [draftCwd, setDraftCwd] = useState<string>()
  const [gitRepository, setGitRepository] = useState(false)
  const [worktree, setWorktree] = useState(false)
  const [branch, setBranch] = useState("")
  const context = `ios-${installId}-new`
  const draftKey = useRef<string | undefined>(undefined)

  const usingOther = project === undefined
  const cwd = usingOther ? otherPath.trim() : project
  const canStart = Boolean(cwd) && prompt.trim().length > 0 && !sending

  // The draft's state (models, thinking) comes on the context's stream.
  useEffect(() => {
    if (!server || !installId) return
    const stream = openEventStream({
      url: () => buildUrl(server, "/events", { context }),
      resume: false,
      onEvent: (event) => {
        const sync = event as Partial<DraftState> & {
          type?: string
          draft?: boolean
        }
        if (sync.type !== "state_sync" || !sync.draft) return
        setDraft((previous) => ({
          model: sync.model ?? previous.model,
          thinkingLevel: sync.thinkingLevel ?? previous.thinkingLevel,
          availableModels: sync.availableModels ?? previous.availableModels,
          availableThinkingLevels:
            sync.availableThinkingLevels ?? previous.availableThinkingLevels,
        }))
      },
    })
    return () => stream.close()
  }, [server, installId, context])

  // Select a draft in the folder, and ask if it is a git repository.
  useEffect(() => {
    if (!cwd || !server) return
    let cancelled = false
    const timer = setTimeout(() => {
      void apiPost<{ cwd: string; agentKey: string }>(
        server,
        "/api/agent/new",
        { cwd },
        { context }
      )
        .then((result) => {
          if (cancelled) return
          draftKey.current = result.agentKey
          setDraftCwd(result.cwd)
          return apiGet<{ gitRepository: boolean }>(
            server,
            "/api/agent/draft-worktree",
            { context, cwd: result.cwd }
          )
        })
        .then((result) => {
          if (!cancelled && result) setGitRepository(result.gitRepository)
        })
        .catch(() => {
          if (!cancelled) {
            setDraftCwd(undefined)
            setGitRepository(false)
          }
        })
    }, 300)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [cwd, server, context])

  const start = async () => {
    if (!canStart || !cwd) return
    setSending(true)
    setError(undefined)
    try {
      // The draft of the chosen folder: make sure it is the selected one.
      const selected = await apiPost<{ cwd: string; agentKey: string }>(
        server,
        "/api/agent/new",
        { cwd },
        { context }
      )
      await apiPost(
        server,
        "/api/agent/draft-worktree",
        {
          cwd: selected.cwd,
          enabled: gitRepository && worktree,
          ...(branch.trim() ? { branch: branch.trim() } : {}),
        },
        { context }
      )
      const result = await apiPost<{ agentPath: string }>(
        server,
        "/api/prompt",
        { message: prompt, draftCwd: selected.cwd },
        { context, agentKey: selected.agentKey }
      )
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
      void actions.ensureProject(selected.cwd).catch(() => undefined)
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

  const modelItems = useMemo<MenuItem[]>(() => {
    const providers = [
      ...new Set(draft.availableModels.map((option) => option.provider ?? "")),
    ]
    return providers.map((provider) => ({
      title: provider || "Models",
      inline: providers.length < 4,
      items: draft.availableModels
        .filter((option) => (option.provider ?? "") === provider)
        .map((option) => ({
          title: option.name ?? option.id,
          checked:
            option.id === draft.model?.id &&
            option.provider === draft.model?.provider,
          onPress: () =>
            void apiPost<Partial<DraftState>>(
              server,
              "/api/model",
              { provider: option.provider, modelId: option.id },
              { context }
            ).then((result) =>
              setDraft((previous) => ({
                ...previous,
                model: result.model ?? previous.model,
                thinkingLevel: result.thinkingLevel ?? previous.thinkingLevel,
                availableThinkingLevels:
                  result.availableThinkingLevels ??
                  previous.availableThinkingLevels,
              }))
            ),
        })),
    }))
  }, [draft, server, context])

  const thinkingItems: MenuItem[] = draft.availableThinkingLevels.map(
    (level) => ({
      title: thinkingLabel(level),
      checked: level === draft.thinkingLevel,
      onPress: () =>
        void apiPost<Partial<DraftState>>(
          server,
          "/api/thinking",
          { level },
          { context }
        ).then((result) =>
          setDraft((previous) => ({
            ...previous,
            thinkingLevel: result.thinkingLevel ?? level,
          }))
        ),
    })
  )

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
        {draft.availableModels.length > 0 ? (
          <View style={styles.chips}>
            <Menu items={modelItems} title="Model">
              <View style={styles.chip}>
                <SymbolView
                  name="cpu"
                  size={14}
                  tintColor={colors.secondaryLabel}
                />
                <Text style={styles.chipText} numberOfLines={1}>
                  {modelLabel(draft.model)}
                </Text>
              </View>
            </Menu>
            {thinkingItems.length > 0 ? (
              <Menu items={thinkingItems} title="Thinking">
                <View style={styles.chip}>
                  <SymbolView
                    name="brain"
                    size={14}
                    tintColor={colors.secondaryLabel}
                  />
                  <Text style={styles.chipText}>
                    {thinkingLabel(draft.thinkingLevel)}
                  </Text>
                </View>
              </Menu>
            ) : null}
          </View>
        ) : null}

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

        {gitRepository && draftCwd ? (
          <>
            <Text style={styles.sectionHeader}>GIT</Text>
            <View style={styles.group}>
              <View style={[styles.row]}>
                <View style={styles.rowInner}>
                  <SymbolView
                    name="arrow.triangle.branch"
                    size={20}
                    tintColor={colors.tint}
                  />
                  <Text style={[styles.rowTitle, styles.rowText]}>
                    New Worktree
                  </Text>
                  <Switch
                    value={worktree}
                    onValueChange={setWorktree}
                    accessibilityLabel="New worktree"
                  />
                </View>
              </View>
              {worktree ? (
                <View style={styles.row}>
                  <View style={[styles.rowInner, styles.rowSeparator]}>
                    <Text style={styles.rowLabel}>Branch</Text>
                    <TextInput
                      style={[styles.rowTitle, styles.pathInput]}
                      value={branch}
                      onChangeText={setBranch}
                      placeholder="A new branch name (optional)"
                      placeholderTextColor={colors.tertiaryLabel}
                      autoCapitalize="none"
                      autoCorrect={false}
                      accessibilityLabel="Branch"
                    />
                  </View>
                </View>
              ) : null}
            </View>
            <Text style={styles.footer}>
              The agent works in its own copy of the repository, on a new
              branch, so it does not change your checkout.
            </Text>
          </>
        ) : null}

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
  footer: {
    ...type.footnote,
    color: colors.secondaryLabel,
    marginTop: 8,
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
  chips: {
    flexDirection: "row",
    gap: 8,
    marginHorizontal: 16,
    marginTop: 10,
  },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 16,
    backgroundColor: colors.secondaryGroupedBackground,
    maxWidth: 220,
  },
  chipText: { ...type.subheadline, color: colors.secondaryLabel },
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
  rowLabel: { ...type.body, color: colors.label, width: 70 },
  rowSubtitle: { ...type.footnote, color: colors.secondaryLabel },
  pathInput: { flex: 1, minHeight: 44 },
  error: {
    ...type.footnote,
    color: colors.red,
    marginHorizontal: 36,
    marginTop: 12,
  },
})
