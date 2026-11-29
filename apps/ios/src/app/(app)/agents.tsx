/**
 * The agents. On iPad the sidebar shows them, so this screen, the root of
 * the detail column, asks the user to pick one.
 */
import { router, Stack } from "expo-router"
import { SymbolView } from "expo-symbols"
import { Pressable, StyleSheet, Text, View } from "react-native"

import { useIsSplit } from "@/lib/layout"
import { AgentsList } from "@/ui/agents-list"
import { colors, type } from "@/ui/theme"

export default function AgentsScreen() {
  const split = useIsSplit()
  if (!split) return <AgentsList />
  return (
    <View style={styles.empty}>
      <Stack.Screen options={{ title: "", headerTransparent: true }} />
      <SymbolView
        accessibilityElementsHidden
        name="bubble.left.and.text.bubble.right"
        size={56}
        tintColor={colors.tertiaryLabel}
      />
      <Text style={styles.title}>No Agent Selected</Text>
      <Text style={styles.text}>
        Choose an agent in the sidebar, or start a new one.
      </Text>
      <Pressable
        onPress={() => router.push("/new-agent")}
        accessibilityRole="button"
      >
        <Text style={styles.action}>New Agent</Text>
      </Pressable>
    </View>
  )
}

const styles = StyleSheet.create({
  empty: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    padding: 40,
    backgroundColor: colors.background,
  },
  title: { ...type.title2, color: colors.label, marginTop: 8 },
  text: {
    ...type.subheadline,
    color: colors.secondaryLabel,
    textAlign: "center",
  },
  action: { ...type.body, color: colors.tint, marginTop: 8 },
})
