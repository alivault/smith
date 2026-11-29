/**
 * The prompts of this agent that wait for the machine (`lib/offline-prompts`),
 * above the composer. They go out by themselves when the machine is online.
 */
import * as Clipboard from "expo-clipboard"
import { SymbolView } from "expo-symbols"
import { StyleSheet, Text, View } from "react-native"

import { removeOfflinePrompt, useOfflinePrompts } from "@/lib/offline-prompts"
import { useServer } from "@/lib/server"

import { Menu } from "./menu"
import { colors, type } from "./theme"

export function OfflineQueue({
  agentPath,
  machineLabel,
}: {
  agentPath: string
  machineLabel: string
}) {
  const { hub, machineId } = useServer()
  const waiting = useOfflinePrompts(hub, machineId, agentPath)
  if (waiting.length === 0) return null
  return (
    <View style={styles.wrap}>
      <View style={styles.header} accessible accessibilityRole="header">
        <SymbolView
          name="icloud.slash"
          size={15}
          tintColor={colors.orange}
          accessibilityElementsHidden
        />
        <Text style={styles.headerText}>
          {waiting.length === 1
            ? `Waiting for ${machineLabel}`
            : `${waiting.length} messages wait for ${machineLabel}`}
        </Text>
      </View>
      {waiting.map((item) => (
        <View key={item.id} style={styles.row}>
          <SymbolView
            name="clock"
            size={14}
            tintColor={colors.secondaryLabel}
            accessibilityElementsHidden
          />
          <Text style={styles.text} numberOfLines={2}>
            {item.message ||
              (item.images.length === 1
                ? "Image"
                : `${item.images.length} images`)}
          </Text>
          <Menu
            items={[
              {
                title: "Copy",
                icon: "doc.on.doc",
                onPress: () => void Clipboard.setStringAsync(item.message),
              },
              {
                title: "Remove",
                icon: "trash",
                destructive: true,
                onPress: () => removeOfflinePrompt(item.id),
              },
            ]}
          >
            <View
              style={styles.more}
              accessible
              accessibilityRole="button"
              accessibilityLabel="Waiting message actions"
            >
              <SymbolView
                name="ellipsis.circle"
                size={20}
                tintColor={colors.tint}
              />
            </View>
          </Menu>
        </View>
      ))}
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
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  headerText: {
    ...type.footnote,
    fontWeight: "600",
    color: colors.label,
    flex: 1,
  },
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
