import { hostname } from "node:os"

import { isLocalAgentId } from "../../../src/lib/smith/agent-notice.ts"
import { serverFeatures } from "../core/server-features.ts"
import { VERSION } from "../config.ts"
import type { LocalAgentOps } from "../control/agent-ops.ts"
import type { Runtime } from "../core/runtime.ts"
import { projectOf } from "../core/no-project.ts"
import type { Viewers } from "../core/viewers.ts"
import type { Agents } from "../core/agents.ts"
import { SERVER_RESTARTING_EVENT, type EventHub } from "../events.ts"
import {
  ApiError,
  badRequest,
  HANDLED,
  SseStream,
  stringField,
  type Router,
} from "../http.ts"
import type { AgentMessages } from "../services/agent-messages.ts"
import type { LocalhostForwardSetting } from "../services/preview-reverse.ts"
import type { SidebarService } from "../services/sidebar.ts"
import type { UserTabs } from "../services/user-tab.ts"
import type { LocalMachineLabel } from "./local-label.ts"
import { LOCAL_MACHINE_ID } from "./profiles.ts"
import type { SetupJobs } from "./setup-jobs.ts"
import { MachineUpdater, parseUpdateRequest } from "./update.ts"
import {
  MachineError,
  type MachineInfo,
  type MachineManager,
  type MachineSummary,
} from "./manager.ts"

const SUMMARY_EVENTS = new Set([
  "agents",
  "agent_status",
  "agent_done",
  "sidebar_state",
])

function isNotifyEvent(payload: { type: string; [key: string]: unknown }) {
  return (
    (payload.type === "agent_done" &&
      payload.reason === "agent" &&
      !payload.waiting) ||
    (payload.type === "agent_status" && payload.needsInput === true)
  )
}

export function localSummary(
  agents: Agents,
  runtime: Runtime,
  viewers: Viewers
): MachineSummary {
  return {
    hostname: hostname(),
    version: VERSION,
    projects: runtime.sidebar.snapshot().projects,
    agents: agents
      .list({})
      .filter(({ id }, index) => index < 200 || agents.meta(id).main)
      .map((agent) => {
        const meta = agents.meta(agent.id)
        const question = agents.question(agent.id)
        return {
          id: agent.id,
          ...(meta.family ? { family: meta.family } : {}),
          title: agent.title,
          cwd: agent.cwd,
          project: projectOf(meta),
          ...(meta.main ? { main: true } : {}),
          busy: agent.busy,
          needsInput: agent.needsInput,
          ...(question ? { question } : {}),
          ...(agent.waiting ? { waiting: agent.waiting } : {}),
          ...(agent.jobs ? { jobs: agent.jobs } : {}),
          ...(viewers.isUnread(agent.id) ? { unread: true } : {}),
          ...(agent.parent ? { parent: agent.parent } : {}),
          ...(agent.lastMessageAt
            ? { lastMessageAt: agent.lastMessageAt }
            : {}),
          ...(meta.lastUserMessageAt
            ? { lastUserMessageAt: meta.lastUserMessageAt }
            : {}),
          ...(agent.worktreeBranch
            ? { worktreeBranch: agent.worktreeBranch }
            : {}),
          ...(agent.lastMessagePreview
            ? { lastMessagePreview: agent.lastMessagePreview }
            : {}),
          ...(agent.busy && meta.turnStartedAt
            ? { turnStartedAt: meta.turnStartedAt }
            : {}),
        }
      }),
  }
}

function onSummaryChange(
  hub: EventHub,
  viewers: Viewers,
  listener: () => void
) {
  let timer: NodeJS.Timeout | undefined
  const schedule = () => {
    if (timer) return
    timer = setTimeout(() => {
      timer = undefined
      listener()
    }, 250)
  }
  const unsubscribeHub = hub.subscribe((event) => {
    if (SUMMARY_EVENTS.has(event.payload.type)) schedule()
  })
  const unsubscribeViewers = viewers.subscribe(schedule)
  return () => {
    unsubscribeHub()
    unsubscribeViewers()
    if (timer) clearTimeout(timer)
  }
}

