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

function jobNotice(payload: Payload) {
  if (payload.reason !== "job") return undefined
  const name = typeof payload.jobName === "string" ? payload.jobName : "job"
  const prompt =
    typeof payload.prompt === "string" && payload.prompt.trim()
      ? payload.prompt.trim()
      : "Type in its terminal"
  return { title: `${name} needs you`, body: prompt }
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
      "Agent"
    if (payload.type === "agent_done" && payload.reason === "agent") {
      if (!settings.notifyTurnDone || payload.waiting) return
      void deps.notifier.send(
        {
          title:
            payload.outcome === "error"
              ? `Smith (${machine.label}): turn failed`
              : `Smith (${machine.label}): turn finished`,
          body: title,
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
      const job = jobNotice(payload)
      void deps.notifier.send(
        {
          title: job
            ? `Smith (${machine.label}): ${job.title}`
            : `Smith (${machine.label}): the agent asks a question`,
          body: job ? `${job.body} · ${title}` : title,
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
        title:
          payload.outcome === "error"
            ? "Smith: turn failed"
            : "Smith: turn finished",
        body: typeof payload.title === "string" ? payload.title : "Agent",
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
      const title = agent?.title || "Agent"
      const job = jobNotice(payload)
      void deps.notifier.send({
        title: job ? `Smith: ${job.title}` : "Smith: the agent asks a question",
        body: job ? `${job.body} · ${title}` : title,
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
