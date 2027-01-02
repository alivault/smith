import {
  doneNotice,
  questionNotice,
} from "../../../src/lib/smith/notice-text.ts"
import type { RemoteEvent } from "../machines/manager.ts"
import type { Notification, SendOptions } from "./notify.ts"

export type EventNotifierDeps = {
  notifier: {
    send: (notification: Notification, options?: SendOptions) => unknown
  }
  settings: () => {
    notifyTurnDone: boolean
    notifyNeedsInput: boolean
    publicUrl: string
  }
  agent: (agentId: string) => { title: string; parent?: string } | undefined
  localMachineId: string
}

type Payload = { type: string; [key: string]: unknown }

function textField(value: unknown) {
  return typeof value === "string" ? value.trim() : ""
}

function eventText(payload: Payload, title: string) {
  if (payload.type === "agent_done")
    return doneNotice({
      title,
      text: textField(payload.text),
      outcome: textField(payload.outcome),
    })
  if (payload.reason !== "job")
    return questionNotice({ title, question: textField(payload.question) })
  const job = textField(payload.jobName) || "job"
  const prompt = textField(payload.prompt) || "Type in its terminal"
  return questionNotice({ title, question: `${job}: ${prompt}` })
}

export function eventNotifications(deps: EventNotifierDeps) {
  const agentLink = (agentId: unknown, machineId?: string) => {
    const base = deps.settings().publicUrl.replace(/\/+$/, "")
    const query = new URLSearchParams()
    if (machineId) query.set("machine", machineId)
    if (typeof agentId === "string") query.set("agent", agentId)
    const path = query.size ? `/?${query.toString()}` : "/"
    return base ? `${base}${path}` : path
  }

  const fromRemote = ({ machine, payload }: RemoteEvent) => {
    const settings = deps.settings()
    const id = typeof payload.agentId === "string" ? payload.agentId : ""
    const agent = machine.summary?.agents.find((entry) => entry.id === id)
    if (payload.parent || agent?.parent) return
    const title =
      (typeof payload.title === "string" ? payload.title : undefined) ??
      agent?.title ??
      ""
    if (payload.type === "agent_done" && payload.reason === "agent") {
      if (!settings.notifyTurnDone || payload.waiting) return
      void deps.notifier.send(
        {
          ...eventText(payload, title),
          url: agentLink(id || undefined, machine.id),
          tag: `done-${machine.id}-${id}`,
          level: payload.outcome === "error" ? "error" : "success",
          machineId: machine.id,
          ...(id ? { agentId: id } : {}),
        },
        { ntfy: false }
      )
    } else if (payload.type === "agent_status" && payload.needsInput === true) {
      if (!settings.notifyNeedsInput) return
      void deps.notifier.send(
        {
          ...eventText(payload, title),
          url: agentLink(id || undefined, machine.id),
          tag: `ask-${machine.id}-${id}`,
          level: "warning",
          machineId: machine.id,
          ...(id ? { agentId: id } : {}),
        },
        { ntfy: false }
      )
    }
  }

  const fromEvent = (payload: Payload) => {
    const settings = deps.settings()
    const id = typeof payload.agentId === "string" ? payload.agentId : ""
    if (payload.type === "agent_done" && payload.reason === "agent") {
      if (!settings.notifyTurnDone || payload.waiting || payload.parent) return
      void deps.notifier.send({
        ...eventText(payload, textField(payload.title)),
        url: agentLink(payload.agentId),
        tag: `done-${String(payload.agentId)}`,
        level: payload.outcome === "error" ? "error" : "success",
        machineId: deps.localMachineId,
        ...(typeof payload.agentId === "string"
          ? { agentId: payload.agentId }
          : {}),
      })
    } else if (payload.type === "agent_status" && payload.needsInput === true) {
      const agent = deps.agent(id)
      if (!settings.notifyNeedsInput || agent?.parent) return
      void deps.notifier.send({
        ...eventText(payload, agent?.title ?? ""),
        url: agentLink(payload.agentId),
        tag: `ask-${id}`,
        level: "warning",
        machineId: deps.localMachineId,
        ...(id ? { agentId: id } : {}),
      })
    }
  }

  return { fromEvent, fromRemote, agentLink }
}
