import { DarkTheme, DefaultTheme, ThemeProvider } from "expo-router"
import { useEffect } from "react"
import { Alert, Appearance, useColorScheme } from "react-native"
import { GestureHandlerRootView } from "react-native-gesture-handler"
import { KeyboardProvider } from "react-native-keyboard-controller"

import { MachinesProvider } from "@/lib/machines"
import { AgentNotifications } from "@/lib/notify"
import { OfflinePromptSender } from "@/lib/offline-prompts"
import { usePrefs } from "@/lib/prefs"
import { ServerProvider } from "@/lib/server"
import { AgentsProvider } from "@/lib/use-agents"
import { Shell } from "@/ui/shell"

/**
 * The providers of the app, and the shell: a split view on iPad, or the
 * stack of screens on iPhone.
 */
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
              <OfflinePromptSender
                onRefused={(item, error) =>
                  Alert.alert(
                    "A Waiting Message Was Not Sent",
                    `${error instanceof Error ? error.message : String(error)}\n\n${item.message}`
                  )
                }
              />
              <ThemeProvider
                value={scheme === "dark" ? DarkTheme : DefaultTheme}
              >
                <Shell />
              </ThemeProvider>
            </AgentsProvider>
          </MachinesProvider>
        </ServerProvider>
      </KeyboardProvider>
    </GestureHandlerRootView>
  )
}
