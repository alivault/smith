/**
 * Local notifications: "an agent finished" and "an agent asks", like the
 * web's desktop notifications. The hub's machine list
 * (`/api/machines/events`) has the state of the agents of all machines;
 * this watcher compares each snapshot with the last one.
 *
 * iOS stops the app's connections soon after it goes to the background, so
 * these come while the app runs, and when it opens again. For
 * notifications while the app is closed, Smith sends to an ntfy topic
 * (Settings, Notifications), and the ntfy app shows them.
 *
 * The app icon badge counts the agents that wait for an answer.
 */
import * as Notifications from "expo-notifications"
import { router } from "expo-router"
import { useEffect, useRef } from "react"
import { AppState } from "react-native"

import { plainText } from "./format"
import { useMachines, type MachineInfo } from "./machines"
import { getPrefs } from "./prefs"
import { useServer } from "./server"

/** The agent that the user reads now (`machineId:agentPath`), if any. */
let shownAgent: string | undefined

/** The conversation screen tells which agent it shows. */
export function setShownAgent(machineId: string, agentPath?: string) {
  shownAgent = agentPath ? `${machineId}:${agentPath}` : undefined
}

Notifications.setNotificationHandler({
  handleNotification: () =>
    Promise.resolve({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    }),
})

type AgentState = { busy: boolean; needsInput: boolean }

/** Ask for permission; true when the app may notify. */
export async function requestNotifications() {
  const current = await Notifications.getPermissionsAsync()
  if (current.granted) return true
  if (!current.canAskAgain) return false
  const next = await Notifications.requestPermissionsAsync({
    ios: { allowAlert: true, allowBadge: true, allowSound: true },
  })
  return next.granted
}

export async function notificationsAllowed() {
  return (await Notifications.getPermissionsAsync()).granted
}

/** "granted", "denied", or "undetermined" (not asked yet). */
export async function notificationPermission() {
  return (await Notifications.getPermissionsAsync()).status
}

function agentPath(id: string) {
  return id.includes(":") ? id : `smith:${id}`
}

/** What changed since the last snapshot: the notifications to show. */
export function agentChanges(
  previous: Map<string, AgentState>,
  machines: MachineInfo[]
) {
  const next = new Map<string, AgentState>()
  const events: Array<{
    kind: "done" | "question"
    machine: MachineInfo
    agent: NonNullable<MachineInfo["summary"]>["agents"][number]
  }> = []
  for (const machine of machines) {
    for (const agent of machine.summary?.agents ?? []) {
      const key = `${machine.id}:${agentPath(agent.id)}`
      const state = { busy: agent.busy, needsInput: agent.needsInput }
      next.set(key, state)
      const before = previous.get(key)
      if (!before) continue
      if (state.needsInput && !before.needsInput)
        events.push({ kind: "question", machine, agent })
      else if (before.busy && !state.busy && !state.needsInput)
        events.push({ kind: "done", machine, agent })
    }
  }
  return { next, events }
}

/** Opens the agent of a tapped notification. */
function useNotificationTaps() {
  const { setMachine, machineId } = useServer()
  const current = useRef(machineId)
  current.current = machineId
  useEffect(() => {
    const open = (response: Notifications.NotificationResponse) => {
      const data = response.notification.request.content.data as {
        machineId?: string
        agentPath?: string
        title?: string
      }
      if (!data.agentPath) return
      const go = () =>
        router.navigate({
          pathname: "/agent/[id]",
          params: { id: data.agentPath!, title: data.title ?? "" },
        })
      if (data.machineId && data.machineId !== current.current) {
        void setMachine(data.machineId).then(() => {
          router.dismissTo("/agents")
          setTimeout(go, 300)
        })
      } else go()
    }
    const last = Notifications.getLastNotificationResponse()
    if (last) open(last)
    const subscription =
      Notifications.addNotificationResponseReceivedListener(open)
    return () => subscription.remove()
  }, [setMachine])
}

/** Watches the agents of all machines; render it once. */
export function AgentNotifications() {
  const { machines, loaded } = useMachines()
  const previous = useRef<Map<string, AgentState> | undefined>(undefined)
  const { hub } = useServer()
  useNotificationTaps()

  // A new hub starts again without notifications.
  useEffect(() => {
    previous.current = undefined
  }, [hub])

  // Ask one time, when the first agents come and notifications are on.
  const asked = useRef(false)
  useEffect(() => {
    if (!loaded || asked.current) return
    asked.current = true
    const prefs = getPrefs()
    if (!prefs.notifyDone && !prefs.notifyQuestion) return
    void notificationPermission()
      .then((status) =>
        status === "undetermined" ? requestNotifications() : undefined
      )
      .catch(() => undefined)
  }, [loaded])

  useEffect(() => {
    if (!loaded) return
    const { next, events } = agentChanges(
      previous.current ?? new Map(),
      machines
    )
    const first = previous.current === undefined
    previous.current = next
    const waiting = machines.reduce(
      (count, machine) =>
        count +
        (machine.summary?.agents ?? []).filter((agent) => agent.needsInput)
          .length,
      0
    )
    void notificationsAllowed()
      .then((allowed) =>
        allowed ? Notifications.setBadgeCountAsync(waiting) : false
      )
      .catch(() => undefined)
    if (first) return
    const prefs = getPrefs()
    const several = machines.length > 1
    for (const { kind, machine, agent } of events) {
      if (kind === "done" && !prefs.notifyDone) continue
      if (kind === "question" && !prefs.notifyQuestion) continue
      const key = `${machine.id}:${agentPath(agent.id)}`
      if (AppState.currentState === "active" && key === shownAgent) continue
      const title = agent.title || "Agent"
      void Notifications.scheduleNotificationAsync({
        content: {
          title: kind === "question" ? `${title} asks you` : title,
          subtitle: several ? machine.label : undefined,
          body:
            kind === "question"
              ? "The agent waits for your answer."
              : plainText(agent.lastMessagePreview ?? "").slice(0, 180) ||
                "The agent finished its turn.",
          data: {
            machineId: machine.id,
            agentPath: agentPath(agent.id),
            title,
          },
        },
        trigger: null,
      }).catch(() => undefined)
    }
  }, [machines, loaded])

  return null
}
