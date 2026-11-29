/**
 * The Commands palette (⌘K), like the web's command palette: the commands
 * that apply where it opened, with their keyboard shortcuts. Type to
 * filter, Return runs the first match, a tap runs one.
 */
import { router, Stack } from "expo-router"
import { useMemo, useState } from "react"
import {
  Pressable,
  SectionList,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native"

import {
  getPaletteCommands,
  shortcutLabel,
  useScreenKeyCommands,
  type KeyCommand,
} from "@/lib/key-commands"
import { colors, type } from "@/ui/theme"

export default function CommandsScreen() {
  const [query, setQuery] = useState("")
  const [commands] = useState(getPaletteCommands)

  const sections = useMemo(() => {
    const needle = query.trim().toLowerCase()
    const groups = new Map<string, KeyCommand[]>()
    for (const command of commands) {
      if (
        needle &&
        !`${command.group} ${command.title}`.toLowerCase().includes(needle)
      )
        continue
      groups.set(command.group, [...(groups.get(command.group) ?? []), command])
    }
    return [...groups].map(([title, data]) => ({ title, data }))
  }, [commands, query])

  const run = (command: KeyCommand) => {
    router.back()
    // After the sheet goes, so a command that opens a screen opens it on
    // the screen under the palette.
    requestAnimationFrame(() => command.run())
  }

  useScreenKeyCommands("commands", [
    {
      id: "commands.close",
      title: "Close",
      input: "escape",
      modifiers: [],
      group: "Commands",
      hideInPalette: true,
      run: () => router.back(),
    },
  ])

  return (
    <View style={styles.screen}>
      <Stack.Screen options={{ title: "Commands" }} />
      <View style={styles.field}>
        <TextInput
          style={styles.input}
          value={query}
          onChangeText={setQuery}
          placeholder="Search Commands"
          placeholderTextColor={colors.tertiaryLabel}
          autoFocus
          autoCorrect={false}
          autoCapitalize="none"
          clearButtonMode="while-editing"
          returnKeyType="go"
          onSubmitEditing={() => {
            const first = sections[0]?.data[0]
            if (first) run(first)
          }}
          accessibilityLabel="Search Commands"
        />
      </View>
      <SectionList
        sections={sections}
        keyExtractor={(command) => command.id}
        keyboardShouldPersistTaps="handled"
        stickySectionHeadersEnabled={false}
        contentContainerStyle={styles.content}
        renderSectionHeader={({ section }) => (
          <Text style={styles.header}>{section.title}</Text>
        )}
        renderItem={({ item, index, section }) => (
          <Pressable
            onPress={() => run(item)}
            style={({ pressed }) => [
              styles.row,
              index === 0 && styles.firstRow,
              index === section.data.length - 1 && styles.lastRow,
              pressed && styles.pressed,
            ]}
            accessibilityRole="button"
            accessibilityHint={
              item.input ? `Shortcut ${shortcutLabel(item)}` : undefined
            }
          >
            <View style={[styles.rowInner, index > 0 && styles.separator]}>
              <Text style={styles.title} numberOfLines={1}>
                {item.title}
              </Text>
              <Text style={styles.shortcut}>{shortcutLabel(item)}</Text>
            </View>
          </Pressable>
        )}
        ListEmptyComponent={
          <Text style={styles.empty}>
            {commands.length ? "No Matching Commands" : "No Commands Here"}
          </Text>
        }
      />
    </View>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.groupedBackground },
  field: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 4 },
  input: {
    ...type.body,
    backgroundColor: colors.tertiaryFill,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    color: colors.label,
  },
  content: { paddingHorizontal: 16, paddingBottom: 40 },
  header: {
    ...type.footnote,
    color: colors.secondaryLabel,
    textTransform: "uppercase",
    marginHorizontal: 16,
    marginTop: 18,
    marginBottom: 6,
  },
  row: { backgroundColor: colors.secondaryGroupedBackground },
  firstRow: { borderTopLeftRadius: 14, borderTopRightRadius: 14 },
  lastRow: { borderBottomLeftRadius: 14, borderBottomRightRadius: 14 },
  pressed: { backgroundColor: colors.fill },
  rowInner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    marginLeft: 16,
    paddingRight: 16,
    minHeight: 44,
  },
  separator: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.separator,
  },
  title: { ...type.body, color: colors.label, flex: 1 },
  shortcut: {
    ...type.body,
    color: colors.secondaryLabel,
    fontVariant: ["tabular-nums"],
  },
  empty: {
    ...type.subheadline,
    color: colors.secondaryLabel,
    textAlign: "center",
    marginTop: 40,
  },
})
