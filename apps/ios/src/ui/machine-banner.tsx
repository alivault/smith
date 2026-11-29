/**
 * A bar at the top of the agent list and the conversation when the shown
 * machine is not online, as on the web (`MachineConnectionBanner`). The
 * hub then answers from its offline cache: the user sees the last state.
 */
import { router } from "expo-router"
import { useEffect, useState } from "react"
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native"

import {
  machineStateColor,
  machineStateLabel,
  useCurrentMachine,
  useMachines,
} from "@/lib/machines"
import { LOCAL_MACHINE, useServer } from "@/lib/server"
import { colors, type } from "./theme"

function useNow(active: boolean) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    if (!active) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [active])
  return now
}

function sentence(text: string) {
  const value = text.trim()
  return /[.!?]$/.test(value) ? value : `${value}.`
}

export function MachineBanner() {
  const { machine, machineId, loaded } = useCurrentMachine()
  const { action } = useMachines()
  const { setMachine } = useServer()
  const [trying, setTrying] = useState(false)
  const now = useNow(Boolean(machine?.retryAt))
  if (machineId === LOCAL_MACHINE || !loaded) return null

  if (!machine)
    return (
      <View style={styles.bar}>
        <Text style={styles.text}>
          This machine is not on this hub any more.
        </Text>
        <Pressable
          onPress={() => {
            void setMachine(LOCAL_MACHINE)
            router.dismissTo("/agents")
          }}
          hitSlop={8}
        >
          <Text style={styles.action}>Open This Computer</Text>
        </Pressable>
      </View>
    )
  if (machine.state === "online") return null

  const seconds = machine.retryAt
    ? Math.max(0, Math.ceil((machine.retryAt - now) / 1000))
    : undefined
  const detail =
    machine.state === "connecting"
      ? "Smith connects to it now."
      : machine.state === "disabled"
        ? "Enable it in Machines to connect."
        : `You see the last state.${machine.problem ? ` ${sentence(machine.problem.message)}` : ""}${seconds !== undefined ? ` Next try in ${seconds} s.` : ""}`
  const canTry = machine.state !== "connecting" && machine.state !== "disabled"
  return (
    <Pressable
      style={styles.bar}
      onPress={() =>
        router.push({ pathname: "/machine/[id]", params: { id: machine.id } })
      }
      accessibilityRole="button"
      accessibilityHint="Shows the machine"
    >
      {machine.state === "connecting" ? (
        <ActivityIndicator size="small" />
      ) : (
        <View
          style={[
            styles.dot,
            { backgroundColor: machineStateColor(machine.state) },
          ]}
        />
      )}
      <Text style={styles.text} numberOfLines={5}>
        <Text style={styles.strong}>
          {machine.label}: {machineStateLabel(machine)}.
        </Text>{" "}
        {detail}
      </Text>
      {canTry ? (
        <Pressable
          disabled={trying}
          onPress={() => {
            setTrying(true)
            void action(machine.id, "retry")
              .catch(() => undefined)
              .finally(() => setTrying(false))
          }}
          hitSlop={8}
          accessibilityRole="button"
        >
          <Text style={[styles.action, trying && styles.disabled]}>
            Try Now
          </Text>
        </Pressable>
      ) : null}
    </Pressable>
  )
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginHorizontal: 16,
    marginTop: 8,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 20,
    backgroundColor: colors.secondaryGroupedBackground,
  },
  dot: { width: 10, height: 10, borderRadius: 5 },
  text: { ...type.footnote, color: colors.secondaryLabel, flex: 1 },
  strong: { fontWeight: "600", color: colors.label },
  action: { ...type.subheadline, color: colors.tint, fontWeight: "600" },
  disabled: { opacity: 0.4 },
})
