/**
 * Add a project: a folder on the Mac. Type a path (`~/code/app`) for path
 * completions, or a name to search the folders (`/api/directory-search`),
 * like the web's Add Project dialog.
 */
import * as Haptics from "@/lib/haptics"
import { router, Stack } from "expo-router"
import { SymbolView } from "expo-symbols"
import { useEffect, useState } from "react"
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native"

import { apiPost } from "@/lib/api"
import { shortPath } from "@/lib/format"
import { useServer } from "@/lib/server"
import { useAgents } from "@/lib/use-agents"
import { colors, type } from "@/ui/theme"

type Completion = {
  value: string
  label: string
  description?: string
  isDirectory?: boolean
}

function isPath(text: string) {
  return /^(~|\/|\.)/.test(text)
}

export default function AddProjectScreen() {
  const { server } = useServer()
  const { actions } = useAgents()
  const [text, setText] = useState("")
  const [items, setItems] = useState<Completion[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()

  useEffect(() => {
    const value = text.trim()
    if (!value) {
      setItems([])
      return
    }
    let cancelled = false
    const timer = setTimeout(() => {
      const request = isPath(value)
        ? apiPost<{ items: Completion[] }>(server, "/api/path-completions", {
            prefix: value,
          })
        : apiPost<{ items: Completion[] }>(server, "/api/directory-search", {
            query: value,
          })
      request
        .then((result) => {
          if (cancelled) return
          setItems(
            result.items
              .filter((item) => item.isDirectory !== false)
              .filter(
                (item) => !item.label.startsWith(".") || value.includes("/.")
              )
              .slice(0, 40)
          )
        })
        .catch(() => {
          if (!cancelled) setItems([])
        })
    }, 150)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [text, server])

  const add = async (path: string) => {
    if (!path.trim() || busy) return
    setBusy(true)
    setError(undefined)
    try {
      await actions.addProject(path.trim())
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
      router.back()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
      setBusy(false)
    }
  }

  return (
    <>
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button
          icon="xmark"
          accessibilityLabel="Cancel"
          onPress={() => router.back()}
        />
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button
          icon="checkmark"
          variant="prominent"
          accessibilityLabel="Add"
          disabled={!text.trim() || busy}
          onPress={() => void add(text)}
        />
      </Stack.Toolbar>
      <FlatList
        style={styles.screen}
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        data={items}
        keyExtractor={(item) => item.value}
        ListHeaderComponent={
          <View>
            <View style={styles.field}>
              <SymbolView name="folder" size={20} tintColor={colors.tint} />
              <TextInput
                style={styles.input}
                value={text}
                onChangeText={setText}
                placeholder="~/code/app or a folder name"
                placeholderTextColor={colors.tertiaryLabel}
                autoCapitalize="none"
                autoCorrect={false}
                autoFocus
                returnKeyType="done"
                onSubmitEditing={() => void add(text)}
                accessibilityLabel="Folder path"
                testID="project-path"
              />
              {busy ? <ActivityIndicator /> : null}
            </View>
            <Text style={styles.footer}>
              A folder on the Mac that runs Smith. It shows in the agent list on
              all your devices.
            </Text>
            {error ? <Text style={styles.error}>{error}</Text> : null}
          </View>
        }
        renderItem={({ item, index }) => (
          <Pressable
            onPress={() =>
              isPath(text.trim()) && item.value.endsWith("/")
                ? setText(item.value)
                : void add(item.value)
            }
            onLongPress={() => void add(item.value)}
            style={({ pressed }) => [
              styles.row,
              index === 0 && styles.first,
              index === items.length - 1 && styles.last,
              pressed && styles.pressed,
            ]}
          >
            <SymbolView
              name="folder.fill"
              size={18}
              tintColor={colors.secondaryLabel}
            />
            <View
              style={[
                styles.rowBody,
                index < items.length - 1 && styles.separator,
              ]}
            >
              <Text style={styles.rowTitle} numberOfLines={1}>
                {item.label}
              </Text>
              {item.description ? (
                <Text style={styles.rowDetail} numberOfLines={1}>
                  {shortPath(item.description)}
                </Text>
              ) : null}
            </View>
            {isPath(text.trim()) ? (
              <Pressable
                onPress={() => void add(item.value)}
                hitSlop={8}
                accessibilityLabel={`Add ${item.label}`}
              >
                <SymbolView
                  name="plus.circle.fill"
                  size={22}
                  tintColor={colors.tint}
                />
              </Pressable>
            ) : null}
          </Pressable>
        )}
        ListFooterComponent={<View style={{ height: 32 }} />}
      />
    </>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.groupedBackground },
  field: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    marginHorizontal: 16,
    marginTop: 16,
    paddingHorizontal: 18,
    borderRadius: 26,
    backgroundColor: colors.secondaryGroupedBackground,
  },
  input: { ...type.body, color: colors.label, flex: 1, minHeight: 52 },
  footer: {
    ...type.footnote,
    color: colors.secondaryLabel,
    marginHorizontal: 36,
    marginTop: 8,
    marginBottom: 16,
  },
  error: {
    ...type.footnote,
    color: colors.red,
    marginHorizontal: 36,
    marginBottom: 12,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    marginHorizontal: 16,
    paddingLeft: 18,
    paddingRight: 16,
    backgroundColor: colors.secondaryGroupedBackground,
  },
  first: { borderTopLeftRadius: 22, borderTopRightRadius: 22 },
  last: { borderBottomLeftRadius: 22, borderBottomRightRadius: 22 },
  pressed: { backgroundColor: colors.fill },
  rowBody: { flex: 1, paddingVertical: 11 },
  separator: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.separator,
  },
  rowTitle: { ...type.body, color: colors.label },
  rowDetail: { ...type.footnote, color: colors.secondaryLabel },
})
