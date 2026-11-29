import * as Clipboard from "expo-clipboard"
import * as Haptics from "@/lib/haptics"
import {
  router,
  Stack,
  useFocusEffect,
  useLocalSearchParams,
} from "expo-router"
import { useHeaderHeight } from "expo-router/react-navigation"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  ActionSheetIOS,
  ActivityIndicator,
  Alert,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native"
import {
  KeyboardAvoidingView,
  useReanimatedKeyboardAnimation,
} from "react-native-keyboard-controller"
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming,
} from "react-native-reanimated"
import { useSafeAreaInsets } from "react-native-safe-area-context"

import { apiPost } from "@/lib/api"
import { projectName } from "@/lib/format"
import { setShownAgent } from "@/lib/notify"
import { useScreenKeyCommands, type KeyCommand } from "@/lib/key-commands"
import { getPrefs, setPrefs, usePrefs } from "@/lib/prefs"
import { useServer } from "@/lib/server"
import type {
  AssistantItem,
  ConversationItem,
  UiRequest,
  UserItem,
} from "@/lib/types"
import { onOpenFile } from "@/lib/events"
import { useConversation } from "@/lib/use-conversation"
import { jobRunning, usePanel } from "@/lib/use-panel"
import { MachineBanner } from "@/ui/machine-banner"
import { queueOfflinePrompt } from "@/lib/offline-prompts"
import { useCurrentMachine } from "@/lib/machines"
import { showUiRequest } from "@/ui/ui-request"
import { Banner, type BannerMessage } from "@/ui/banner"
import { Composer, thinkingLabel } from "@/ui/composer"
import {
  ConversationContext,
  type ConversationContextValue,
} from "@/ui/conversation-context"
import { ConversationItemView } from "@/ui/conversation-item"
import { OfflineQueue } from "@/ui/offline-queue"
import { PendingQueue } from "@/ui/pending-queue"
import { colors, type } from "@/ui/theme"

/** Within this distance of the end, the list follows new content. */
const FOLLOW_THRESHOLD = 80

function errorText(reason: unknown) {
  return reason instanceof Error ? reason.message : String(reason)
}

function assistantText(item: AssistantItem) {
  return item.blocks
    .flatMap((block) => (block.type === "text" ? [block.text] : []))
    .join("\n\n")
    .trim()
}

