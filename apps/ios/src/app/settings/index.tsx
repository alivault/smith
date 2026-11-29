/**
 * Settings, like the web's Settings dialog. The settings of this device
 * (appearance, haptics, notifications, display) are in `prefs.ts`; the
 * settings of Smith are on the shown machine's server, the same for all
 * devices.
 */
import Constants from "expo-constants"
import { router } from "expo-router"
import { useCallback, useEffect, useState } from "react"
import {
  Alert,
  AppState,
  Linking,
  Platform,
  ScrollView,
  StyleSheet,
  Switch,
} from "react-native"

import { useCurrentMachine } from "@/lib/machines"
import { notificationPermission, requestNotifications } from "@/lib/notify"
import { setPrefs, usePrefs, type ListView, type Theme } from "@/lib/prefs"
import { useServer } from "@/lib/server"
import {
  TRANSPORT_LABELS,
  useServerValue,
  useSettingsApi,
  type Performance,
} from "@/lib/settings"
import { GroupRow, GroupSection } from "@/ui/grouped"
import { ContextMenuRow } from "@/ui/menu"
import { colors } from "@/ui/theme"

const THEMES: Record<Theme, string> = {
  auto: "Automatic",
  light: "Light",
  dark: "Dark",
}

const VIEWS: Record<ListView, string> = {
  project: "By Project",
  status: "By State",
  split: "Projects and Agents",
}

const FONT_SIZES = [10, 11, 12, 13, 14, 16, 18]

function errorText(reason: unknown) {
  return reason instanceof Error ? reason.message : String(reason)
}

/** Whether iOS lets the app notify; checked again when the app comes back. */
function useNotificationPermission() {
  const [status, setStatus] = useState<string>()
  const check = useCallback(() => {
    void notificationPermission().then(setStatus)
  }, [])
  useEffect(() => {
    check()
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") check()
    })
    return () => subscription.remove()
  }, [check])
  return {
    allowed: status === undefined ? undefined : status !== "denied",
    check,
  }
}

