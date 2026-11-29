/**
 * The MCP servers of the shown machine (Pi's `mcp.json`): their state,
 * sign-in for HTTP servers, reconnect, and reload of the file.
 */
import { Stack } from "expo-router"
import * as WebBrowser from "expo-web-browser"
import { useCallback, useState } from "react"
import {
  ActionSheetIOS,
  ActivityIndicator,
  Alert,
  ScrollView,
  StyleSheet,
  View,
} from "react-native"

import * as Haptics from "@/lib/haptics"
import { useServerValue, useSettingsApi, type McpServer } from "@/lib/settings"
import { GroupRow, GroupSection } from "@/ui/grouped"
import { colors } from "@/ui/theme"

function statusText(server: McpServer) {
  const status = server.connected
    ? `Connected · ${server.toolCount} tools`
    : server.needsAuth
      ? "Needs sign-in"
      : (server.error ?? "Not connected")
  return server.signedIn ? `${status} · signed in` : status
}

function errorText(reason: unknown) {
  return reason instanceof Error ? reason.message : String(reason)
}

export default function McpScreen() {
  const api = useSettingsApi()
  const load = useCallback(() => api.mcpServers(), [api])
  const { value, setValue, error, reload } = useServerValue(load)
  const [busy, setBusy] = useState<string>()

  const run = async (name: string, work: () => Promise<unknown>) => {
    setBusy(name)
    try {
      await work()
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
      await reload()
    } catch (reason) {
      Alert.alert("Could Not Change the Server", errorText(reason))
    } finally {
      setBusy(undefined)
    }
  }

  const actions = (server: McpServer) => {
    const options = [
      ...(server.transport === "http"
        ? [server.signedIn ? "Sign Out" : "Sign In"]
        : []),
      "Reconnect",
      "Cancel",
    ]
    ActionSheetIOS.showActionSheetWithOptions(
      {
        title: server.name,
        message: statusText(server),
        options,
        cancelButtonIndex: options.length - 1,
      },
      (index) => {
        const option = options[index]
        if (option === "Reconnect")
          void run(server.name, () => api.mcpAction(server.name, "reconnect"))
        if (option === "Sign Out")
          void run(server.name, () => api.mcpAction(server.name, "signout"))
        if (option === "Sign In")
          void run(server.name, async () => {
            const result = await api.mcpAction(server.name, "auth")
            if (result.authorizationUrl)
              await WebBrowser.openAuthSessionAsync(result.authorizationUrl)
          })
      }
    )
  }

  const servers = value?.servers ?? []
  return (
    <ScrollView
      style={styles.screen}
      contentInsetAdjustmentBehavior="automatic"
    >
      <Stack.Screen options={{ title: "MCP Servers" }} />
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button
          icon="arrow.clockwise"
          accessibilityLabel="Read mcp.json again"
          disabled={busy === "reload"}
          onPress={() =>
            void run("reload", async () => setValue(await api.mcpReload()))
          }
        />
      </Stack.Toolbar>
      {!value ? (
        error ? (
          <GroupSection>
            <GroupRow
              icon="exclamationmark.triangle"
              iconColor={colors.orange}
              title="Could not load the servers"
              subtitle={error}
            />
          </GroupSection>
        ) : (
          <ActivityIndicator style={styles.loading} />
        )
      ) : (
        <GroupSection
          footer={
            servers.length === 0
              ? "No MCP servers. Add them to the mcp.json file of Pi on the server, then tap Reload."
              : "Add servers to the mcp.json file of Pi. Tap a server for its actions."
          }
        >
          {servers.map((server) => (
            <GroupRow
              key={server.name}
              iconNode={
                busy === server.name ? (
                  <ActivityIndicator size="small" />
                ) : (
                  <View style={styles.dotBox}>
                    <View
                      style={[
                        styles.dot,
                        {
                          backgroundColor: server.connected
                            ? colors.green
                            : server.needsAuth
                              ? colors.orange
                              : colors.red,
                        },
                      ]}
                    />
                  </View>
                )
              }
              title={server.name}
              subtitle={statusText(server)}
              chevron
              onPress={() => actions(server)}
            />
          ))}
        </GroupSection>
      )}
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.groupedBackground },
  loading: { marginTop: 40 },
  dotBox: { width: 22, alignItems: "center" },
  dot: { width: 10, height: 10, borderRadius: 5 },
})
