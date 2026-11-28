import * as Haptics from "expo-haptics"
import { SymbolView } from "expo-symbols"
import { useState } from "react"
import { Pressable, StyleSheet, TextInput, View } from "react-native"

import { colors, type } from "./theme"

/**
 * The message field with a Send button. While the agent works and the field
 * is empty, the button is Stop; with text, Send queues a follow-up.
 */
export function Composer({
  working,
  disabled,
  placeholder = "Message",
  onSend,
  onStop,
  autoFocus,
}: {
  working: boolean
  disabled?: boolean
  placeholder?: string
  onSend: (text: string) => Promise<unknown>
  onStop?: () => Promise<unknown>
  autoFocus?: boolean
}) {
  const [text, setText] = useState("")
  const [sending, setSending] = useState(false)
  const hasText = text.trim().length > 0
  const showStop = working && !hasText && Boolean(onStop)

  const send = async () => {
    if (!hasText || sending) return
    const message = text
    setSending(true)
    setText("")
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
    try {
      await onSend(message)
    } catch {
      // Put the text back so the user can try again.
      setText(message)
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error)
    } finally {
      setSending(false)
    }
  }

  const stop = async () => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)
    await onStop?.().catch(() => undefined)
  }

  return (
    <View style={styles.bar}>
      <View style={styles.field}>
        <TextInput
          style={styles.input}
          value={text}
          onChangeText={setText}
          placeholder={working ? "Queue a follow-up" : placeholder}
          placeholderTextColor={colors.tertiaryLabel}
          multiline
          editable={!disabled}
          autoFocus={autoFocus}
          accessibilityLabel="Message"
          testID="composer-input"
        />
        <Pressable
          onPress={() => void (showStop ? stop() : send())}
          disabled={disabled || (!showStop && (!hasText || sending))}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={showStop ? "Stop" : "Send"}
          testID={showStop ? "stop" : "send"}
          style={styles.button}
        >
          <SymbolView
            name={showStop ? "stop.circle.fill" : "arrow.up.circle.fill"}
            size={32}
            tintColor={
              showStop
                ? colors.label
                : hasText && !disabled
                  ? colors.tint
                  : colors.quaternaryLabel
            }
          />
        </Pressable>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  bar: {
    paddingHorizontal: 12,
    paddingTop: 8,
    paddingBottom: 8,
  },
  field: {
    flexDirection: "row",
    alignItems: "flex-end",
    backgroundColor: colors.secondaryBackground,
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.separator,
    paddingLeft: 16,
    paddingRight: 4,
    minHeight: 44,
  },
  input: {
    ...type.body,
    color: colors.label,
    flex: 1,
    maxHeight: 160,
    paddingTop: 11,
    paddingBottom: 11,
  },
  button: { paddingBottom: 5, paddingLeft: 6 },
})