export default function SettingsScreen() {
  const prefs = usePrefs()
  const { hub, machineId } = useServer()
  const { machine } = useCurrentMachine()
  const api = useSettingsApi()
  const permission = useNotificationPermission()
  const loadPerformance = useCallback(() => api.performance(), [api])
  const performance = useServerValue(loadPerformance)
  const device = Platform.OS === "ios" && Platform.isPad ? "iPad" : "iPhone"
  const machineLabel = machine?.label ?? "This Computer"

  const setNotify = async (
    key: "notifyDone" | "notifyQuestion",
    on: boolean
  ) => {
    if (on && !(await requestNotifications())) {
      Alert.alert(
        "Notifications Are Off",
        "Allow notifications for Smith in the Settings app.",
        [
          { text: "Cancel", style: "cancel" },
          { text: "Open Settings", onPress: () => void Linking.openSettings() },
        ]
      )
      permission.check()
      return
    }
    permission.check()
    setPrefs({ [key]: on })
  }

  const savePerformance = (change: Partial<Performance>) =>
    void api
      .savePerformance(change)
      .then(performance.setValue)
      .catch((reason: unknown) =>
        Alert.alert("Could Not Save", errorText(reason))
      )

  const version = Constants.expoConfig?.version ?? "?"

  return (
    <ScrollView
      style={styles.screen}
      contentInsetAdjustmentBehavior="automatic"
    >
      <GroupSection header={`This ${device}`}>
        <ContextMenuRow
          tap
          title="Appearance"
          items={(Object.keys(THEMES) as Theme[]).map((theme) => ({
            title: THEMES[theme],
            checked: prefs.theme === theme,
            onPress: () => setPrefs({ theme }),
          }))}
        >
          <GroupRow
            icon="circle.lefthalf.filled"
            title="Appearance"
            detail={THEMES[prefs.theme]}
            chevron
          />
        </ContextMenuRow>
        <GroupRow
          icon="hand.tap"
          title="Haptics"
          accessory={
            <Switch
              value={prefs.haptics}
              onValueChange={(haptics) => setPrefs({ haptics })}
            />
          }
        />
      </GroupSection>

      <GroupSection
        header="Notifications"
        footer={
          permission.allowed === false
            ? "Notifications are off for Smith in the Settings app."
            : `The app notifies while it runs and when it opens again. For notifications when it is closed, set an ntfy topic in Notifications of ${machineLabel} below, and use the ntfy app.`
        }
      >
        <GroupRow
          icon="checkmark.circle"
          title="An Agent Finishes"
          accessory={
            <Switch
              value={prefs.notifyDone && permission.allowed !== false}
              onValueChange={(on) => void setNotify("notifyDone", on)}
            />
          }
        />
        <GroupRow
          icon="questionmark.bubble"
          title="An Agent Asks You"
          accessory={
            <Switch
              value={prefs.notifyQuestion && permission.allowed !== false}
              onValueChange={(on) => void setNotify("notifyQuestion", on)}
            />
          }
        />
        {permission.allowed === false ? (
          <GroupRow
            icon="gear"
            title="Open Settings"
            chevron
            onPress={() => void Linking.openSettings()}
          />
        ) : null}
      </GroupSection>

      <GroupSection
        header="Conversation"
        footer="Hide or show thinking from the menu of a conversation; the setting is on the server."
      >
        <GroupRow
          icon="wrench.and.screwdriver"
          title="Hide Tool Calls"
          accessory={
            <Switch
              value={prefs.hideToolCalls}
              onValueChange={(hideToolCalls) => setPrefs({ hideToolCalls })}
            />
          }
        />
        <GroupRow
          icon="arrow.down.to.line"
          title="Follow New Messages"
          subtitle="Scroll to new messages while you are at the end."
          accessory={
            <Switch
              value={prefs.autoScroll}
              onValueChange={(autoScroll) => setPrefs({ autoScroll })}
            />
          }
        />
      </GroupSection>

      <GroupSection header="Agents">
        <ContextMenuRow
          tap
          title="View"
          items={(Object.keys(VIEWS) as ListView[]).map((view) => ({
            title: VIEWS[view],
            checked: prefs.view === view,
            onPress: () => setPrefs({ view }),
          }))}
        >
          <GroupRow
            icon="rectangle.grid.1x2"
            title="View"
            detail={VIEWS[prefs.view]}
            chevron
          />
        </ContextMenuRow>
        <GroupRow
          icon="text.alignleft"
          title="Show Previews"
          accessory={
            <Switch
              value={prefs.showPreviews}
              onValueChange={(showPreviews) => setPrefs({ showPreviews })}
            />
          }
        />
        <ContextMenuRow
          tap
          title="Terminal Font Size"
          items={FONT_SIZES.map((size) => ({
            title: `${size} pt`,
            checked: prefs.terminalFontSize === size,
            onPress: () => setPrefs({ terminalFontSize: size }),
          }))}
        >
          <GroupRow
            icon="textformat.size"
            title="Terminal Font Size"
            detail={`${prefs.terminalFontSize} pt`}
            chevron
          />
        </ContextMenuRow>
      </GroupSection>

      <GroupSection
        header={`Smith on ${machineLabel}`}
        footer="These settings are on the server. They are the same in the web app and on all devices."
      >
        <GroupRow
          icon="bell.badge"
          title="Notifications"
          subtitle="Push to browsers and ntfy, when an agent stops."
          chevron
          onPress={() =>
            router.push({
              pathname: "/settings/agent",
              params: { page: "notifications" },
            })
          }
        />
        <GroupRow
          icon="text.line.first.and.arrowtriangle.forward"
          title="Context and Subagents"
          chevron
          onPress={() =>
            router.push({
              pathname: "/settings/agent",
              params: { page: "context" },
            })
          }
        />
        <GroupRow
          icon="hammer"
          title="Tools"
          subtitle="Large tool output, the agent browser, and job memory."
          chevron
          onPress={() =>
            router.push({
              pathname: "/settings/agent",
              params: { page: "tools" },
            })
          }
        />
        <GroupRow
          icon="person.badge.shield.checkmark"
          title="Tool Profiles"
          chevron
          onPress={() => router.push("/settings/profiles")}
        />
        <GroupRow
          icon="puzzlepiece.extension"
          title="MCP Servers"
          chevron
          onPress={() => router.push("/settings/mcp")}
        />
        <GroupRow
          icon="key"
          title="Providers"
          subtitle="Log in to a subscription, or save an API key."
          chevron
          onPress={() => router.push("/settings/providers")}
        />
        <GroupRow
          icon="memorychip"
          title="Resources"
          subtitle="What uses memory: the server, terminals, jobs, and the browser."
          chevron
          onPress={() => router.push("/settings/resources")}
        />
      </GroupSection>

      <GroupSection
        header="Pi Performance"
        footer={
          performance.error ??
          "How Pi streams provider responses, and whether supported providers keep prompt caches longer for agents with pauses between turns."
        }
      >
        <ContextMenuRow
          tap
          title="Provider Transport"
          items={(
            Object.keys(TRANSPORT_LABELS) as Performance["transport"][]
          ).map((transport) => ({
            title: TRANSPORT_LABELS[transport],
            checked: performance.value?.transport === transport,
            onPress: () => savePerformance({ transport }),
          }))}
        >
          <GroupRow
            icon="antenna.radiowaves.left.and.right"
            title="Provider Transport"
            detail={
              performance.value
                ? TRANSPORT_LABELS[performance.value.transport]
                : ""
            }
            chevron
          />
        </ContextMenuRow>
        <GroupRow
          icon="clock.arrow.circlepath"
          title="Long Prompt Cache"
          accessory={
            <Switch
              value={performance.value?.cacheRetention === "long"}
              disabled={!performance.value}
              onValueChange={(on) =>
                savePerformance({ cacheRetention: on ? "long" : "standard" })
              }
            />
          }
        />
      </GroupSection>

      <GroupSection header="Machines">
        <GroupRow
          icon="desktopcomputer"
          title="Machines"
          chevron
          onPress={() => router.push("/machines")}
        />
        <GroupRow
          icon="shippingbox"
          title="Server"
          subtitle="Version, updates, and restart."
          detail={machine?.version ? `v${machine.version}` : undefined}
          chevron
          onPress={() =>
            router.push({
              pathname: "/machine/[id]",
              params: { id: machineId },
            })
          }
        />
        <GroupRow
          icon="server.rack"
          title="Server Address"
          detail={hub.replace(/^https?:\/\//, "")}
          chevron
          onPress={() => router.push("/connect")}
        />
      </GroupSection>

      <GroupSection header="About">
        <GroupRow icon="info.circle" title="Smith for iOS" detail={version} />
        <GroupRow
          icon="safari"
          title="Smith on GitHub"
          chevron
          onPress={() =>
            void Linking.openURL("https://github.com/alivault/smith")
          }
        />
      </GroupSection>
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.groupedBackground },
})
