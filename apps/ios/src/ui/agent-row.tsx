/**
 * An agent in a list, like a row of the web sidebar: its state, title, the
 * last activity, and a preview. Swipe left to pin or archive, swipe right
 * to mark it read or unread, and touch and hold for all actions.
 */
import * as Clipboard from "expo-clipboard"
import * as Haptics from "@/lib/haptics"
import { SymbolView, type SFSymbol } from "expo-symbols"
import { memo, useRef } from "react"
import {
  ActivityIndicator,
  Alert,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native"
import ReanimatedSwipeable, {
  type SwipeableMethods,
} from "react-native-gesture-handler/ReanimatedSwipeable"

import { hasLiveJob, workingSubagents } from "@/lib/agent-list"
import {
  agentActivity,
  agentTitle,
  plainText,
  projectName,
  relativeTime,
} from "@/lib/format"
import { navigateToAgent } from "@/lib/layout"
import type { AgentSummary } from "@/lib/types"
import { useAgents } from "@/lib/use-agents"

import { ContextMenuRow, type MenuItem } from "./menu"
import { colors, type } from "./theme"

function errorText(reason: unknown) {
  return reason instanceof Error ? reason.message : String(reason)
}

/** The actions of an agent, for the row menu and the swipe buttons. */
export function useAgentActions() {
  const { actions, allAgents, data } = useAgents()

  const archive = (agent: AgentSummary, removeWorktree = false) => {
    if (agent.streaming) {
      Alert.alert(
        "The agent is working",
        "Stop it before you archive it, or wait until it is done."
      )
      return
    }
    const run = () =>
      void actions
        .archive([agent], removeWorktree)
        .then(
          () =>
            void Haptics.notificationAsync(
              Haptics.NotificationFeedbackType.Success
            )
        )
        .catch((reason: unknown) =>
          Alert.alert("Could not archive", errorText(reason))
        )
    const working = workingSubagents([agent], allAgents)
    if (removeWorktree) {
      Alert.alert(
        "Archive and remove the worktree?",
        `This removes the worktree ${agent.worktreeBranch ? `of ${agent.worktreeBranch} ` : ""}from your Mac. Changes that are not committed are lost.`,
        [
          { text: "Cancel", style: "cancel" },
          { text: "Remove", style: "destructive", onPress: run },
        ]
      )
      return
    }
    if (working.length > 0) {
      Alert.alert(
        "Archive this agent?",
        `${working.length} of its subagents still work. They stop, and their reports are lost.`,
        [
          { text: "Cancel", style: "cancel" },
          { text: "Archive", style: "destructive", onPress: run },
        ]
      )
      return
    }
    run()
  }

  const rename = (agent: AgentSummary) => {
    Alert.prompt(
      "Rename Agent",
      undefined,
      (name) => {
        if (!name?.trim()) return
        void actions
          .rename(agent, name.trim())
          .catch((reason: unknown) =>
            Alert.alert("Could not rename", errorText(reason))
          )
      },
      "plain-text",
      agentTitle(agent)
    )
  }

  const menuItems = (agent: AgentSummary, pinned: boolean): MenuItem[] => {
    const project = data.projects.find(
      (path) =>
        path === agent.cwd ||
        data.indexes[path]?.agents.some((entry) => entry.id === agent.id)
    )
    const targets = data.projects.filter((path) => path !== project)
    return [
      {
        title: pinned ? "Unpin" : "Pin",
        icon: pinned ? "pin.slash" : "pin",
        onPress: () =>
          void actions
            .togglePin(agent)
            .catch((reason: unknown) =>
              Alert.alert("Could not pin", errorText(reason))
            ),
      },
      {
        title: agent.unread ? "Mark as Read" : "Mark as Unread",
        icon: agent.unread ? "envelope.open" : "envelope.badge",
        onPress: () => void actions.setUnread(agent, !agent.unread),
      },
      { title: "Rename…", icon: "pencil", onPress: () => rename(agent) },
      {
        title: "Move to",
        icon: "folder",
        hidden: targets.length === 0,
        items: targets.map((path) => ({
          title: projectName(path),
          onPress: () =>
            void actions
              .move(agent, path)
              .catch((reason: unknown) =>
                Alert.alert("Could not move", errorText(reason))
              ),
        })),
      },
      {
        title: "Copy Agent ID",
        icon: "doc.on.doc",
        onPress: () => void Clipboard.setStringAsync(agent.id),
      },
      {
        title: "",
        inline: true,
        items: [
          {
            title: "Archive",
            icon: "archivebox",
            destructive: true,
            onPress: () => archive(agent),
          },
          {
            title: "Archive and Remove Worktree…",
            icon: "trash",
            destructive: true,
            hidden: !agent.worktreeBranch,
            onPress: () => archive(agent, true),
          },
        ],
      },
    ]
  }

  return { actions, archive, rename, menuItems }
}

export function openAgent(agent: AgentSummary) {
  navigateToAgent({ id: agent.path, title: agentTitle(agent) })
}

function SwipeButton({
  icon,
  label,
  color,
  onPress,
}: {
  icon: SFSymbol
  label: string
  color: string | ReturnType<typeof import("react-native").PlatformColor>
  onPress: () => void
}) {
  return (
    <Pressable
      onPress={onPress}
      style={[styles.swipeButton, { backgroundColor: color as never }]}
      accessibilityLabel={label}
    >
      <SymbolView name={icon} size={20} tintColor="white" />
      <Text style={styles.swipeText}>{label}</Text>
    </Pressable>
  )
}

type Props = {
  agent: AgentSummary
  now: number
  /** Subagent level: 0 for a top-level agent. */
  depth?: number
  first?: boolean
  last?: boolean
  pinned?: boolean
  showPreview?: boolean
  /** Show the project under the title (lists that mix projects). */
  showProject?: boolean
  /** The width of the list; the window width when it is not known. */
  listWidth?: number
  /** The agent that the detail column shows (iPad sidebar). */
  selected?: boolean
}

export const AgentRow = memo(function AgentRow({
  agent,
  now,
  depth = 0,
  first = false,
  last = false,
  pinned = false,
  showPreview = true,
  showProject = false,
  listWidth,
  selected = false,
}: Props) {
  const window = useWindowDimensions()
  // The context menu host does not limit the width of its content.
  const width = (listWidth ?? window.width) - 32
  const { actions, archive, menuItems } = useAgentActions()
  const swipeRef = useRef<SwipeableMethods>(null)
  const title = agentTitle(agent)
  const state = agent.needsInput
    ? "Waiting for you"
    : agent.streaming
      ? "Working"
      : agent.waiting
        ? "Pending"
        : agent.unread
          ? "Unread"
          : undefined
  const live = hasLiveJob(agent)
  const close = () => swipeRef.current?.close()

  const preview =
    showPreview && agent.lastMessagePreview
      ? plainText(agent.lastMessagePreview)
      : ""
  const details = [
    showProject && agent.cwd ? projectName(agent.cwd) : "",
    agent.worktreeBranch ? `⎇ ${agent.worktreeBranch}` : "",
    agent.waiting && !agent.streaming ? `⏳ ${agent.waiting}` : "",
  ].filter(Boolean)

  return (
    <ReanimatedSwipeable
      ref={swipeRef}
      friction={1.6}
      overshootRight={false}
      overshootLeft={false}
      containerStyle={[
        styles.swipeContainer,
        first && styles.first,
        last && styles.last,
      ]}
      renderLeftActions={() => (
        <SwipeButton
          icon={agent.unread ? "envelope.open" : "envelope.badge"}
          label={agent.unread ? "Read" : "Unread"}
          color={colors.tint}
          onPress={() => {
            close()
            void actions.setUnread(agent, !agent.unread)
          }}
        />
      )}
      renderRightActions={() => (
        <View style={styles.swipeActions}>
          <SwipeButton
            icon={pinned ? "pin.slash.fill" : "pin.fill"}
            label={pinned ? "Unpin" : "Pin"}
            color={colors.orange}
            onPress={() => {
              close()
              void actions.togglePin(agent)
            }}
          />
          <SwipeButton
            icon="archivebox.fill"
            label="Archive"
            color={colors.indigo}
            onPress={() => {
              close()
              archive(agent)
            }}
          />
        </View>
      )}
    >
      <ContextMenuRow
        items={menuItems(agent, pinned)}
        title={title}
        width={width}
      >
        <Pressable
          onPress={() => openAgent(agent)}
          style={({ pressed }) => [
            styles.row,
            { width },
            selected && styles.selected,
            pressed && styles.pressed,
          ]}
          accessibilityRole="button"
          accessibilityState={selected ? { selected: true } : undefined}
          accessibilityLabel={`${title}${state ? `, ${state}` : ""}`}
          accessibilityHint="Swipe for actions; touch and hold for more"
        >
          <View style={[styles.status, { marginLeft: depth * 18 }]}>
            {agent.needsInput ? (
              <SymbolView
                name="questionmark.bubble.fill"
                size={16}
                tintColor={colors.orange}
              />
            ) : agent.streaming ? (
              <ActivityIndicator size="small" />
            ) : agent.waiting ? (
              <SymbolView
                name="hourglass"
                size={15}
                tintColor={colors.secondaryLabel}
              />
            ) : agent.unread ? (
              <View style={[styles.dot, { backgroundColor: colors.tint }]} />
            ) : depth > 0 ? (
              <SymbolView
                name="arrow.turn.down.right"
                size={13}
                tintColor={colors.tertiaryLabel}
              />
            ) : null}
          </View>
          <View style={[styles.body, !last && styles.separator]}>
            <View style={styles.top}>
              {pinned && depth === 0 ? (
                <SymbolView
                  name="pin.fill"
                  size={12}
                  tintColor={colors.orange}
                />
              ) : null}
              <Text style={styles.title} numberOfLines={1}>
                {title}
              </Text>
              {live ? (
                <View
                  style={[styles.liveDot, { backgroundColor: colors.green }]}
                />
              ) : null}
              <Text style={styles.time}>
                {agent.streaming
                  ? "Working"
                  : relativeTime(agentActivity(agent), now)}
              </Text>
              <SymbolView
                name="chevron.right"
                size={13}
                weight="semibold"
                tintColor={colors.tertiaryLabel}
              />
            </View>
            {details.length > 0 ? (
              <Text style={styles.details} numberOfLines={1}>
                {details.join("  ·  ")}
              </Text>
            ) : null}
            {preview ? (
              <Text style={styles.preview} numberOfLines={2}>
                {preview}
              </Text>
            ) : null}
          </View>
        </Pressable>
      </ContextMenuRow>
    </ReanimatedSwipeable>
  )
})

const styles = StyleSheet.create({
  swipeContainer: {
    marginHorizontal: 16,
    backgroundColor: colors.secondaryGroupedBackground,
    overflow: "hidden",
  },
  first: { borderTopLeftRadius: 26, borderTopRightRadius: 26 },
  last: { borderBottomLeftRadius: 26, borderBottomRightRadius: 26 },
  swipeActions: { flexDirection: "row" },
  menu: { width: "100%" },
  swipeButton: {
    width: 76,
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
  },
  swipeText: { ...type.caption, color: "white", fontWeight: "600" },
  row: {
    flexDirection: "row",
    backgroundColor: colors.secondaryGroupedBackground,
    paddingLeft: 6,
  },
  pressed: { backgroundColor: colors.fill },
  selected: { backgroundColor: colors.selectedFill },
  status: { width: 28, alignItems: "center", paddingTop: 15 },
  dot: { width: 10, height: 10, borderRadius: 5, marginTop: 2 },
  liveDot: { width: 7, height: 7, borderRadius: 4 },
  body: { flex: 1, paddingVertical: 12, paddingRight: 16, gap: 2 },
  separator: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.separator,
  },
  top: { flexDirection: "row", alignItems: "center", gap: 6 },
  title: { ...type.body, fontWeight: "600", color: colors.label, flex: 1 },
  time: { ...type.subheadline, color: colors.secondaryLabel },
  details: { ...type.footnote, color: colors.secondaryLabel },
  preview: { ...type.subheadline, color: colors.secondaryLabel },
})
