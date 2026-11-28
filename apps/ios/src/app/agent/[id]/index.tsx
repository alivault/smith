import { Stack, useLocalSearchParams } from "expo-router"
import { useHeaderHeight } from "expo-router/react-navigation"
import { useCallback, useRef } from "react"
import {
  ActivityIndicator,
  FlatList,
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
import Animated, { useAnimatedStyle } from "react-native-reanimated"
import { useSafeAreaInsets } from "react-native-safe-area-context"

import { projectName } from "@/lib/format"
import type { ConversationItem } from "@/lib/types"
import { useConversation } from "@/lib/use-conversation"
import { Composer } from "@/ui/composer"
import { ConversationItemView } from "@/ui/conversation-item"
import { colors, type } from "@/ui/theme"

/** Within this distance of the end, the list follows new content. */
const FOLLOW_THRESHOLD = 80

export default function ConversationScreen() {
  const params = useLocalSearchParams<{ id: string; title?: string }>()
  const agentPath = String(params.id)
  const { state, loaded, connected, send, abort } = useConversation(agentPath)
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

  const follow = useCallback(() => {
    if (!following.current) return
    // After the frame, so the list knows its new content height.
    requestAnimationFrame(() =>
      listRef.current?.scrollToEnd({ animated: false })
    )
  }, [])

  const onSend = useCallback(
    async (text: string) => {
      following.current = true
      await send(text)
    },
    [send]
  )

  const title = state.title ?? params.title ?? "Agent"

  return (
    <>
      <Stack.Screen
        options={{
          title,
          headerTitle: () => (
            <View style={styles.header}>
              <Text style={styles.headerTitle} numberOfLines={1}>
                {title}
              </Text>
              {state.cwd ? (
                <Text style={styles.headerSubtitle} numberOfLines={1}>
                  {state.streaming
                    ? "Working…"
                    : !connected && loaded
                      ? "Reconnecting…"
                      : projectName(state.cwd)}
                </Text>
              ) : null}
            </View>
          ),
        }}
      />
      <KeyboardAvoidingView
        style={styles.screen}
        behavior="padding"
        keyboardVerticalOffset={headerHeight}
      >
        {loaded ? (
          <FlatList
            ref={listRef}
            data={state.items}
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
            initialNumToRender={30}
            ListHeaderComponent={
              state.historyOffset > 0 ? (
                <Text style={styles.history}>
                  Earlier messages are on your Mac.
                </Text>
              ) : undefined
            }
            ListEmptyComponent={
              <Text style={styles.history}>No messages yet.</Text>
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
        ) : (
          <View style={styles.loading}>
            <ActivityIndicator />
          </View>
        )}
        <Animated.View style={composerStyle}>
          {state.archived ? (
            <Text style={styles.archived}>
              This agent is archived. Restore it on your Mac to continue.
            </Text>
          ) : (
            <Composer
              working={state.streaming}
              disabled={!loaded}
              onSend={onSend}
              onStop={abort}
            />
          )}
        </Animated.View>
      </KeyboardAvoidingView>
    </>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  header: { alignItems: "center", maxWidth: 240 },
  headerTitle: { ...type.headline, color: colors.label },
  headerSubtitle: { ...type.caption, color: colors.secondaryLabel },
  content: { padding: 16, gap: 18 },
  loading: { flex: 1, alignItems: "center", justifyContent: "center" },
  history: {
    ...type.footnote,
    color: colors.secondaryLabel,
    textAlign: "center",
  },
  working: { flexDirection: "row", alignItems: "center", gap: 8 },
  workingText: { ...type.subheadline, color: colors.secondaryLabel },
  archived: {
    ...type.footnote,
    color: colors.secondaryLabel,
    textAlign: "center",
    padding: 16,
  },
})