function agentIds(value: unknown) {
  return Array.isArray(value)
    ? value.filter((id) => typeof id === "string" && isLocalAgentId(id))
    : []
}

export function addMachineServerRoutes(
  router: Router,
  context: {
    agents: Agents
    runtime: Runtime
    hub: EventHub
    viewers: Viewers
    ops: LocalAgentOps
    userTabs?: UserTabs
    messages?: Pick<AgentMessages, "subscribe">
  }
) {
  const { agents, runtime, hub, viewers, ops, userTabs, messages } = context

  router.get("/api/machine/summary", () => ({
    ok: true,
    ...localSummary(agents, runtime, viewers),
  }))

  router.get("/api/machine/events", (request, response) => {
    const stream = new SseStream(request.raw, response)
    const send = () =>
      stream.send({
        type: "machine_summary",
        summary: localSummary(agents, runtime, viewers),
      })
    send()
    const stopSummary = onSummaryChange(hub, viewers, send)
    const stopNotify = hub.subscribe((event) => {
      if (isNotifyEvent(event.payload)) stream.send(event.payload)
    })
    const stopTabs = userTabs?.onRequests(() =>
      stream.send({ type: "user_tab_requests", requests: userTabs.requests() })
    )
    const stopMessages = messages?.subscribe(
      ({ machineId, from, to, text }) => {
        if (machineId === LOCAL_MACHINE_ID)
          stream.send({ type: "agent_message", from, to, text })
      }
    )
    void stream.closed.then(() => {
      stopMessages?.()
      stopSummary()
      stopNotify()
      stopTabs?.()
    })
    return HANDLED
  })

  router.get("/api/machine/agents", async (request) => {
    const project = stringField(request.query.get("project"))
    return { ok: true, agents: await ops.list(project ? { project } : {}) }
  })

  router.post("/api/machine/agent/spawn", async (request) => {
    const body = await request.body<Record<string, unknown>>()
    const goal = stringField(body.goal)
    const requestId = stringField(body.requestId)
    if (!goal) throw badRequest("goal is required")
    if (!requestId) throw badRequest("requestId is required")
    const worktreeBody =
      body.worktree && typeof body.worktree === "object"
        ? (body.worktree as Record<string, unknown>)
        : undefined
    const branch = stringField(worktreeBody?.branch)
    const base = stringField(worktreeBody?.base)
    const worktree =
      body.worktree === true
        ? true
        : worktreeBody
          ? { ...(branch ? { branch } : {}), ...(base ? { base } : {}) }
          : undefined
    const optional = (key: string) => {
      const value = stringField(body[key])
      return value ? { [key]: value } : {}
    }
    const issue =
      body.linearIssue && typeof body.linearIssue === "object"
        ? (body.linearIssue as Record<string, unknown>)
        : undefined
    const linearIssue =
      issue &&
      stringField(issue.id) &&
      stringField(issue.identifier) &&
      typeof issue.url === "string"
        ? {
            id: String(issue.id),
            identifier: String(issue.identifier),
            title: typeof issue.title === "string" ? issue.title : "",
            url: issue.url,
          }
        : undefined
    return {
      ok: true,
      ...(await ops.spawn({
        goal,
        requestId,
        ...optional("name"),
        ...optional("cwd"),
        ...optional("model"),
        ...optional("thinking"),
        ...optional("profile"),
        ...(worktree ? { worktree } : {}),
        ...(linearIssue ? { linearIssue } : {}),
      })),
    }
  })

  router.post("/api/machine/agent/prompt", async (request) => {
    const body = await request.body<{
      id?: unknown
      message?: unknown
      mode?: unknown
      requestId?: unknown
      fromAgent?: unknown
      answersAs?: unknown
    }>()
    const message = stringField(body.message)
    const requestId = stringField(body.requestId)
    if (!message) throw badRequest("message is required")
    if (!requestId) throw badRequest("requestId is required")
    return {
      ok: true,
      ...(await ops.prompt({
        id: typeof body.id === "string" ? body.id : "",
        message,
        requestId,
        mode: body.mode === "steer" ? "steer" : "followUp",
        ...(body.fromAgent === true
          ? { fromAgent: true, answersAs: agentIds(body.answersAs) }
          : {}),
      })),
    }
  })

  router.get("/api/machine/agent/read", async (request) => {
    const result = await ops.read({
      id: request.query.get("id") ?? "",
      last: Number(request.query.get("last") ?? 6) || 6,
      includeTools: request.query.get("includeTools") === "1",
    })
    const readers = agentIds(request.query.get("reader")?.split(","))
    return {
      ok: true,
      ...result,
      canAnswer: ops.wasStartedBy(result.agentId, readers),
    }
  })

  router.get("/api/machine/agent/wait", async (request, response) => {
    const id = request.query.get("id") ?? ""
    const timeoutMs = Math.min(
      55_000,
      Math.max(0, Number(request.query.get("timeoutMs") ?? 25_000) || 0)
    )
    if (request.query.get("settle") !== "1")
      return { ok: true, ...(await ops.waitIdle({ id, timeoutMs })) }
    const closed = new AbortController()
    response.once("close", () => closed.abort())
    const wanted = stringField(request.query.get("request"))
    return {
      ok: true,
      ...(await ops.wait({
        id,
        timeoutMs,
        signal: closed.signal,
        ...(wanted ? { request: wanted } : {}),
      })),
    }
  })

  router.post("/api/machine/agent/stop", async (request) => {
    const body = await request.body<{ id?: unknown }>()
    return {
      ok: true,
      ...(await ops.stop(typeof body.id === "string" ? body.id : "")),
    }
  })

  router.get("/api/machine/agent/search", async (request) => {
    const query = stringField(request.query.get("q")) ?? ""
    const project = stringField(request.query.get("project"))
    const exclude = stringField(request.query.get("exclude"))
    const limit = Number(request.query.get("limit") ?? 0) || undefined
    return {
      ok: true,
      ...(await ops.search({
        query,
        ...(project ? { project } : {}),
        ...(exclude ? { exclude } : {}),
        ...(limit ? { limit } : {}),
        prefix: request.query.get("prefix") === "1",
      })),
    }
  })

  router.get("/api/machine/agent/around", async (request) => {
    const entry = Number(request.query.get("entry"))
    if (!Number.isInteger(entry) || entry <= 0)
      throw badRequest("entry must be an entry ID")
    const count = Number(request.query.get("count") ?? 0) || undefined
    return {
      ok: true,
      ...(await ops.around({ entry, ...(count ? { count } : {}) })),
    }
  })

  router.post("/api/machine/agent/read-state", async (request) => {
    const body = await request.body<{ id?: unknown; unread?: unknown }>()
    const id = ops.requireAgent(body.id)
    viewers.setRead(id, body.unread !== true)
    return { ok: true, agentId: id, unread: body.unread === true }
  })

  router.post("/api/machine/agent/archive", async (request) => {
    const body = await request.body<{ id?: unknown; restore?: unknown }>()
    const id = ops.requireAgent(body.id)
    if (body.restore === true) agents.restore(id)
    else agents.archive(id)
    return { ok: true, agentId: id, archived: body.restore !== true }
  })

  router.get("/api/machine/agents/archived", () => ({
    ok: true,
    agents: agents.archivedAgents().slice(0, 50),
  }))
}

