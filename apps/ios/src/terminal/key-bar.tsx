/**
 * The keys that the iOS keyboard does not have, for a terminal: Esc, Tab,
 * Ctrl (for the next key), the arrows, and common symbols. Like the key
 * rows of Blink and Termius.
 */
import * as Clipboard from "expo-clipboard"
import * as Haptics from "@/lib/haptics"
import { SymbolView, type SFSymbol } from "expo-symbols"
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native"

import { colors, type } from "@/ui/theme"

type Key = { label?: string; icon?: SFSymbol; data?: string; a11y: string }

const KEYS: Key[] = [
  { label: "esc", data: "\x1b", a11y: "Escape" },
  { label: "tab", data: "\t", a11y: "Tab" },
  { icon: "arrow.up", data: "\x1b[A", a11y: "Up" },
  { icon: "arrow.down", data: "\x1b[B", a11y: "Down" },
  { icon: "arrow.left", data: "\x1b[D", a11y: "Left" },
  { icon: "arrow.right", data: "\x1b[C", a11y: "Right" },
  { label: "|", data: "|", a11y: "Pipe" },
  { label: "~", data: "~", a11y: "Tilde" },
  { label: "/", data: "/", a11y: "Slash" },
  { label: "-", data: "-", a11y: "Dash" },
  { label: "^C", data: "\x03", a11y: "Control C" },
  { label: "^D", data: "\x04", a11y: "Control D" },
]

export function KeyBar({
  ctrl,
  onCtrl,
  onKey,
  onHideKeyboard,
}: {
  ctrl: boolean
  onCtrl: () => void
  onKey: (data: string) => void
  onHideKeyboard: () => void
}) {
  const press = (data: string) => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
    onKey(data)
  }
  return (
    <View style={styles.bar}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="always"
        contentContainerStyle={styles.keys}
      >
        <Pressable
          onPress={() => {
            void Haptics.selectionAsync()
            onCtrl()
          }}
          style={[styles.key, ctrl && styles.keyOn]}
          accessibilityLabel="Control"
          accessibilityState={{ selected: ctrl }}
        >
          <Text style={[styles.label, ctrl && styles.labelOn]}>ctrl</Text>
        </Pressable>
        {KEYS.map((key) => (
          <Pressable
            key={key.a11y}
            onPress={() => key.data && press(key.data)}
            style={({ pressed }) => [styles.key, pressed && styles.pressed]}
            accessibilityLabel={key.a11y}
          >
            {key.icon ? (
              <SymbolView name={key.icon} size={15} tintColor={colors.label} />
            ) : (
              <Text style={styles.label}>{key.label}</Text>
            )}
          </Pressable>
        ))}
        <Pressable
          onPress={() =>
            void Clipboard.getStringAsync().then((text) => {
              if (text) onKey(text)
            })
          }
          style={({ pressed }) => [styles.key, pressed && styles.pressed]}
          accessibilityLabel="Paste"
        >
          <SymbolView
            name="doc.on.clipboard"
            size={15}
            tintColor={colors.label}
          />
        </Pressable>
      </ScrollView>
      <Pressable
        onPress={onHideKeyboard}
        style={styles.hide}
        accessibilityLabel="Hide keyboard"
      >
        <SymbolView
          name="keyboard.chevron.compact.down"
          size={18}
          tintColor={colors.label}
        />
      </Pressable>
    </View>
  )
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: colors.secondaryBackground,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.separator,
    paddingVertical: 6,
  },
  keys: { gap: 6, paddingHorizontal: 8 },
  key: {
    minWidth: 40,
    height: 34,
    paddingHorizontal: 10,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.tertiaryBackground,
  },
  keyOn: { backgroundColor: colors.tint },
  pressed: { backgroundColor: colors.fill },
  label: { ...type.subheadline, color: colors.label, fontWeight: "500" },
  labelOn: { color: "white" },
  hide: { paddingHorizontal: 12, height: 34, justifyContent: "center" },
})
