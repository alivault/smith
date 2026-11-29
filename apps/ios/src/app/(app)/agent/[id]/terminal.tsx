/**
 * The agent's shells (the web's terminal panel): tabs of shells in the
 * agent's folder, with a key bar above the keyboard. The shells live on
 * the server; a tab attaches to its shell again after the app closes.
 */
import * as Haptics from "@/lib/haptics"
import { Stack } from "expo-router"
import { useEffect, useMemo, useRef, useState } from "react"
import {
  ActionSheetIOS,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native"
import { KeyboardAvoidingView } from "react-native-keyboard-controller"
import { useSafeAreaInsets } from "react-native-safe-area-context"

import { projectName } from "@/lib/format"
import { getPrefs, setPrefs, usePrefs } from "@/lib/prefs"
import { agentContext, useServer } from "@/lib/server"
import { useWorkspace } from "@/lib/workspace"
import { KeyBar } from "@/terminal/key-bar"
import {
  TerminalView,
  type TerminalHandle,
  type TerminalStatus,
} from "@/terminal/terminal-view"
import { colors, type } from "@/ui/theme"

type Tab = { key: string; title: string }

/** Keep the tabs of this many agents; older ones go. */
const MAX_AGENTS = 40

function newKey() {
  return `ios-shell-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
}

function saveTabs(agentPath: string, tabs: Tab[]) {
  const all = { ...getPrefs().terminalTabs }
  delete all[agentPath]
  const entries = Object.entries(all).slice(-(MAX_AGENTS - 1))
  setPrefs({
    terminalTabs: Object.fromEntries(
      tabs.length > 0 ? [...entries, [agentPath, tabs]] : entries
    ),
  })
}

export default function TerminalScreen() {
  const { agentPath, cwd } = useWorkspace()
  const { server, installId } = useServer()
  const prefs = usePrefs()
  const insets = useSafeAreaInsets()
  const terminal = useRef<TerminalHandle>(null)
  const [ctrl, setCtrl] = useState(false)
  const [status, setStatus] = useState<TerminalStatus>({ state: "connecting" })

  const stored = prefs.terminalTabs[agentPath]
  const [initial] = useState<Tab[]>(() =>
    stored?.length ? stored : [{ key: newKey(), title: "Shell" }]
  )
  const tabs = stored?.length ? stored : initial
  // Keep the first tab's key, so the screen attaches to the same shell
  // the next time.
  useEffect(() => {
    if (!getPrefs().terminalTabs[agentPath]?.length)
      saveTabs(agentPath, initial)
  }, [agentPath, initial])
  const [activeKey, setActiveKey] = useState(tabs[0]!.key)
  const active = tabs.find((tab) => tab.key === activeKey) ?? tabs[0]!

  const query = useMemo(
    () => ({ context: agentContext(installId, agentPath), agent: agentPath }),
    [installId, agentPath]
  )

  const addTab = () => {
    const tab = { key: newKey(), title: `Shell ${tabs.length + 1}` }
    saveTabs(agentPath, [...tabs, tab])
    setActiveKey(tab.key)
    void Haptics.selectionAsync()
  }

  const closeTab = (tab: Tab) => {
    Alert.alert(`Close ${tab.title}?`, "The shell and its programs end.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Close",
        style: "destructive",
        onPress: () => {
          if (tab.key === active.key) void terminal.current?.close()
          const rest = tabs.filter((entry) => entry.key !== tab.key)
          const next =
            rest.length > 0 ? rest : [{ key: newKey(), title: "Shell" }]
          saveTabs(agentPath, next)
          if (tab.key === active.key) setActiveKey(next[0]!.key)
        },
      },
    ])
  }

  const renameTab = (tab: Tab) =>
    Alert.prompt(
      "Rename Tab",
      undefined,
      (title) => {
        if (!title?.trim()) return
        saveTabs(
          agentPath,
          tabs.map((entry) =>
            entry.key === tab.key ? { ...entry, title: title.trim() } : entry
          )
        )
      },
      "plain-text",
      tab.title
    )

  const tabActions = (tab: Tab) =>
    ActionSheetIOS.showActionSheetWithOptions(
      {
        title: tab.title,
        options: ["Rename", "Close", "Cancel"],
        destructiveButtonIndex: 1,
        cancelButtonIndex: 2,
      },
      (index) => {
        if (index === 0) renameTab(tab)
        if (index === 1) closeTab(tab)
      }
    )

  const subtitle =
    status.state === "open"
      ? [status.shell, projectName(status.cwd ?? cwd)]
          .filter(Boolean)
          .join(" · ")
      : status.state === "exited"
        ? `Exited with ${status.exitCode}`
        : status.state === "error"
          ? status.message
          : "Connecting…"

  const fontSize = prefs.terminalFontSize

  return (
    <>
      <Stack.Screen
        options={{
          title: "Terminal",
          headerTitle: () => (
            <View style={styles.header}>
              <Text style={styles.title}>Terminal</Text>
              <Text style={styles.subtitle} numberOfLines={1}>
                {subtitle}
              </Text>
            </View>
          ),
        }}
      />
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button
          icon="plus"
          accessibilityLabel="New Tab"
          onPress={addTab}
        />
        <Stack.Toolbar.Menu icon="ellipsis" accessibilityLabel="More">
          <Stack.Toolbar.MenuAction
            icon="textformat.size.larger"
            onPress={() =>
              setPrefs({ terminalFontSize: Math.min(20, fontSize + 1) })
            }
          >
            Bigger Text
          </Stack.Toolbar.MenuAction>
          <Stack.Toolbar.MenuAction
            icon="textformat.size.smaller"
            onPress={() =>
              setPrefs({ terminalFontSize: Math.max(8, fontSize - 1) })
            }
          >
            Smaller Text
          </Stack.Toolbar.MenuAction>
          <Stack.Toolbar.MenuAction
            icon="eraser"
            onPress={() => terminal.current?.clear()}
          >
            Clear Scrollback
          </Stack.Toolbar.MenuAction>
          <Stack.Toolbar.MenuAction
            icon="pencil"
            onPress={() => renameTab(active)}
          >
            Rename Tab
          </Stack.Toolbar.MenuAction>
          <Stack.Toolbar.MenuAction
            icon="xmark"
            destructive
            onPress={() => closeTab(active)}
          >
            Close Tab
          </Stack.Toolbar.MenuAction>
        </Stack.Toolbar.Menu>
      </Stack.Toolbar>
      <KeyboardAvoidingView behavior="padding" style={styles.screen}>
        {tabs.length > 1 ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={styles.tabBar}
            contentContainerStyle={styles.tabs}
          >
            {tabs.map((tab) => {
              const selected = tab.key === active.key
              return (
                <Pressable
                  key={tab.key}
                  onPress={() => setActiveKey(tab.key)}
                  onLongPress={() => tabActions(tab)}
                  style={[styles.tab, selected && styles.tabSelected]}
                  accessibilityRole="tab"
                  accessibilityState={{ selected }}
                >
                  <Text
                    style={[
                      styles.tabLabel,
                      selected && styles.tabLabelSelected,
                    ]}
                    numberOfLines={1}
                  >
                    {tab.title}
                  </Text>
                </Pressable>
              )
            })}
          </ScrollView>
        ) : null}
        <TerminalView
          key={active.key}
          ref={terminal}
          server={server}
          query={query}
          clientKey={active.key}
          fontSize={fontSize}
          ctrl={ctrl}
          onCtrlUsed={() => setCtrl(false)}
          onStatus={setStatus}
        />
        <View style={{ paddingBottom: Math.max(0, insets.bottom - 20) }}>
          <KeyBar
            ctrl={ctrl}
            onCtrl={() => setCtrl((value) => !value)}
            onKey={(data) => terminal.current?.input(data)}
            onHideKeyboard={() => terminal.current?.blur()}
          />
        </View>
      </KeyboardAvoidingView>
    </>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  header: { alignItems: "center", maxWidth: 240 },
  title: { ...type.headline, color: colors.label },
  subtitle: { ...type.caption, color: colors.secondaryLabel },
  tabBar: {
    flexGrow: 0,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.separator,
  },
  tabs: { gap: 6, paddingHorizontal: 10, paddingVertical: 6 },
  tab: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 14,
    backgroundColor: colors.fill,
    maxWidth: 160,
  },
  tabSelected: { backgroundColor: colors.tint },
  tabLabel: { ...type.footnote, color: colors.label, fontWeight: "500" },
  tabLabelSelected: { color: "white" },
})
