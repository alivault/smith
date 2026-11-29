import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from "expo-router"
import { useEffect } from "react"
import { Appearance, useColorScheme } from "react-native"
import { GestureHandlerRootView } from "react-native-gesture-handler"
import { KeyboardProvider } from "react-native-keyboard-controller"

import { MachinesProvider } from "@/lib/machines"
import { AgentNotifications } from "@/lib/notify"
import { usePrefs } from "@/lib/prefs"
import { ServerProvider } from "@/lib/server"
import { AgentsProvider } from "@/lib/use-agents"

export default function RootLayout() {
  const scheme = useColorScheme()
  const { theme } = usePrefs()
  useEffect(() => {
    Appearance.setColorScheme(theme === "auto" ? "unspecified" : theme)
  }, [theme])
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <KeyboardProvider>
        <ServerProvider>
          <MachinesProvider>
            <AgentsProvider>
              <AgentNotifications />
              <ThemeProvider
                value={scheme === "dark" ? DarkTheme : DefaultTheme}
              >
                <Stack>
                  <Stack.Screen name="index" options={{ headerShown: false }} />
                  <Stack.Screen
                    name="connect"
                    options={{ title: "Server", headerLargeTitleEnabled: true }}
                  />
                  <Stack.Screen
                    name="machines"
                    options={{
                      title: "Machines",
                      headerLargeTitleEnabled: true,
                    }}
                  />
                  <Stack.Screen name="machine/[id]" options={{ title: "" }} />
                  <Stack.Screen
                    name="settings/index"
                    options={{
                      title: "Settings",
                      headerLargeTitleEnabled: true,
                    }}
                  />
                  <Stack.Screen
                    name="agents"
                    options={{
                      title: "Agents",
                      headerLargeTitleEnabled: true,
                      headerTransparent: true,
                    }}
                  />
                  <Stack.Screen
                    name="agent/[id]/index"
                    options={{
                      title: "",
                      headerBackButtonDisplayMode: "minimal",
                    }}
                  />
                  <Stack.Screen
                    name="agent/[id]/panel"
                    options={{ title: "Agent", headerLargeTitle: false }}
                  />
                  <Stack.Screen
                    name="agent/[id]/job"
                    options={{ title: "Job" }}
                  />
                  <Stack.Screen
                    name="agent/[id]/browser"
                    options={{ title: "Browser" }}
                  />
                  <Stack.Screen name="agent/[id]/doc" options={{ title: "" }} />
                  <Stack.Screen
                    name="agent/[id]/prompt"
                    options={{ title: "System Prompt" }}
                  />
                  <Stack.Screen
                    name="agent/[id]/terminal"
                    options={{ title: "Terminal" }}
                  />
                  <Stack.Screen
                    name="agent/[id]/files"
                    options={{ title: "Files" }}
                  />
                  <Stack.Screen
                    name="agent/[id]/file"
                    options={{ title: "" }}
                  />
                  <Stack.Screen
                    name="agent/[id]/changes"
                    options={{ title: "Changes", headerLargeTitle: false }}
                  />
                  <Stack.Screen
                    name="agent/[id]/diff"
                    options={{ title: "" }}
                  />
                  <Stack.Screen
                    name="agent/[id]/commit"
                    options={{ title: "Commit" }}
                  />
                  <Stack.Screen
                    name="agent/[id]/branches"
                    options={{ title: "Branches" }}
                  />
                  <Stack.Screen
                    name="agent/[id]/github"
                    options={{ title: "GitHub" }}
                  />
                  <Stack.Screen name="agent/[id]/pr" options={{ title: "" }} />
                  <Stack.Screen
                    name="agent/[id]/pr-diff"
                    options={{ title: "Changes" }}
                  />
                  <Stack.Screen
                    name="agent/[id]/issue"
                    options={{ title: "" }}
                  />
                  <Stack.Screen
                    name="agent/[id]/run"
                    options={{ title: "Run" }}
                  />
                  <Stack.Screen
                    name="agent/[id]/run-log"
                    options={{ title: "Log" }}
                  />
                  <Stack.Screen
                    name="agent/[id]/tree"
                    options={{
                      presentation: "formSheet",
                      sheetAllowedDetents: [0.6, 1],
                      sheetGrabberVisible: true,
                      title: "Conversation Tree",
                    }}
                  />
                  <Stack.Screen
                    name="agent/[id]/fork"
                    options={{
                      presentation: "formSheet",
                      sheetAllowedDetents: [0.6, 1],
                      sheetGrabberVisible: true,
                      title: "Fork from a Message",
                    }}
                  />
                  <Stack.Screen
                    name="image"
                    options={{
                      presentation: "fullScreenModal",
                      title: "",
                      headerTransparent: true,
                      headerTintColor: "#fff",
                    }}
                  />
                  <Stack.Screen
                    name="search"
                    options={{
                      title: "Search Messages",
                      headerBackButtonDisplayMode: "minimal",
                    }}
                  />
                  <Stack.Screen
                    name="archived"
                    options={{
                      title: "Archived Agents",
                      headerLargeTitleEnabled: true,
                      headerTransparent: true,
                      headerBackButtonDisplayMode: "minimal",
                    }}
                  />
                  <Stack.Screen
                    name="add-project"
                    options={{ presentation: "modal", title: "Add Project" }}
                  />
                  <Stack.Screen
                    name="text"
                    options={{ presentation: "modal", title: "Select Text" }}
                  />
                  <Stack.Screen
                    name="new-agent"
                    options={{
                      presentation: "modal",
                      title: "New Agent",
                    }}
                  />
                </Stack>
              </ThemeProvider>
            </AgentsProvider>
          </MachinesProvider>
        </ServerProvider>
      </KeyboardProvider>
    </GestureHandlerRootView>
  )
}
