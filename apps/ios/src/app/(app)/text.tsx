/** A message as plain text, to select a part of it. */
import { router, Stack, useLocalSearchParams } from "expo-router"
import { StyleSheet, TextInput } from "react-native"

import { colors, type } from "@/ui/theme"

export default function TextScreen() {
  const { text } = useLocalSearchParams<{ text: string }>()
  return (
    <>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button
          icon="checkmark"
          variant="prominent"
          accessibilityLabel="Done"
          onPress={() => router.back()}
        />
      </Stack.Toolbar>
      <TextInput
        style={styles.text}
        value={String(text ?? "")}
        editable={false}
        multiline
        scrollEnabled
      />
    </>
  )
}

const styles = StyleSheet.create({
  text: {
    ...type.body,
    flex: 1,
    color: colors.label,
    backgroundColor: colors.background,
    padding: 20,
  },
})