export function localMachine(
  agents: Agents,
  runtime: Runtime,
  viewers: Viewers,
  startedAt: number,
  label: LocalMachineLabel
): MachineInfo {
  return {
    id: LOCAL_MACHINE_ID,
    label: label.label(),
    defaultLabel: label.defaultLabel(),
    target: "",
    dataDir: null,
    enabled: true,
    state: "online",
    since: startedAt,
    version: VERSION,
    features: serverFeatures(runtime.plugins),
    summary: localSummary(agents, runtime, viewers),
  }
}

function machineError(error: unknown): never {
  if (error instanceof MachineError)
    throw new ApiError(error.status, error.message)
  throw error
}

export function addMachineUpdateRoute(
  router: Router,
  updater: MachineUpdater,
  snapshot: () => Record<string, unknown> = () => ({})
) {
  router.post("/api/machines/update", async (request) => {
    let started: ReturnType<MachineUpdater["start"]>
    try {
      started = updater.start(parseUpdateRequest(await request.body()))
    } catch (error) {
      machineError(error)
    }
    return {
      ok: true,
      hubVersion: updater.hubVersion,
      plan: started.plan,
      ...snapshot(),
    }
  })
}

export function addMachineSetupRoutes(router: Router, setups: SetupJobs) {
  const run = <T>(action: () => T): T => {
    try {
      return action()
    } catch (error) {
      machineError(error)
    }
  }
  const jobId = (request: { params: Record<string, string> }) =>
    request.params.job ?? ""

  router.post("/api/machines/setup", async (request) => {
    const body = await request.body<Record<string, unknown>>()
    const text = (key: string) =>
      typeof body[key] === "string" ? body[key] : undefined
    const label = text("label")
    const dataDir = text("dataDir")
    return {
      ok: true,
      job: run(() =>
        setups.start({
          kind: "add",
          target: text("target") ?? "",
          ...(label ? { label } : {}),
          ...(dataDir ? { dataDir } : {}),
        })
      ),
    }
  })

  router.post("/api/machines/:id/repair", (request) => {
    const id = request.params.id ?? ""
    if (id === LOCAL_MACHINE_ID)
      throw badRequest("The local machine needs no repair")
    return { ok: true, job: run(() => setups.start({ kind: "repair", id })) }
  })

  router.get("/api/machines/setup/:job", (request) => {
    const job = setups.get(jobId(request))
    if (!job) throw new ApiError(404, "This setup is not known")
    return { ok: true, job }
  })

  router.get("/api/machines/setup/:job/events", (request, response) => {
    const id = jobId(request)
    const job = setups.get(id)
    if (!job) throw new ApiError(404, "This setup is not known")
    const stream = new SseStream(request.raw, response)
    stream.send({ type: "machine_setup", job })
    const stop = setups.subscribe(id, (next) =>
      stream.send({ type: "machine_setup", job: next })
    )
    void stream.closed.then(stop)
    return HANDLED
  })

  router.post("/api/machines/setup/:job/answer", async (request) => {
    const body = await request.body<{ prompt?: unknown; yes?: unknown }>()
    const prompt = stringField(body.prompt)
    if (!prompt) throw badRequest("prompt is required")
    return {
      ok: true,
      job: run(() => setups.answer(jobId(request), prompt, body.yes === true)),
    }
  })

  router.post("/api/machines/setup/:job/cancel", (request) => ({
    ok: true,
    job: run(() => setups.cancel(jobId(request))),
  }))

  router.post("/api/machines/setup/:job/terminal", async (request) => {
    try {
      return { ok: true, ...(await setups.openTerminal(jobId(request))) }
    } catch (error) {
      machineError(error)
    }
  })
}

