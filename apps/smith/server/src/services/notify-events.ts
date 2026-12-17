/**
 * The notifications for agent events: a turn finished or failed, the agent
 * asks a question, a job needs the user. The hub sends them for its own
 * agents (`fromEvent`) and for the agents of remote machines (`fromRemote`).
 * The notifier decides the channels: while the user works at a computer, it
 * skips phones and tablets (notify.ts, presence.ts).
 */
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
  /** The title of a local agent; undefined when there is none. */
  agentTitle: (agentId: string) => string | undefined
  /** The machine ID of the hub's own agents. */
  localMachineId: string
}

type Payload = { type: string; [key: string]: unknown }

/** The words of a notification for a job that needs the user. */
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

  /** A notification for a remote agent; the title names the machine. */
  const fromRemote = ({ machine, payload }: RemoteEvent) => {
    const settings = deps.settings()
    const id = typeof payload.agentId === "string" ? payload.agentId : ""
    const title =
      (typeof payload.title === "string" ? payload.title : undefined) ??
      machine.summary?.agents.find((agent) => agent.id === id)?.title ??
      "Agent"
    if (payload.type === "agent_done" && payload.reason === "agent") {
      // The agent goes on when its timer, watch, or job fires.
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

  /** A notification for an agent of the hub. */
  const fromEvent = (payload: Payload) => {
    const settings = deps.settings()
    if (payload.type === "agent_done" && payload.reason === "agent") {
      // The agent goes on when its timer, watch, or job fires.
      if (!settings.notifyTurnDone || payload.waiting) return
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
      if (!settings.notifyNeedsInput) return
      const id = typeof payload.agentId === "string" ? payload.agentId : ""
      const title = (id && deps.agentTitle(id)) || "Agent"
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
