/**
 * The machines of the hub, like the web's Machines dialog: the state and
 * version of each, its agents, and the updates. Tap opens a machine; touch
 * and hold shows its actions. A machine is added on the hub, with SSH
 * (`smith machine add user@host`), because SSH can ask for a password or a
 * host key there.
 */
import * as Clipboard from "expo-clipboard"
import * as Haptics from "@/lib/haptics"
import { router, Stack } from "expo-router"
import { SymbolView } from "expo-symbols"
import {
  ActivityIndicator,
  Alert,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native"

import {
  canUpdateMachine,
  machineCounts,
  machineStateColor,
  machineStatusText,
  UPDATE_STEPS,
  useMachines,
  useOpenMachine,
  type MachineInfo,
} from "@/lib/machines"
import { LOCAL_MACHINE, useServer } from "@/lib/server"
import { GroupRow, GroupSection } from "@/ui/grouped"
import { ContextMenuRow, type MenuItem } from "@/ui/menu"
import { colors, type } from "@/ui/theme"

const ADD_COMMAND = "smith machine add user@host"

function errorText(reason: unknown) {
  return reason instanceof Error ? reason.message : String(reason)
}

export default function MachinesScreen() {
  const { machines, loaded, fileError, hubVersion, action, update } =
    useMachines()
  const { machineId } = useServer()
  const openMachine = useOpenMachine()
  const behind = machines.filter((machine) =>
    canUpdateMachine(machine, hubVersion)
  )

  const runUpdate = (ids: string[]) =>
    update(ids)
      .then((skipped) => {
        if (skipped.length)
          Alert.alert(
            "Not Updated",
            skipped
              .map((entry) => `${entry.label}: ${entry.reason ?? "skipped"}`)
              .join("\n")
          )
      })
      .catch((reason: unknown) =>
        Alert.alert("Could Not Update", errorText(reason))
      )

  const run = (machine: MachineInfo, name: "retry" | "enable" | "disable") =>
    void action(machine.id, name).catch((reason: unknown) =>
      Alert.alert("Could Not Change the Machine", errorText(reason))
    )

  const confirmRemove = (machine: MachineInfo) =>
    Alert.alert(
      `Remove ${machine.label}?`,
      `Smith and its agents keep running on ${machine.label}. Add it again on the hub to see them.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Remove",
          style: "destructive",
          onPress: () =>
            void action(machine.id, "remove").catch((reason: unknown) =>
              Alert.alert("Could Not Remove", errorText(reason))
            ),
        },
      ]
    )

  const menu = (machine: MachineInfo): MenuItem[] => {
    const local = machine.id === LOCAL_MACHINE
    return [
      {
        title: "Show Agents",
        icon: "bubble.left.and.bubble.right",
        disabled: machine.id === machineId,
        onPress: () => openMachine(machine.id),
      },
      {
        title: "Details",
        icon: "info.circle",
        onPress: () =>
          router.push({
            pathname: "/machine/[id]",
            params: { id: machine.id },
          }),
      },
      {
        title: "",
        inline: true,
        hidden: local,
        items: [
          {
            title: `Update to ${hubVersion ?? ""}`.trim(),
            icon: "arrow.up.circle",
            hidden: !canUpdateMachine(machine, hubVersion),
            onPress: () => void runUpdate([machine.id]),
          },
          {
            title: "Reconnect",
            icon: "arrow.clockwise",
            disabled: !machine.enabled || machine.state === "connecting",
            onPress: () => run(machine, "retry"),
          },
          {
            title: machine.enabled ? "Disable" : "Enable",
            icon: machine.enabled ? "pause.circle" : "play.circle",
            onPress: () => run(machine, machine.enabled ? "disable" : "enable"),
          },
          {
            title: "Copy SSH Target",
            icon: "doc.on.doc",
            onPress: () => void Clipboard.setStringAsync(machine.target),
          },
        ],
      },
      {
        title: "Remove…",
        icon: "trash",
        destructive: true,
        hidden: local,
        onPress: () => confirmRemove(machine),
      },
    ]
  }

  return (
    <>
      {behind.length > 0 ? (
        <Stack.Toolbar placement="right">
          <Stack.Toolbar.Button
            onPress={() => void runUpdate(behind.map((m) => m.id))}
          >
            {`Update All (${behind.length})`}
          </Stack.Toolbar.Button>
        </Stack.Toolbar>
      ) : null}
      <ScrollView
        style={styles.screen}
        contentInsetAdjustmentBehavior="automatic"
      >
        {!loaded ? <ActivityIndicator style={styles.loading} /> : null}
        {fileError ? <Text style={styles.error}>{fileError}</Text> : null}
        {loaded ? (
          <GroupSection
            header="Machines"
            footer="Each machine runs its own Smith; its agents continue when this hub is offline. Touch and hold a machine for its actions."
          >
            {machines.map((machine) => (
              <ContextMenuRow
                key={machine.id}
                title={machine.label}
                items={menu(machine)}
              >
                <MachineRow
                  machine={machine}
                  current={machine.id === machineId}
                  onPress={() =>
                    router.push({
                      pathname: "/machine/[id]",
                      params: { id: machine.id },
                    })
                  }
                />
              </ContextMenuRow>
            ))}
          </GroupSection>
        ) : null}
        {loaded ? (
          <GroupSection
            header="Add a Machine"
            footer="Run this command in a terminal on the hub. SSH can then ask for a password or a host key; Smith does not store passwords or keys. A Tailscale MagicDNS name works as the host. Anyone who can open this hub can run commands on all its machines."
          >
            <GroupRow
              icon="terminal"
              title={ADD_COMMAND}
              mono
              accessory={
                <SymbolView
                  name="doc.on.doc"
                  size={16}
                  tintColor={colors.tint}
                />
              }
              onPress={() => {
                void Clipboard.setStringAsync(ADD_COMMAND)
                void Haptics.notificationAsync(
                  Haptics.NotificationFeedbackType.Success
                )
              }}
              accessibilityLabel="Copy the command to add a machine"
            />
          </GroupSection>
        ) : null}
      </ScrollView>
    </>
  )
}

function MachineRow({
  machine,
  current,
  onPress,
}: {
  machine: MachineInfo
  current: boolean
  onPress: () => void
}) {
  const counts = machineCounts(machine)
  const updating = machine.update?.state === "updating"
  const parts = [machineStatusText(machine)]
  if (updating)
    parts.push(
      machine.update?.step ? UPDATE_STEPS[machine.update.step] : "Updating…"
    )
  else if (machine.update?.state === "failed")
    parts.push(`Update failed: ${machine.update.message ?? ""}`)
  else if (machine.problem) parts.push(machine.problem.message)
  const agents = [
    counts.total ? `${counts.total} agents` : "",
    counts.waiting ? `${counts.waiting} waiting` : "",
    counts.working ? `${counts.working} working` : "",
  ].filter(Boolean)
  if (agents.length) parts.push(agents.join(", "))
  return (
    <GroupRow
      iconNode={
        updating || machine.state === "connecting" ? (
          <ActivityIndicator size="small" />
        ) : (
          <View style={styles.dotBox}>
            <View
              style={[
                styles.dot,
                machine.state === "disabled"
                  ? styles.dotHollow
                  : { backgroundColor: machineStateColor(machine.state) },
              ]}
            />
          </View>
        )
      }
      title={machine.label}
      subtitle={parts.join("\n")}
      subtitleLines={4}
      accessory={
        current ? (
          <SymbolView
            name="checkmark"
            size={15}
            weight="semibold"
            tintColor={colors.tint}
          />
        ) : undefined
      }
      chevron
      onPress={onPress}
    />
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.groupedBackground },
  loading: { marginTop: 40 },
  error: {
    ...type.footnote,
    color: colors.red,
    marginHorizontal: 20,
    marginTop: 12,
  },
  dotBox: { width: 22, alignItems: "center" },
  dot: { width: 12, height: 12, borderRadius: 6 },
  dotHollow: {
    borderWidth: 1.5,
    borderColor: colors.tertiaryLabel,
  },
})
