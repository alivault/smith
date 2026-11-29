/**
 * One machine of the hub: its state and connection, its problem and what
 * to do about it, the update from the hub, and its Smith server (version,
 * restart, and self-update, like the web's Settings, Server page).
 */
import * as Clipboard from "expo-clipboard"
import * as Haptics from "@/lib/haptics"
import { router, Stack, useLocalSearchParams } from "expo-router"
import * as WebBrowser from "expo-web-browser"
import { useCallback, useEffect, useMemo, useState } from "react"
import {
  ActivityIndicator,
  Alert,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from "react-native"

import { relativeTime } from "@/lib/format"
import {
  canUpdateMachine,
  machineCounts,
  machineStateColor,
  machineStateLabel,
  machineVersion,
  releaseNotesUrl,
  serverApi,
  UPDATE_STEPS,
  useMachines,
  useOpenMachine,
  type MachineInfo,
  type ServerHealth,
  type UpdateStatus,
} from "@/lib/machines"
import { LOCAL_MACHINE, useServer } from "@/lib/server"
import { GroupRow, GroupSection } from "@/ui/grouped"
import { colors, type } from "@/ui/theme"

function errorText(reason: unknown) {
  return reason instanceof Error ? reason.message : String(reason)
}

function copy(text: string) {
  void Clipboard.setStringAsync(text)
  void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
}

export default function MachineScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { machines, loaded, hubVersion, action, update } = useMachines()
  const { machineId } = useServer()
  const openMachine = useOpenMachine()
  const machine = machines.find((entry) => entry.id === id)
  const [, tick] = useState(0)

  // Count down to the next attempt.
  useEffect(() => {
    if (!machine?.retryAt) return
    const timer = setInterval(() => tick((value) => value + 1), 1000)
    return () => clearInterval(timer)
  }, [machine?.retryAt])

  if (!machine)
    return (
      <View style={styles.center}>
        <Stack.Screen options={{ title: "Machine" }} />
        {loaded ? (
          <Text style={styles.empty}>This machine is not on this hub.</Text>
        ) : (
          <ActivityIndicator />
        )}
      </View>
    )

  const local = machine.id === LOCAL_MACHINE
  const counts = machineCounts(machine)
  const version = machineVersion(machine)
  const run = (
    name: "retry" | "enable" | "disable" | "remove" | "rename",
    body?: Record<string, unknown>
  ) =>
    action(machine.id, name, body).catch((reason: unknown) =>
      Alert.alert("Could Not Change the Machine", errorText(reason))
    )

  const rename = () =>
    Alert.prompt(
      "Rename Machine",
      "The name shows in all apps of this hub.",
      (value) => {
        const label = value.trim()
        if (label && label !== machine.label) void run("rename", { label })
      },
      "plain-text",
      machine.label
    )

  const remove = () =>
    Alert.alert(
      `Remove ${machine.label}?`,
      `Smith and its agents keep running on ${machine.label}. Add it again on the hub to see them.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Remove",
          style: "destructive",
          onPress: () =>
            void run("remove").then(() => {
              if (router.canGoBack()) router.back()
            }),
        },
      ]
    )

  const hint =
    machine.problem?.kind === "auth" || machine.problem?.kind === "stopped"
      ? `smith machine reconnect ${machine.label}`
      : machine.problem?.kind === "update"
        ? `smith machine update ${machine.label}`
        : undefined
  const seconds = machine.retryAt
    ? Math.max(0, Math.ceil((machine.retryAt - Date.now()) / 1000))
    : undefined

  return (
    <ScrollView
      style={styles.screen}
      contentInsetAdjustmentBehavior="automatic"
    >
      <Stack.Screen options={{ title: machine.label }} />
      <View style={styles.hero}>
        <View
          style={[
            styles.heroDot,
            machine.state === "disabled"
              ? styles.dotHollow
              : { backgroundColor: machineStateColor(machine.state) },
          ]}
        />
        <Text style={styles.heroState}>{machineStateLabel(machine)}</Text>
        <Text style={styles.heroDetail}>
          {[
            version ? `Smith ${version}` : "",
            local ? "This hub" : "",
            counts.total
              ? `${counts.total} agent${counts.total === 1 ? "" : "s"}`
              : "",
          ]
            .filter(Boolean)
            .join(" · ")}
        </Text>
      </View>

      {machine.id !== machineId ? (
        <GroupSection>
          <GroupRow
            icon="bubble.left.and.bubble.right"
            title={`Show Agents on ${machine.label}`}
            onPress={() => openMachine(machine.id)}
          />
        </GroupSection>
      ) : null}

      {machine.problem || machine.update?.state === "failed" ? (
        <GroupSection
          header="Problem"
          footer={
            hint
              ? "Run the command in a terminal on the hub. Tap it to copy it."
              : seconds !== undefined
                ? `Smith tries again in ${seconds} s.`
                : undefined
          }
        >
          {machine.update?.state === "failed" ? (
            <GroupRow
              icon="exclamationmark.triangle.fill"
              iconColor={colors.red}
              title="The update failed"
              subtitle={machine.update.message}
              subtitleLines={6}
            />
          ) : null}
          {machine.problem ? (
            <GroupRow
              icon="exclamationmark.triangle.fill"
              iconColor={colors.orange}
              title={machine.problem.message}
              titleLines={4}
              subtitle={
                machine.problem.detail?.trim() !==
                machine.problem.message.trim()
                  ? machine.problem.detail
                  : undefined
              }
              subtitleLines={8}
            />
          ) : null}
          {machine.problem?.url ? (
            <GroupRow
              icon="checkmark.shield"
              title="Approve the Connection"
              chevron
              onPress={() =>
                void WebBrowser.openBrowserAsync(machine.problem!.url!)
              }
            />
          ) : null}
          {hint ? (
            <GroupRow
              icon="terminal"
              title={hint}
              mono
              onPress={() => copy(hint)}
            />
          ) : null}
        </GroupSection>
      ) : null}

      {!local ? (
        <MachineUpdate
          machine={machine}
          hubVersion={hubVersion}
          update={update}
        />
      ) : null}

      {!local ? (
        <GroupSection header="Connection">
          <GroupRow
            icon="network"
            title="SSH"
            detail={machine.target}
            onPress={() => copy(machine.target)}
            accessibilityLabel={`SSH target ${machine.target}. Tap to copy.`}
          />
          {machine.dataDir ? (
            <GroupRow
              icon="folder"
              title="Data Folder"
              detail={machine.dataDir}
            />
          ) : null}
          {machine.state === "online" && machine.since ? (
            <GroupRow
              icon="clock"
              title="Connected"
              detail={relativeTime(new Date(machine.since).toISOString())}
            />
          ) : null}
          <GroupRow
            icon="arrow.clockwise"
            title="Reconnect"
            disabled={!machine.enabled || machine.state === "connecting"}
            onPress={() => void run("retry")}
          />
          <GroupRow icon="pencil" title="Rename…" onPress={rename} />
          <GroupRow
            icon={machine.enabled ? "pause.circle" : "play.circle"}
            title={machine.enabled ? "Disable" : "Enable"}
            onPress={() => void run(machine.enabled ? "disable" : "enable")}
          />
          <GroupRow
            icon="trash"
            title={`Remove ${machine.label}…`}
            destructive
            onPress={remove}
          />
        </GroupSection>
      ) : null}

      {machine.state === "online" ? (
        <ServerSection machineId={machine.id} />
      ) : null}
    </ScrollView>
  )
}

/** The hub's update of a remote machine to the hub's version. */
function MachineUpdate({
  machine,
  hubVersion,
  update,
}: {
  machine: MachineInfo
  hubVersion: string | undefined
  update: (ids: string[]) => Promise<Array<{ label: string; reason?: string }>>
}) {
  const state = machine.update
  if (state?.state === "updating")
    return (
      <GroupSection header="Update">
        <GroupRow
          iconNode={<ActivityIndicator size="small" />}
          title={state.step ? UPDATE_STEPS[state.step] : "Updating…"}
          subtitle={state.target ? `To Smith ${state.target}` : undefined}
        />
      </GroupSection>
    )
  if (!canUpdateMachine(machine, hubVersion)) return null
  return (
    <GroupSection
      header="Update"
      footer={`The hub runs Smith ${hubVersion}. The update installs it on ${machine.label} and restarts Smith there; its agents continue.`}
    >
      <GroupRow
        icon="arrow.up.circle"
        title={`Update to ${hubVersion}`}
        onPress={() =>
          void update([machine.id])
            .then((skipped) => {
              if (skipped.length)
                Alert.alert(
                  "Not Updated",
                  skipped.map((entry) => entry.reason ?? "skipped").join("\n")
                )
            })
            .catch((reason: unknown) =>
              Alert.alert("Could Not Update", errorText(reason))
            )
        }
      />
    </GroupSection>
  )
}

/**
 * The Smith server of an online machine: version, restart, and updates.
 * It checks the update state each 1.5 s while one installs or checks.
 */
function ServerSection({ machineId }: { machineId: string }) {
  const { hub } = useServer()
  const api = useMemo(() => serverApi(hub, machineId), [hub, machineId])
  const [health, setHealth] = useState<ServerHealth>()
  const [status, setStatus] = useState<UpdateStatus>()
  const [busy, setBusy] = useState<string>()
  const [error, setError] = useState<string>()

  const load = useCallback(async () => {
    try {
      const [nextHealth, nextStatus] = await Promise.all([
        api.health(),
        api.updateStatus().catch(() => undefined),
      ])
      setHealth(nextHealth)
      setStatus(nextStatus)
      setError(undefined)
    } catch (reason) {
      setError(errorText(reason))
    }
  }, [api])

  useEffect(() => {
    void load()
  }, [load])

  const active = Boolean(status?.installing || status?.checking)
  useEffect(() => {
    if (!active) return
    const timer = setInterval(() => {
      void api
        .updateStatus()
        .then(setStatus)
        .catch(() => undefined)
    }, 1500)
    return () => clearInterval(timer)
  }, [active, api])

  const restart = async (installed?: string) => {
    setBusy("restart")
    try {
      const { before, after } = await api.restart()
      if (!after) {
        Alert.alert(
          "Smith Did Not Start Again in Time",
          "Look at the server log on the machine."
        )
        return
      }
      setHealth(after)
      void load()
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
      const updated = after.version !== before.version
      Alert.alert(
        updated
          ? `Smith Is Updated to ${after.version}`
          : `Smith ${after.version} Is Running`,
        undefined,
        updated || installed
          ? [
              { text: "OK" },
              {
                text: "What’s New",
                onPress: () =>
                  void WebBrowser.openBrowserAsync(
                    releaseNotesUrl(after.version)
                  ),
              },
            ]
          : undefined
      )
    } catch (reason) {
      Alert.alert("Could Not Restart Smith", errorText(reason))
    } finally {
      setBusy(undefined)
    }
  }

  const confirmRestart = () =>
    Alert.alert(
      "Restart Smith?",
      "Smith restarts at once. Turns that the restart cuts off continue after it; a running tool call starts again or ends with an error. Terminals and jobs continue.",
      [
        { text: "Cancel", style: "cancel" },
        { text: "Restart", onPress: () => void restart() },
      ]
    )

  const install = async () => {
    setBusy("install")
    try {
      let next = await api.install()
      setStatus(next)
      const deadline = Date.now() + 15 * 60_000
      while (next.installing && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 1500))
        next = await api.updateStatus()
        setStatus(next)
      }
      if (next.installing) throw new Error("The install takes too long.")
      if (next.error) throw new Error(next.error)
      await restart(next.latest)
    } catch (reason) {
      Alert.alert("Could Not Update Smith", errorText(reason))
      void load()
    } finally {
      setBusy(undefined)
    }
  }

  const check = async () => {
    setBusy("check")
    try {
      const next = await api.check()
      setStatus(next)
      void load()
      if (next.error) Alert.alert("Could Not Check for Updates", next.error)
      else if (!next.available)
        Alert.alert(
          `Smith ${next.installed} Is Up to Date`,
          next.latest
            ? `The newest ${next.channel} version is ${next.latest}.`
            : undefined
        )
    } catch (reason) {
      Alert.alert("Could Not Check for Updates", errorText(reason))
    } finally {
      setBusy(undefined)
    }
  }

  const changeSettings = async (
    change: Partial<Pick<UpdateStatus, "channel" | "check">>
  ) => {
    try {
      setStatus(await api.settings(change))
      // A new channel has its own newest version.
      if (change.channel) await check()
    } catch (reason) {
      Alert.alert("Could Not Change the Update Settings", errorText(reason))
    }
  }

  if (error)
    return (
      <GroupSection header="Server">
        <GroupRow
          icon="exclamationmark.triangle"
          iconColor={colors.orange}
          title="Could not reach the server"
          subtitle={error}
          onPress={() => void load()}
        />
      </GroupSection>
    )
  if (!health)
    return (
      <GroupSection header="Server">
        <GroupRow iconNode={<ActivityIndicator size="small" />} title="Smith" />
      </GroupSection>
    )

  const canRestart = Boolean(health.restart)
  const latest = status?.latest
  return (
    <>
      <GroupSection
        header="Server"
        footer={
          canRestart
            ? health.startedAt
              ? `Running since ${new Date(health.startedAt).toLocaleString()}. Terminals and jobs continue during a restart.`
              : "Terminals and jobs continue during a restart."
            : "This server cannot restart itself. Restart it where it runs."
        }
      >
        <GroupRow
          icon="shippingbox"
          title={`Smith ${health.version}`}
          subtitle={
            health.update?.available
              ? health.update.version
                ? `Version ${health.update.version} is installed. A restart runs it.`
                : "A newer build is on disk. A restart runs it."
              : "The server runs the newest build on disk."
          }
          detail={health.update?.available ? "Update Ready" : undefined}
          chevron
          onPress={() =>
            void WebBrowser.openBrowserAsync(releaseNotesUrl(health.version))
          }
        />
        {canRestart ? (
          <GroupRow
            icon="arrow.clockwise"
            iconNode={
              busy === "restart" ? (
                <ActivityIndicator size="small" />
              ) : undefined
            }
            title={
              busy === "restart"
                ? "Restarting…"
                : health.update?.available
                  ? health.update.version
                    ? `Restart to Run ${health.update.version}`
                    : "Restart to Run the New Build"
                  : "Restart"
            }
            disabled={Boolean(busy) || Boolean(status?.installing)}
            onPress={confirmRestart}
          />
        ) : null}
      </GroupSection>

      {status ? (
        <GroupSection
          header="Updates"
          footer={
            status.error ??
            (status.checkedAt
              ? `Last checked ${new Date(status.checkedAt).toLocaleString()}${latest ? `. The newest ${status.channel} version is ${latest}.` : "."}`
              : status.install === "source"
                ? "This Smith runs from a source checkout; update it with git."
                : "Not checked yet.")
          }
        >
          {status.available && latest && status.install === "npm" ? (
            <GroupRow
              icon="arrow.down.circle"
              iconNode={
                status.installing || busy === "install" ? (
                  <ActivityIndicator size="small" />
                ) : undefined
              }
              title={`Update to Smith ${latest}`}
              subtitle={
                status.installing
                  ? "Installing with npm. Then Smith restarts."
                  : "Install it with npm, then restart Smith."
              }
              disabled={status.installing || Boolean(busy)}
              onPress={() => void install()}
            />
          ) : status.available && latest && status.command ? (
            <GroupRow
              icon="doc.on.doc"
              title={`Smith ${latest} is available`}
              subtitle={`Smith cannot update this install by itself. Tap to copy: ${status.command}`}
              subtitleLines={4}
              onPress={() => copy(status.command!)}
            />
          ) : null}
          <GroupRow
            icon="arrow.triangle.2.circlepath"
            iconNode={
              status.checking || busy === "check" ? (
                <ActivityIndicator size="small" />
              ) : undefined
            }
            title="Check for Updates"
            disabled={status.checking || status.installing || Boolean(busy)}
            onPress={() => void check()}
          />
          <GroupRow
            icon="flask"
            title="Preview Releases"
            subtitle="Get prereleases (npm tag next) before they become stable."
            accessory={
              <Switch
                value={status.channel === "preview"}
                onValueChange={(on) =>
                  void changeSettings({ channel: on ? "preview" : "stable" })
                }
              />
            }
          />
          <GroupRow
            icon="bell.badge"
            title="Check Automatically"
            subtitle="Look for a new version every six hours."
            accessory={
              <Switch
                value={status.check}
                onValueChange={(on) => void changeSettings({ check: on })}
              />
            }
          />
        </GroupSection>
      ) : null}
    </>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.groupedBackground },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.groupedBackground,
  },
  empty: { ...type.body, color: colors.secondaryLabel },
  hero: { alignItems: "center", gap: 6, marginTop: 12, marginBottom: 4 },
  heroDot: { width: 18, height: 18, borderRadius: 9 },
  dotHollow: { borderWidth: 2, borderColor: colors.tertiaryLabel },
  heroState: { ...type.title2, color: colors.label },
  heroDetail: { ...type.subheadline, color: colors.secondaryLabel },
})
