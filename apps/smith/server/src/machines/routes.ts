/**
 * Machine routes.
 *
 * Every Smith server has the `/api/machine/*` routes. A hub uses them on a
 * remote server through SSH: a summary of the agents, a stream of summary
 * events, and the agent operations of the agent tools.
 *
 * The `/api/machines*` routes are the hub's own: the list of machines and
 * their states for the client, and changes to the profiles.
 */
import { hostname } from "node:os"

import { serverFeatures } from "../core/server-features.ts"
import { VERSION } from "../config.ts"
import type { LocalAgentOps } from "../control/agent-ops.ts"
import type { Runtime } from "../core/runtime.ts"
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

/** The events after which a summary can change. */
const SUMMARY_EVENTS = new Set([
  "agents",
  "agent_status",
  "agent_done",
  "sidebar_state",
])

/** The events that a hub sends a push notification for. */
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
      .slice(0, 200)
      .map((agent) => {
        const meta = agents.meta(agent.id)
        const question = agents.question(agent.id)
        return {
          id: agent.id,
          title: agent.title,
          cwd: agent.cwd,
          project: meta.group ?? agent.cwd,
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
          // The details of a live sidebar row, so that another machine's
          // rows look the same as when it is the open machine.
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

/** Call `listener` (at most every 250 ms) when the summary can change. */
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
  // Read states change the unread agents of a summary.
  const unsubscribeViewers = viewers.subscribe(schedule)
  return () => {
    unsubscribeHub()
    unsubscribeViewers()
    if (timer) clearTimeout(timer)
  }
}

/** The routes that a hub calls on this server. */
export function addMachineServerRoutes(
  router: Router,
  context: {
    agents: Agents
    runtime: Runtime
    hub: EventHub
    viewers: Viewers
    ops: LocalAgentOps
    /** The agents that wait for a tab of the user, for the hub. */
    userTabs?: UserTabs
  }
) {
  const { agents, runtime, hub, viewers, ops, userTabs } = context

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
    // The hub lists these agents in the Chrome extension.
    const stopTabs = userTabs?.onRequests(() =>
      stream.send({ type: "user_tab_requests", requests: userTabs.requests() })
    )
    void stream.closed.then(() => {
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
        ...(body.fromAgent === true ? { fromAgent: true } : {}),
      })),
    }
  })

  router.get("/api/machine/agent/read", async (request) => ({
    ok: true,
    ...(await ops.read({
      id: request.query.get("id") ?? "",
      last: Number(request.query.get("last") ?? 6) || 6,
      includeTools: request.query.get("includeTools") === "1",
    })),
  }))

  // Wait (up to `timeoutMs`) until the agent is idle; then its answer. With
  // `settle=1`, until the run settles (see `control/agent-ops.ts`), for the
  // run of the message with request ID `request` when it is given.
  router.get("/api/machine/agent/wait", async (request, response) => {
    const id = request.query.get("id") ?? ""
    const timeoutMs = Math.min(
      55_000,
      Math.max(0, Number(request.query.get("timeoutMs") ?? 25_000) || 0)
    )
    if (request.query.get("settle") !== "1")
      return { ok: true, ...(await ops.waitIdle({ id, timeoutMs })) }
    // Stop waiting when the client goes away.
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

  // Search the messages of all agents (see `core/agent-search.ts`).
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

  // The messages around an entry of a search hit.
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

  // Read state is global, so a hub agent changes it for every client.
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

/** The hub's view of its own runtime, as a machine. */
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
    // The label after a reset: the machines palette shows it in the field.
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

/**
 * `POST /api/machines/update` `{ ids?, all?, version?, latest? }`: start
 * the updates (`update.ts`) and answer at once with the plan. The machine
 * list (`update` of each machine) shows the progress and the results.
 */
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

/**
 * The setup of machines from the web (`setup-jobs.ts`):
 *
 *   POST /api/machines/setup                  { target, label?, dataDir? }
 *   POST /api/machines/:id/repair
 *   GET  /api/machines/setup/:job             the job
 *   GET  /api/machines/setup/:job/events      the job after each change (SSE)
 *   POST /api/machines/setup/:job/answer      { prompt, yes }
 *   POST /api/machines/setup/:job/cancel
 *   POST /api/machines/setup/:job/terminal    run it in a terminal of the hub
 */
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

/** The hub routes for the client. */
export function addHubRoutes(
  router: Router,
  context: {
    agents: Agents
    runtime: Runtime
    hub: EventHub
    viewers: Viewers
    machines: MachineManager
    startedAt: number
    /** The hub's own label (`local-label.ts`); it can be renamed. */
    localLabel: LocalMachineLabel
    /** Tests give their own updater. */
    updater?: MachineUpdater
    /** The setup jobs of the web dialog. */
    setups?: SetupJobs
    /**
     * The machine setting "Open dev servers at localhost on this computer"
     * (services/preview-reverse.ts).
     */
    localhostForward?: LocalhostForwardSetting
    /**
     * The `ui_show` events of the sidebar tool and `smith open`: the open
     * pages and apps follow them (see `services/sidebar.ts`).
     */
    sidebar?: Pick<SidebarService, "onShow">
    /**
     * The forwarded ports (services/preview-forwards.ts): a change sends
     * `preview_forwards`, and the page loads the list again.
     */
    previewForwards?: { subscribe(listener: () => void): () => void }
    /** The user's own themes: a change sends `themes` (services/themes.ts). */
    themes?: { subscribe(listener: () => void): () => void }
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
    // The page also learns of a restart here: the event stream of a hidden
    // machine shell is closed.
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
    void stream.closed.then(() => {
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

  // `{ enabled }`: also for the hub's own machine.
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
    // An empty label goes back to the default.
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
