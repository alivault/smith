/**
 * The screens of the app, in one native stack. On iPad this stack is the
 * detail column of the split view (`ui/shell.tsx`).
 *
 * On iPad (iOS 26) the detail column lies under the floating sidebar, and
 * its safe area starts after it. The navigation bar follows the safe
 * area; React Native content does not. A safe area provider in the column
 * measures it, and each screen's content gets it as padding.
 */
import { Stack } from "expo-router"
import {
  SafeAreaProvider,
  useSafeAreaInsets,
} from "react-native-safe-area-context"

import { useIsSplit } from "@/lib/layout"

/** The routes that show as a sheet or a modal (see their options below). */
const PRESENTED = new Set([
  "agent/[id]/tree",
  "agent/[id]/fork",
  "agent/[id]/create-pr",
  "image",
  "add-project",
  "text",
  "commands",
  "new-agent",
])

export default function AppLayout() {
  const split = useIsSplit()
  if (!split) return <Screens />
  return (
    <SafeAreaProvider>
      <Screens split />
    </SafeAreaProvider>
  )
}

function Screens({ split = false }: { split?: boolean }) {
  const insets = useSafeAreaInsets()
  return (
    <Stack
      screenOptions={({ route }) =>
        // Sheets and modals lie over the whole window, not in the column.
        split && !PRESENTED.has(route.name)
          ? {
              contentStyle: {
                paddingLeft: insets.left,
                paddingRight: insets.right,
              },
            }
          : {}
      }
    >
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
      <Stack.Screen name="agent/[id]/job" options={{ title: "Job" }} />
      <Stack.Screen name="agent/[id]/browser" options={{ title: "Browser" }} />
      <Stack.Screen name="agent/[id]/doc" options={{ title: "" }} />
      <Stack.Screen
        name="agent/[id]/prompt"
        options={{ title: "System Prompt" }}
      />
      <Stack.Screen
        name="agent/[id]/terminal"
        options={{ title: "Terminal" }}
      />
      <Stack.Screen name="agent/[id]/files" options={{ title: "Files" }} />
      <Stack.Screen name="agent/[id]/file" options={{ title: "" }} />
      <Stack.Screen
        name="agent/[id]/changes"
        options={{ title: "Changes", headerLargeTitle: false }}
      />
      <Stack.Screen name="agent/[id]/diff" options={{ title: "" }} />
      <Stack.Screen name="agent/[id]/commit" options={{ title: "Commit" }} />
      <Stack.Screen
        name="agent/[id]/commits"
        options={{ title: "Search Commits" }}
      />
      <Stack.Screen
        name="agent/[id]/branches"
        options={{ title: "Branches" }}
      />
      <Stack.Screen name="agent/[id]/github" options={{ title: "GitHub" }} />
      <Stack.Screen name="agent/[id]/pr" options={{ title: "" }} />
      <Stack.Screen name="agent/[id]/pr-diff" options={{ title: "Changes" }} />
      <Stack.Screen name="agent/[id]/issue" options={{ title: "" }} />
      <Stack.Screen name="agent/[id]/run" options={{ title: "Run" }} />
      <Stack.Screen name="agent/[id]/run-log" options={{ title: "Log" }} />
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
      <Stack.Screen name="reorder" options={{ title: "Reorder" }} />
      <Stack.Screen
        name="commands"
        options={{ presentation: "modal", title: "Commands" }}
      />
      <Stack.Screen
        name="agent/[id]/create-pr"
        options={{ presentation: "modal", title: "Create Pull Request" }}
      />
      <Stack.Screen
        name="new-agent"
        options={{
          presentation: "modal",
          title: "New Agent",
        }}
      />
    </Stack>
  )
}