export default function ConversationScreen() {
  const params = useLocalSearchParams<{
    id: string
    title?: string
    /** Text for the composer, for example the message of a fork. */
    draft?: string
  }>()
  const agentPath = String(params.id)
  const { server, hub, machineId } = useServer()
  const { machine } = useCurrentMachine()
  const [banner, setBanner] = useState<BannerMessage>()
  // No notification for the agent that the user reads.
  useFocusEffect(
    useCallback(() => {
      setShownAgent(machineId, agentPath)
      return () => setShownAgent(machineId)
    }, [machineId, agentPath])
  )
  const respondUi = useCallback(
    (id: string, body: Record<string, unknown>) =>
      void apiPost(server, `/api/ui/${encodeURIComponent(id)}`, body).catch(
        () => undefined
      ),
    [server]
  )
  const onUiRequest = useCallback(
    (request: UiRequest | { type: "dismiss"; id: string }) => {
      if (request.type === "dismiss") return
      showUiRequest(request as UiRequest, respondUi, setBanner)
    },
    [respondUi]
  )
  const conversation = useConversation(agentPath, onUiRequest)
  // What runs for the agent besides its turn: the badge of the panel button.
  const panel = usePanel(agentPath).state
  const panelActivity = panel
    ? panel.jobs.filter(jobRunning).length +
      panel.subagents.filter((agent) => agent.busy).length +
      panel.timers.filter((timer) => timer.status === "pending").length
    : 0
  const { state, items, loaded, connected, api } = conversation

  // The agent's open_file: a banner that opens the file. The web opens it
  // in the side panel; on a phone, a new screen would take the reader away.
  const opened = useRef(new Set<string>())
  useEffect(
    () =>
      onOpenFile((event) => {
        if (opened.current.has(event.callId)) return
        opened.current.add(event.callId)
        const name = event.path.split("/").pop() ?? event.path
        setBanner({
          kind: "info",
          text: `The agent shows you ${name}${event.line ? `, line ${event.line}` : ""}.`,
          onPress: () =>
            router.push({
              pathname: "/agent/[id]/file",
              params: {
                id: agentPath,
                cwd: event.cwd,
                path: event.path,
                ...(event.line ? { line: String(event.line) } : {}),
                ...(event.endLine ? { endLine: String(event.endLine) } : {}),
                ...(event.note ? { note: event.note } : {}),
              },
            }),
        })
      }),
    [agentPath]
  )
  const headerHeight = useHeaderHeight()
  const insets = useSafeAreaInsets()
  const listRef = useRef<FlatList<ConversationItem>>(null)
  const following = useRef(true)
  const keyboard = useReanimatedKeyboardAnimation()
  // The home indicator inset, only while the keyboard is down.
  const bottomInset = Math.max(insets.bottom - 8, 0)
  const composerStyle = useAnimatedStyle(() => ({
    paddingBottom: bottomInset * (1 - keyboard.progress.value),
  }))

  // Only the user's own scrolling changes `following`; the list's own
  // scroll events (layout, scrollToEnd) do not.
  const dragging = useRef(false)
  const updateFollowing = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const { contentOffset, contentSize, layoutMeasurement } =
        event.nativeEvent
      following.current =
        contentOffset.y + layoutMeasurement.height >=
        contentSize.height - FOLLOW_THRESHOLD
    },
    []
  )
  const onScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      if (dragging.current) updateFollowing(event)
    },
    [updateFollowing]
  )
  // The first load: the list renders hidden behind a spinner, goes to the
  // end, and shows when its content height has settled, so the reader
  // sees no items pop in and no scroll jump. Later updates follow as usual.
  const [ready, setReady] = useState(false)
  const readyRef = useRef(false)
  // The spinner fades in on the UI thread after a short delay: a quick
  // open (switching agents) shows none, and a busy JS thread (rendering
  // the first window) does not hold it back.
  const spinnerOpacity = useSharedValue(0)
  const spinnerStyle = useAnimatedStyle(() => ({
    opacity: spinnerOpacity.value,
  }))
  const listOpacity = useSharedValue(0)
  const listStyle = useAnimatedStyle(() => ({ opacity: listOpacity.value }))
  const settleTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const reveal = useCallback(() => {
    if (readyRef.current) return
    readyRef.current = true
    clearTimeout(settleTimer.current)
    listRef.current?.scrollToEnd({ animated: false })
    spinnerOpacity.value = 0
    // One frame for the scroll to land before the list shows.
    requestAnimationFrame(() => {
      setReady(true)
      listOpacity.value = withTiming(1, { duration: 120 })
    })
  }, [listOpacity, spinnerOpacity])
  useEffect(() => {
    if (!loaded) {
      readyRef.current = false
      setReady(false)
      listOpacity.value = 0
      return
    }
    // Content that keeps changing (images, diagrams) does not hold the
    // conversation back for long.
    const timer = setTimeout(reveal, 1000)
    return () => clearTimeout(timer)
  }, [loaded, reveal, listOpacity])
  useEffect(() => () => clearTimeout(settleTimer.current), [])
  useEffect(() => {
    if (ready) return
    spinnerOpacity.value = 0
    spinnerOpacity.value = withDelay(150, withTiming(1, { duration: 150 }))
  }, [ready, spinnerOpacity])
  const settle = useCallback(() => {
    if (readyRef.current) return
    following.current = true
    listRef.current?.scrollToEnd({ animated: false })
    clearTimeout(settleTimer.current)
    settleTimer.current = setTimeout(reveal, 100)
  }, [reveal])

  const follow = useCallback(() => {
    if (!readyRef.current) {
      settle()
      return
    }
    if (!following.current || !getPrefs().autoScroll) return
    // After the frame, so the list knows its new content height.
    requestAnimationFrame(() =>
      listRef.current?.scrollToEnd({ animated: false })
    )
  }, [settle])

  const title =
    state.title ?? params.title ?? state.firstMessage?.slice(0, 60) ?? "Agent"

  const openAgent = useCallback((path: string, draft?: string) => {
    router.push({
      pathname: "/agent/[id]",
      params: { id: path, ...(draft ? { draft } : {}) },
    })
  }, [])
  const [draftUsed, setDraftUsed] = useState(false)

  const rename = useCallback(
    () =>
      Alert.prompt(
        "Rename Agent",
        undefined,
        [
          { text: "Cancel", style: "cancel" },
          {
            text: "Rename",
            onPress: (value?: string) =>
              void api
                .rename(value?.trim() ?? "")
                .catch((reason: unknown) =>
                  Alert.alert("Could not rename", errorText(reason))
                ),
          },
        ],
        "plain-text",
        title
      ),
    [api, title]
  )

  const archive = useCallback(
    () =>
      Alert.alert(
        "Archive this agent?",
        "It leaves the list. You can restore it from Archived Agents.",
        [
          { text: "Cancel", style: "cancel" },
          {
            text: "Archive",
            style: "destructive",
            onPress: () =>
              void apiPost(server, "/api/agent/delete", { path: agentPath })
                .then(() => router.back())
                .catch((reason: unknown) =>
                  Alert.alert("Could not archive", errorText(reason))
                ),
          },
        ]
      ),
    [server, agentPath]
  )

  const runCommand = useCallback(
    (name: string, args: string) => {
      const fail = (reason: unknown) =>
        Alert.alert(`Could not run /${name}`, errorText(reason))
      switch (name) {
        case "compact":
          setBanner({ text: "Compacting the context…", kind: "info" })
          void api
            .slash("compact", args)
            .then((result) =>
              setBanner({
                text: result.compacted
                  ? "The context is compacted."
                  : "Nothing to compact.",
                kind: "success",
              })
            )
            .catch(fail)
          return
        case "clone":
          void api
            .clone()
            .then((result) => openAgent(result.agentFile))
            .catch(fail)
          return
        case "fork":
          router.push({
            pathname: "/agent/[id]/fork",
            params: { id: agentPath },
          })
          return
        case "tree":
          router.push({
            pathname: "/agent/[id]/tree",
            params: { id: agentPath },
          })
          return
        case "rename":
          if (args) void api.rename(args).catch(fail)
          else rename()
          return
        case "archive":
          archive()
          return
        case "hide-thinking":
        case "show-thinking":
          void api.setHideThinking(name === "hide-thinking").catch(fail)
          return
        default:
          void api.slash(name, args).catch(fail)
      }
    },
    [api, agentPath, openAgent, rename, archive]
  )

  const streaming = state.streaming
  const contextValue = useMemo<ConversationContextValue>(
    () => ({
      api,
      hideThinking: state.hideThinkingBlock,
      onOpenImage: (uri) =>
        router.push({ pathname: "/image", params: { uri } }),
      onUserMessageLongPress: (item: UserItem) => {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)
        const options = [
          "Edit and Resend",
          "Copy",
          "Select Text",
          "Fork from Here",
          "Cancel",
        ]
        ActionSheetIOS.showActionSheetWithOptions(
          {
            options,
            cancelButtonIndex: 4,
            disabledButtonIndices:
              streaming || !item.forkEntryId ? [0] : undefined,
          },
          (index) => {
            if (index === 0 && item.forkEntryId) {
              // Like the web: go back to before the message in the tree.
              // The server puts the message back in the composer.
              void api
                .navigate(item.forkEntryId)
                .catch((reason: unknown) =>
                  Alert.alert("Could not edit", errorText(reason))
                )
            }
            if (index === 1) void Clipboard.setStringAsync(item.text)
            if (index === 2)
              router.push({ pathname: "/text", params: { text: item.text } })
            if (index === 3) {
              if (!item.forkEntryId) return
              void api
                .fork(item.forkEntryId)
                .then((result) => openAgent(result.agentFile, item.text))
                .catch((reason: unknown) =>
                  Alert.alert("Could not fork", errorText(reason))
                )
            }
          }
        )
      },
      onAssistantLongPress: (item: AssistantItem) => {
        const text = assistantText(item)
        if (!text) return
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)
        ActionSheetIOS.showActionSheetWithOptions(
          { options: ["Copy", "Select Text", "Cancel"], cancelButtonIndex: 2 },
          (index) => {
            if (index === 0) void Clipboard.setStringAsync(text)
            if (index === 1)
              router.push({ pathname: "/text", params: { text } })
          }
        )
      },
    }),
    [api, state.hideThinkingBlock, openAgent, streaming]
  )

  const openWorkspace = (
    screen: "terminal" | "files" | "changes" | "commits" | "github"
  ) =>
    router.push({
      pathname: `/agent/[id]/${screen}`,
      params: { id: agentPath, ...(state.cwd ? { cwd: state.cwd } : {}) },
    })
  const openPanel = () =>
    router.push({ pathname: "/agent/[id]/panel", params: { id: agentPath } })

  // The agent's keyboard commands, with the web's letters (⌘ for its
  // Control). The composer adds Send and Stop.
  const { hideToolCalls } = usePrefs()
  const cycleThinking = (offset: number) => {
    const levels = state.availableThinkingLevels
    if (levels.length === 0) return
    const index = levels.indexOf(state.thinkingLevel ?? "")
    const next =
      levels[(index + offset + levels.length) % levels.length] ?? levels[0]!
    void api.setThinking(next).catch(() => undefined)
    setBanner({ kind: "info", text: thinkingLabel(next) })
  }
  const agentCommands: KeyCommand[] = [
    { id: "agent.rename", title: "Rename…", input: "e", run: rename },
    {
      id: "agent.fork",
      title: "Fork…",
      input: "f",
      run: () => runCommand("fork", ""),
    },
    {
      id: "agent.clone",
      title: "Clone",
      input: "",
      run: () => runCommand("clone", ""),
    },
    {
      id: "agent.compact",
      title: "Compact Context",
      input: "",
      run: () => runCommand("compact", ""),
    },
    {
      id: "agent.tree",
      title: "Conversation Tree",
      input: "",
      run: () => runCommand("tree", ""),
    },
    {
      id: "agent.thinking",
      title: state.hideThinkingBlock ? "Show Thinking" : "Hide Thinking",
      input: "t",
      run: () =>
        runCommand(
          state.hideThinkingBlock ? "show-thinking" : "hide-thinking",
          ""
        ),
    },
    {
      id: "agent.tools",
      title: hideToolCalls ? "Show Tool Calls" : "Hide Tool Calls",
      input: "o",
      run: () => setPrefs({ hideToolCalls: !hideToolCalls }),
    },
    {
      id: "agent.thinking-next",
      title: "Next Thinking Level",
      input: "r",
      run: () => cycleThinking(1),
    },
    {
      id: "agent.thinking-previous",
      title: "Previous Thinking Level",
      input: "r",
      modifiers: ["shift", "command"],
      run: () => cycleThinking(-1),
    },
    {
      id: "agent.copy-id",
      title: "Copy Agent ID",
      input: "",
      run: () =>
        void Clipboard.setStringAsync(agentPath.replace(/^smith:/, "")),
    },
    {
      id: "agent.archive",
      title: "Archive…",
      input: "delete",
      modifiers: ["shift", "command"],
      run: archive,
    },
  ].map((command) => ({ ...command, group: "Agent" }) as KeyCommand)
  const workspaceCommands: KeyCommand[] = [
    { id: "ws.panel", title: "Agent Panel", input: "a", run: openPanel },
    {
      id: "ws.files",
      title: "Files",
      input: "f",
      run: () => openWorkspace("files"),
    },
    {
      id: "ws.changes",
      title: "Changes",
      input: "g",
      run: () => openWorkspace("changes"),
    },
    {
      id: "ws.commits",
      title: "Commits",
      input: "h",
      run: () => openWorkspace("commits"),
    },
  ]
    .map(
      (command) =>
        ({
          ...command,
          modifiers: ["shift", "command"],
          group: "Workspace",
        }) as KeyCommand
    )
    .concat([
      {
        id: "ws.terminal",
        title: "Terminal",
        input: "j",
        group: "Workspace",
        run: () => openWorkspace("terminal"),
      },
      {
        id: "ws.github",
        title: "GitHub",
        input: "",
        group: "Workspace",
        run: () => openWorkspace("github"),
      },
    ])
  useScreenKeyCommands("agent", [...agentCommands, ...workspaceCommands])

  const subtitle = state.streaming
    ? state.compacting
      ? "Compacting…"
      : "Working…"
    : !connected && loaded
      ? "Reconnecting…"
      : state.parentAgent
        ? `↖ Subagent of ${state.parentAgent.title}`
        : state.worktreeBranch
          ? `${projectName(state.project ?? state.cwd ?? "")} · ⎇ ${state.worktreeBranch}`
          : state.cwd
            ? projectName(state.project ?? state.cwd)
            : ""

  return (
    <ConversationContext.Provider value={contextValue}>
      <Stack.Screen
        options={{
          title,
          headerTitle: () => (
            <Pressable
              style={styles.header}
              disabled={!state.parentAgent}
              onPress={() => {
                const parent = state.parentAgent
                if (!parent) return
                router.push({
                  pathname: "/agent/[id]",
                  params: { id: `smith:${parent.id}`, title: parent.title },
                })
              }}
              accessibilityRole={state.parentAgent ? "button" : "header"}
              accessibilityHint={
                state.parentAgent
                  ? `Opens the parent agent, ${state.parentAgent.title}`
                  : undefined
              }
            >
              <Text style={styles.headerTitle} numberOfLines={1}>
                {title}
              </Text>
              {subtitle ? (
                <Text style={styles.headerSubtitle} numberOfLines={1}>
                  {subtitle}
                </Text>
              ) : null}
            </Pressable>
          ),
        }}
      />
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button
          accessibilityLabel="Agent"
          onPress={() =>
            router.push({
              pathname: "/agent/[id]/panel",
              params: { id: agentPath },
            })
          }
        >
          <Stack.Toolbar.Icon sf="checklist" />
          {panelActivity > 0 ? (
            <Stack.Toolbar.Badge>{String(panelActivity)}</Stack.Toolbar.Badge>
          ) : null}
        </Stack.Toolbar.Button>
        <Stack.Toolbar.Menu icon="ellipsis" accessibilityLabel="More">
          <Stack.Toolbar.MenuAction icon="pencil" onPress={rename}>
            Rename
          </Stack.Toolbar.MenuAction>
          <Stack.Toolbar.MenuAction
            icon="arrow.down.right.and.arrow.up.left"
            onPress={() => runCommand("compact", "")}
          >
            Compact Context
          </Stack.Toolbar.MenuAction>
          <Stack.Toolbar.MenuAction
            icon="arrow.triangle.branch"
            onPress={() => runCommand("fork", "")}
          >
            Fork…
          </Stack.Toolbar.MenuAction>
          <Stack.Toolbar.MenuAction
            icon="plus.square.on.square"
            onPress={() => runCommand("clone", "")}
          >
            Clone
          </Stack.Toolbar.MenuAction>
          <Stack.Toolbar.Menu inline title="Workspace">
            <Stack.Toolbar.MenuAction
              icon="checklist"
              onPress={() =>
                router.push({
                  pathname: "/agent/[id]/panel",
                  params: { id: agentPath },
                })
              }
            >
              Agent Panel
            </Stack.Toolbar.MenuAction>
            <Stack.Toolbar.MenuAction
              icon="terminal"
              onPress={() => openWorkspace("terminal")}
            >
              Terminal
            </Stack.Toolbar.MenuAction>
            <Stack.Toolbar.MenuAction
              icon="folder"
              onPress={() => openWorkspace("files")}
            >
              Files
            </Stack.Toolbar.MenuAction>
            <Stack.Toolbar.MenuAction
              icon="arrow.triangle.branch"
              onPress={() => openWorkspace("changes")}
            >
              Changes
            </Stack.Toolbar.MenuAction>
            <Stack.Toolbar.MenuAction
              icon="chevron.left.forwardslash.chevron.right"
              onPress={() => openWorkspace("github")}
            >
              GitHub
            </Stack.Toolbar.MenuAction>
          </Stack.Toolbar.Menu>
          <Stack.Toolbar.MenuAction
            icon="list.bullet.indent"
            onPress={() => runCommand("tree", "")}
          >
            Conversation Tree
          </Stack.Toolbar.MenuAction>
          <Stack.Toolbar.MenuAction
            icon="brain"
            isOn={!state.hideThinkingBlock}
            onPress={() =>
              runCommand(
                state.hideThinkingBlock ? "show-thinking" : "hide-thinking",
                ""
              )
            }
          >
            Show Thinking
          </Stack.Toolbar.MenuAction>
          <Stack.Toolbar.MenuAction
            icon="doc.on.doc"
            onPress={() =>
              void Clipboard.setStringAsync(agentPath.replace(/^smith:/, ""))
            }
          >
            Copy Agent ID
          </Stack.Toolbar.MenuAction>
          <Stack.Toolbar.MenuAction
            icon="archivebox"
            destructive
            onPress={archive}
          >
            Archive
          </Stack.Toolbar.MenuAction>
        </Stack.Toolbar.Menu>
      </Stack.Toolbar>
      <KeyboardAvoidingView
        style={styles.screen}
        behavior="padding"
        keyboardVerticalOffset={headerHeight}
      >
        <Banner message={banner} onHide={() => setBanner(undefined)} />
        <MachineBanner />
        <View style={styles.listArea}>
          {loaded ? (
            <Animated.View style={[styles.listArea, listStyle]}>
              <FlatList
                ref={listRef}
                data={items}
                keyExtractor={(item, index) =>
                  item.itemKey ?? item.renderKey ?? String(index)
                }
                renderItem={({ item }) => <ConversationItemView item={item} />}
                contentContainerStyle={styles.content}
                onScroll={onScroll}
                onScrollBeginDrag={() => {
                  dragging.current = true
                }}
                onScrollEndDrag={updateFollowing}
                onMomentumScrollEnd={(event) => {
                  dragging.current = false
                  updateFollowing(event)
                }}
                scrollEventThrottle={32}
                onContentSizeChange={follow}
                onLayout={follow}
                keyboardDismissMode="interactive"
                keyboardShouldPersistTaps="handled"
                // The whole first window at once, so the list measures its
                // full height before it shows.
                initialNumToRender={Math.max(30, Math.min(items.length, 250))}
                maintainVisibleContentPosition={
                  conversation.loadingOlder
                    ? { minIndexForVisible: 0 }
                    : undefined
                }
                ListHeaderComponent={
                  conversation.earlierCount > 0 ? (
                    <Pressable
                      style={styles.earlier}
                      onPress={() => {
                        following.current = false
                        void conversation.loadEarlier()
                      }}
                      disabled={conversation.loadingOlder}
                      accessibilityRole="button"
                    >
                      {conversation.loadingOlder ? (
                        <ActivityIndicator size="small" />
                      ) : (
                        <Text style={styles.earlierText}>
                          Show {Math.min(50, conversation.earlierCount)} Earlier
                          Messages
                        </Text>
                      )}
                    </Pressable>
                  ) : undefined
                }
                ListEmptyComponent={
                  ready ? (
                    <Text style={styles.history}>No messages yet.</Text>
                  ) : undefined
                }
                ListFooterComponent={
                  state.streaming ? (
                    <View style={styles.working}>
                      <ActivityIndicator size="small" />
                      <Text style={styles.workingText}>
                        {state.compacting
                          ? "Compacting…"
                          : (state.workingMessage ?? "Working…")}
                      </Text>
                    </View>
                  ) : undefined
                }
              />
            </Animated.View>
          ) : null}
          {!ready ? (
            <Animated.View
              style={[styles.loading, spinnerStyle]}
              pointerEvents="none"
            >
              <ActivityIndicator />
              <Text style={styles.loadingText}>Loading agent…</Text>
            </Animated.View>
          ) : null}
        </View>
        <Animated.View style={composerStyle}>
          {state.archived ? (
            <Text style={styles.archived}>
              This agent is archived. Restore it to continue.
            </Text>
          ) : (
            <>
              <OfflineQueue
                agentPath={agentPath}
                machineLabel={machine?.label ?? "the machine"}
              />
              <PendingQueue
                api={api}
                pending={state.pending}
                working={state.streaming}
              />
              <Composer
                api={api}
                agentPath={agentPath}
                working={state.streaming}
                disabled={!loaded}
                model={state.model}
                thinkingLevel={state.thinkingLevel}
                availableModels={state.availableModels}
                availableThinkingLevels={state.availableThinkingLevels}
                availableSkills={state.availableSkills}
                contextUsage={state.contextUsage}
                hideThinking={state.hideThinkingBlock}
                presetText={
                  state.editorText ??
                  (!draftUsed && params.draft ? params.draft : undefined)
                }
                onPresetUsed={() => {
                  setDraftUsed(true)
                  conversation.clearEditorText()
                }}
                onSent={() => {
                  following.current = true
                }}
                onCommand={runCommand}
                onOffline={(message, images) => {
                  void Haptics.notificationAsync(
                    Haptics.NotificationFeedbackType.Warning
                  )
                  queueOfflinePrompt({
                    hub,
                    machineId,
                    agentPath,
                    message,
                    images: images.map(({ mimeType, data }) => ({
                      mimeType,
                      data,
                    })),
                    clientRequestId: `${Date.now().toString(36)}-${Math.random()
                      .toString(36)
                      .slice(2, 8)}`,
                  })
                }}
              />
            </>
          )}
        </Animated.View>
      </KeyboardAvoidingView>
    </ConversationContext.Provider>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  header: { alignItems: "center", maxWidth: 220 },
  headerTitle: { ...type.headline, color: colors.label },
  headerSubtitle: { ...type.caption, color: colors.secondaryLabel },
  content: { padding: 16, gap: 18 },
  listArea: { flex: 1 },
  loading: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
  },
  loadingText: { ...type.subheadline, color: colors.secondaryLabel },
  history: {
    ...type.footnote,
    color: colors.secondaryLabel,
    textAlign: "center",
  },
  earlier: { alignItems: "center", paddingVertical: 8 },
  earlierText: { ...type.subheadline, color: colors.tint },
  working: { flexDirection: "row", alignItems: "center", gap: 8 },
  workingText: { ...type.subheadline, color: colors.secondaryLabel },
  archived: {
    ...type.footnote,
    color: colors.secondaryLabel,
    textAlign: "center",
    padding: 16,
  },
})
