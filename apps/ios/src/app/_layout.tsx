import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from "expo-router"
import { StatusBar } from "expo-status-bar"
import { useColorScheme } from "react-native"
import { GestureHandlerRootView } from "react-native-gesture-handler"
import { KeyboardProvider } from "react-native-keyboard-controller"

import { ServerProvider } from "@/lib/server"
import { AgentsProvider } from "@/lib/use-agents"

export default function RootLayout() {
  const scheme = useColorScheme()
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <KeyboardProvider>
        <ServerProvider>
          <AgentsProvider>
            <ThemeProvider value={scheme === "dark" ? DarkTheme : DefaultTheme}>
              {/* "auto" misses a change of appearance while the app runs. */}
              <StatusBar style={scheme === "dark" ? "light" : "dark"} />
              <Stack>
                <Stack.Screen name="index" options={{ headerShown: false }} />
                <Stack.Screen
                  name="connect"
                  options={{ title: "Server", headerLargeTitleEnabled: true }}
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
        </ServerProvider>
      </KeyboardProvider>
    </GestureHandlerRootView>
  )
}