export function addHubRoutes(
  router: Router,
  context: {
    agents: Agents
    runtime: Runtime
    hub: EventHub
    viewers: Viewers
    machines: MachineManager
    startedAt: number
    localLabel: LocalMachineLabel
    updater?: MachineUpdater
    setups?: SetupJobs
    localhostForward?: LocalhostForwardSetting
    sidebar?: Pick<SidebarService, "onShow">
    previewForwards?: { subscribe(listener: () => void): () => void }
    themes?: { subscribe(listener: () => void): () => void }
    messages?: Pick<AgentMessages, "subscribe">
  }
) {
  const { agents, runtime, hub, viewers, machines, localhostForward } = context
  const updater = context.updater ?? new MachineUpdater(machines)
  const withSetting = (machine: MachineInfo) =>
    localhostForward
      ? { ...machine, localhostForward: localhostForward.enabled(machine.id) }
      : machine
  const snapshot = () => ({
    machines: [
      localMachine(
        agents,
        runtime,
        viewers,
        context.startedAt,
        context.localLabel
      ),
      ...updater.withStatus(machines.list()),
    ].map(withSetting),
    ...(machines.fileError ? { fileError: machines.fileError } : {}),
  })

  router.get("/api/machines", () => ({ ok: true, ...snapshot() }))

  router.get("/api/machines/events", (request, response) => {
    const stream = new SseStream(request.raw, response)
    let timer: NodeJS.Timeout | undefined
    const send = () => {
      if (timer) return
      timer = setTimeout(() => {
        timer = undefined
        stream.send({ type: "machines", ...snapshot() })
      }, 100)
    }
    stream.send({ type: "machines", ...snapshot() })
    const stopLocal = onSummaryChange(hub, viewers, send)
    const stopRemote = machines.subscribe(send)
    const stopUpdates = updater.subscribe(send)
    const stopSetting = localhostForward?.subscribe(send)
    const stopLabel = context.localLabel.subscribe(send)
    const stopRestart = hub.subscribe((event) => {
      if (event.payload.type === SERVER_RESTARTING_EVENT)
        stream.send(event.payload)
    })
    const stopShow = context.sidebar?.onShow((event) => stream.send(event))
    const stopForwards = context.previewForwards?.subscribe(() =>
      stream.send({ type: "preview_forwards" })
    )
    const stopThemes = context.themes?.subscribe(() =>
      stream.send({ type: "themes" })
    )
    const stopMessages = context.messages?.subscribe((message) =>
      stream.send({ type: "agent_message", ...message })
    )
    void stream.closed.then(() => {
      stopMessages?.()
      stopShow?.()
      stopForwards?.()
      stopThemes?.()
      stopLocal()
      stopRemote()
      stopUpdates()
      stopSetting?.()
      stopLabel()
      stopRestart()
      if (timer) clearTimeout(timer)
    })
    return HANDLED
  })

  const mutate =
    (change: (id: string, body: Record<string, unknown>) => void) =>
    async (request: {
      params: Record<string, string>
      body(): Promise<Record<string, unknown>>
    }) => {
      const id = request.params.id ?? ""
      if (id === LOCAL_MACHINE_ID)
        throw badRequest("The local machine cannot change")
      try {
        change(id, await request.body())
      } catch (error) {
        machineError(error)
      }
      return { ok: true, ...snapshot() }
    }

  const rename = mutate((id, body) => {
    const label = typeof body.label === "string" ? body.label : ""
    if (label.trim().toLowerCase() === context.localLabel.label().toLowerCase())
      throw new MachineError(400, `This hub has the label ${label.trim()}.`)
    machines.rename(id, label)
  })

  addMachineUpdateRoute(router, updater, snapshot)
  if (context.setups) addMachineSetupRoutes(router, context.setups)

  router.post("/api/machines/:id/localhost-forward", async (request) => {
    if (!localhostForward) throw new ApiError(404, "Not found")
    const id = request.params.id ?? ""
    if (id !== LOCAL_MACHINE_ID && !machines.get(id))
      throw new ApiError(404, `Unknown machine: ${id}`)
    const body = await request.body<{ enabled?: unknown }>()
    if (typeof body.enabled !== "boolean")
      throw badRequest("enabled must be true or false")
    localhostForward.set(id, body.enabled)
    return { ok: true, ...snapshot() }
  })
  router.post(
    "/api/machines/:id/retry",
    mutate((id) => machines.retry(id))
  )
  router.post("/api/machines/:id/rename", async (request) => {
    const id = request.params.id ?? ""
    if (id !== LOCAL_MACHINE_ID) return rename(request)
    const body = await request.body<{ label?: unknown }>()
    const label = typeof body.label === "string" ? body.label.trim() : ""
    if (label && machines.find(label))
      throw badRequest(`A machine with the label ${label} exists.`)
    await context.localLabel.set(label)
    return { ok: true, ...snapshot() }
  })
  router.post(
    "/api/machines/:id/enable",
    mutate((id) => machines.setEnabled(id, true))
  )
  router.post(
    "/api/machines/:id/disable",
    mutate((id) => machines.setEnabled(id, false))
  )
  router.post(
    "/api/machines/:id/remove",
    mutate((id) => machines.remove(id))
  )
}
