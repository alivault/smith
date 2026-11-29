import * as Haptics from "@/lib/haptics"
import { router, useNavigation } from "expo-router"
import { useEffect, useState } from "react"
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native"

import { checkHealth, normalizeServerUrl } from "@/lib/api"
import { useServer } from "@/lib/server"
import type { Health } from "@/lib/types"
import { colors, type } from "@/ui/theme"

export default function ConnectScreen() {
  const { hub: server, setServer } = useServer()
  const navigation = useNavigation()
  const [input, setInput] = useState(server)
  const [checking, setChecking] = useState(false)
  const [health, setHealth] = useState<Health>()
  const [error, setError] = useState<string>()

  useEffect(() => {
    if (!server) return
    checkHealth(server)
      .then(setHealth)
      .catch(() => undefined)
  }, [server])

  const connect = async () => {
    const url = normalizeServerUrl(input)
    if (!url) return
    setChecking(true)
    setError(undefined)
    setHealth(undefined)
    try {
      const result = await checkHealth(url)
      if (!result.version) throw new Error("This is not a Smith server.")
      setHealth(result)
      setInput(url)
      const first = !server
      await setServer(url)
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
      if (first || !navigation.canGoBack()) router.replace("/agents")
      else router.back()
    } catch (reason) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error)
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setChecking(false)
    }
  }

  const forget = async () => {
    await setServer("")
    setInput("")
    setHealth(undefined)
  }

  const canConnect = normalizeServerUrl(input) !== "" && !checking

  return (
    <ScrollView
      style={styles.screen}
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="interactive"
    >
      <Text style={styles.sectionHeader}>SMITH SERVER</Text>
      <View style={styles.group}>
        <TextInput
          style={styles.input}
          value={input}
          onChangeText={setInput}
          placeholder="https://your-mac.tailnet.ts.net"
          placeholderTextColor={colors.tertiaryLabel}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          textContentType="URL"
          returnKeyType="go"
          clearButtonMode="while-editing"
          onSubmitEditing={() => void connect()}
          accessibilityLabel="Server URL"
          testID="server-url"
        />
      </View>
      <Text style={styles.footer}>
        The address where you open Smith in a browser: your Mac on Tailscale
        (https://….ts.net), or http://127.0.0.1:3141 in the simulator. Smith has
        no password; Tailscale or your network controls who can reach it.
      </Text>

      <View style={styles.group}>
        <Pressable
          style={({ pressed }) => [styles.row, pressed && styles.pressed]}
          onPress={() => void connect()}
          disabled={!canConnect}
          accessibilityRole="button"
          testID="connect"
        >
          <Text
            style={[
              styles.rowText,
              { color: canConnect ? colors.tint : colors.tertiaryLabel },
            ]}
          >
            {checking ? "Connecting…" : "Connect"}
          </Text>
          {checking ? <ActivityIndicator /> : null}
        </Pressable>
      </View>

      {error ? (
        <Text style={[styles.footer, { color: colors.red }]}>{error}</Text>
      ) : null}

      {server ? (
        <>
          <Text style={styles.sectionHeader}>CONNECTED</Text>
          <View style={styles.group}>
            <View style={styles.row}>
              <Text style={styles.rowText}>Address</Text>
              <Text style={styles.value} numberOfLines={1}>
                {server.replace(/^https?:\/\//, "")}
              </Text>
            </View>
            <View style={styles.separator} />
            <View style={styles.row}>
              <Text style={styles.rowText}>Version</Text>
              <Text style={styles.value}>
                {health ? `Smith ${health.version}` : "…"}
              </Text>
            </View>
          </View>
          <View style={styles.group}>
            <Pressable
              style={({ pressed }) => [styles.row, pressed && styles.pressed]}
              onPress={() => void forget()}
              accessibilityRole="button"
            >
              <Text style={[styles.rowText, { color: colors.red }]}>
                Forget Server
              </Text>
            </Pressable>
          </View>
        </>
      ) : null}
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.groupedBackground },
  sectionHeader: {
    ...type.footnote,
    color: colors.secondaryLabel,
    marginTop: 24,
    marginBottom: 6,
    marginHorizontal: 36,
  },
  group: {
    backgroundColor: colors.secondaryGroupedBackground,
    borderRadius: 26,
    marginHorizontal: 16,
    marginTop: 8,
    overflow: "hidden",
  },
  input: {
    ...type.body,
    color: colors.label,
    paddingHorizontal: 20,
    minHeight: 52,
  },
  footer: {
    ...type.footnote,
    color: colors.secondaryLabel,
    marginHorizontal: 36,
    marginTop: 8,
  },
  row: {
    minHeight: 52,
    paddingHorizontal: 20,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  pressed: { backgroundColor: colors.fill },
  rowText: { ...type.body, color: colors.label },
  value: { ...type.body, color: colors.secondaryLabel, flexShrink: 1 },
  separator: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.separator,
    marginLeft: 20,
  },
})
