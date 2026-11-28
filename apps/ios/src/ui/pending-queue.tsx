/**
 * The queued messages of the agent, above the composer. A message waits for
 * the turn to end (follow-up) or goes in at the next step (steer). After a
 * Stop, the queue is paused ("held") until the user resumes it.
 */
import { SymbolView } from "expo-symbols"
import { useState } from "react"
import { Alert, Pressable, StyleSheet, Text, View } from "react-native"

import type { AgentApi, StreamingBehavior } from "@/lib/agent-api"
import type { PendingUserMessage } from "@/lib/types"

import { Menu } from "./menu"
import { colors, type } from "./theme"

function errorText(reason: unknown) {
  return reason instanceof Error ? reason.message : String(reason)
}

export function PendingQueue({
  api,
  pending,
  working,
}: {
  api: AgentApi
  pending: PendingUserMessage[]
  working: boolean
}) {
  const [busy, setBusy] = useState(false)
  if (pending.length === 0) return null
  const paused = pending.some((message) =>
    message.pendingId?.startsWith("held:")
  )

  const run = async (work: () => Promise<unknown>) => {
    setBusy(true)
    try {
      await work()
    } catch (reason) {
      Alert.alert("Could not change the queue", errorText(reason))
    } finally {
      setBusy(false)
    }
  }

  const rewrite = (
    target: PendingUserMessage,
    change: { text?: string; streamingBehavior?: StreamingBehavior }
  ) =>
    run(async () => {
      await api.holdQueue()
      await api.editQueue(
        pending.map((message) => ({
          ...(message.pendingId ? { pendingId: message.pendingId } : {}),
          ...(message === target ? change : {}),
        })),
        [],
        !paused
      )
    })

  const edit = (message: PendingUserMessage) =>
    Alert.prompt(
      "Edit Message",
      undefined,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Save",
          onPress: (value?: string) => {
            if (value?.trim()) void rewrite(message, { text: value.trim() })
          },
        },
      ],
      "plain-text",
      message.text ?? ""
    )

  return (
    <View style={styles.wrap}>
      {paused ? (
        <View style={styles.paused}>
          <SymbolView
            name="pause.circle.fill"
            size={16}
            tintColor={colors.orange}
          />
          <Text style={styles.pausedText}>Queue paused</Text>
          <Pressable
            disabled={busy || working}
            onPress={() => void run(() => api.startQueue())}
            accessibilityRole="button"
          >
            <Text style={[styles.action, (busy || working) && styles.disabled]}>
              Resume
            </Text>
          </Pressable>
        </View>
      ) : null}
      {pending.map((message, index) => {
        const steer = message.streamingBehavior === "steer"
        return (
          <View key={message.pendingId ?? index} style={styles.row}>
            <SymbolView
              name={steer ? "arrow.turn.down.right" : "clock"}
              size={14}
              tintColor={colors.secondaryLabel}
            />
            <Text style={styles.text} numberOfLines={2}>
              {message.text || (message.images?.length ? "Image" : "")}
            </Text>
            <Menu
              items={[
                { title: "Edit", icon: "pencil", onPress: () => edit(message) },
                steer
                  ? {
                      title: "Queue as Follow-up",
                      icon: "clock",
                      onPress: () =>
                        void rewrite(message, {
                          streamingBehavior: "followUp",
                        }),
                    }
                  : {
                      title: "Steer Now",
                      icon: "arrow.turn.down.right",
                      onPress: () =>
                        void rewrite(message, { streamingBehavior: "steer" }),
                    },
                {
                  title: "Remove",
                  icon: "trash",
                  destructive: true,
                  onPress: () =>
                    message.pendingId &&
                    void run(() => api.removePending(message.pendingId!)),
                },
              ]}
            >
              <View style={styles.more} accessibilityLabel="Message actions">
                <SymbolView
                  name="ellipsis.circle"
                  size={20}
                  tintColor={colors.tint}
                />
              </View>
            </Menu>
          </View>
        )
      })}
    </View>
  )
}

const styles = StyleSheet.create({
  wrap: {
    marginHorizontal: 12,
    marginTop: 6,
    backgroundColor: colors.secondaryBackground,
    borderRadius: 16,
    paddingVertical: 4,
  },
  paused: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  pausedText: {
    ...type.footnote,
    fontWeight: "600",
    color: colors.label,
    flex: 1,
  },
  action: { ...type.subheadline, color: colors.tint, fontWeight: "600" },
  disabled: { opacity: 0.4 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingLeft: 12,
    paddingRight: 6,
    minHeight: 40,
  },
  text: { ...type.subheadline, color: colors.label, flex: 1 },
  more: { padding: 6 },
})
