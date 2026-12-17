/**
 * The Smith server: the durable runtime, the API, the web client, and the
 * terminal WebSocket, on one HTTP port.
 */
import { statSync } from "node:fs"
import { createServer, type IncomingMessage, type Server } from "node:http"
import { homedir, hostname } from "node:os"
import { isAbsolute, join, resolve } from "node:path"
import type { Duplex } from "node:stream"
import {
  projectMoveResult,
  queueProjectMove,
} from "./services/data-migration.ts"

import { WebSocketServer, type WebSocket } from "ws"

import { createApi } from "./api.ts"
import { VERSION, type ServerPaths } from "./config.ts"
import { Auth, UiRequests } from "./core/auth.ts"
import { openRuntime, type Runtime } from "./core/runtime.ts"
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context"

import { conversationIdOf, parseAgentId, Agents } from "./core/agents.ts"
import { BrowserDoc } from "./extensions/browser.ts"
import { PartTimesStore } from "./core/part-times.ts"
import { Viewers } from "./core/viewers.ts"
import { EventHub, SERVER_RESTARTING_EVENT } from "./events.ts"
import { HostBridge } from "./extensions/host.ts"
import { BrowserManager, isBrowserColorScheme } from "./services/browser.ts"
import {
  CookieImporter,
  publicProfile,
} from "./services/browser-cookie-import.ts"
import {
  BrowserView,
  type BrowserViewEvent,
  type BrowserViewInput,
} from "./services/browser-view.ts"
import { Notifier } from "./services/notify.ts"
import { UserTabs } from "./services/user-tab.ts"
import {
  BrowserExtensionHub,
  EXTENSION_PATH,
} from "./services/browser-extension.ts"
import { ApiError, sendError, sendJson, serveStatic } from "./http.ts"
import { GitHubWatcher } from "./services/github-watch.ts"
import { GitWatcher } from "./services/git.ts"
import { HighlightService } from "./services/highlight.ts"
import { HostPtyBackend } from "./services/pty-backend.ts"
import { MemoryPressure } from "./services/resources.ts"
import {
  looseNumber,
  Terminals,
  type TerminalEvent,
} from "./services/terminal.ts"
import { Security } from "./security.ts"
import {
  MachineManager,
  type RemoteEvent,
  type TransportFactory,
} from "./machines/manager.ts"
import { MachineProxy } from "./machines/proxy.ts"
import { listeningPorts } from "./services/dev-server-url.ts"
import {
  handlePreviewProxy,
  PreviewProxy,
  TailscalePreviewError,
  upgradePreviewProxy,
  validPort,
} from "./services/preview-proxy.ts"
import { SameDevice } from "./services/same-device.ts"
import { PreviewClients } from "./services/preview-client.ts"
import {
  LocalhostForwardSetting,
  ReverseForwards,
  ReverseListeners,
} from "./services/preview-reverse.ts"
import { PreviewForwardsStatus } from "./services/preview-forwards.ts"
import {
  PreviewServers,
  PreviewTunnels,
  TunnelError,
  upgradeMachineTunnel,
} from "./services/preview-tunnel.ts"
import {
  TailscaleServe,
  tailscaleHttpsHost,
} from "./services/tailscale-serve.ts"
import { LocalMachineLabel } from "./machines/local-label.ts"
import { addHubRoutes, addMachineServerRoutes } from "./machines/routes.ts"
import { currentLauncher, SetupJobs } from "./machines/setup-jobs.ts"
import type { SetupTransport } from "./machines/setup.ts"
import { ApnsSender } from "./services/apns.ts"
import { LOCAL_MACHINE_ID, type MachineProfile } from "./machines/profiles.ts"
import { LocalAgentOps } from "./control/agent-ops.ts"
import { AgentSearch } from "./core/agent-search.ts"
import { loginPath } from "./services/child-env.ts"
import { SearchIndex } from "./services/search-index.ts"
import { addMcpRoutes } from "./control/mcp.ts"
import {
  addLinearRoutes,
  LinearIntegration,
  machineBackends,
} from "./services/linear-routes.ts"
import { LinearSessions } from "./services/linear-sessions.ts"
import { WebhookListener } from "./services/linear-webhook.ts"
import { isUpdateChannel, isVersion, Updater } from "./services/self-update.ts"
import {
  addSidebarRoutes,
  SidebarService,
  type SidebarAgentInfo,
} from "./services/sidebar.ts"

export type SmithServer = {
  readonly server: Server
  readonly runtime: Runtime
  readonly agents: Agents
  readonly machines: MachineManager
  port(): number
  /** Stop taking new work, wait for turns to finish (up to `timeoutMs`), and close. */
  shutdown(options?: {
    drain?: boolean
    timeoutMs?: number
    /** The server starts again: tell the pages before it closes. */
    restart?: boolean
  }): Promise<void>
  /** Stop the wait of a draining shutdown: close now. */
  hurry(): void
}

/** How long a restart waits for its `server_restarting` event to leave. */
const RESTART_EVENT_FLUSH_MS = 50

export async function startServer(options: {
  paths: ServerPaths
  host: string
  port: number
  /** `smith-server stop` asked this server to drain and stop. */
  onShutdownRequest?: () => void
  /**
   * A client asked for a restart: stop at once (without a wait for active
   * turns), and start again. Without it, the server cannot restart itself.
   */
  onRestartRequest?: () => void
  /** The transport to remote machines; tests use a fake. */
  machineTransport?: TransportFactory
  /** The transport of machine setups from the web; tests use a fake. */
  setupTransport?: (profile: MachineProfile) => SetupTransport
  /** The command that starts the Smith CLI (node and its script). */
  launcher?: string[]
  /**
   * Run terminals and jobs in the pty-host (at this script), so they
   * survive a restart. Without it, they run in this process.
   */
  ptyHost?: { script: string }
}): Promise<SmithServer> {
  const security = new Security(options.host)
  const host = new HostBridge()
  const runtime = await openRuntime(options.paths, host)
  const hub = new EventHub()
  const viewers = new Viewers(options.paths.viewersFile)
  const agents = new Agents(
    runtime,
    hub,
    viewers,
    new PartTimesStore(join(options.paths.dataDir, "part-times"))
  )
  // Find the login shell's PATH for the user's commands now, not at the
  // first command (see child-env.ts).
  void loginPath()
  const terminals = new Terminals({
    dataDir: options.paths.dataDir,
    commandPrefix: () => runtime.piSettings().getShellCommandPrefix(),
    ...(options.ptyHost
      ? {
          backend: new HostPtyBackend({
            dataDir: options.paths.dataDir,
            script: options.ptyHost.script,
            version: VERSION,
          }),
        }
      : {}),
  })
  if (options.ptyHost) {
    // Find the terminals and jobs that ran on while the server was down.
    const kept = await terminals.start().catch((error: unknown) => {
      terminals.useLocalBackend(
        error instanceof Error ? error.message : String(error)
      )
      return 0
    })
    if (kept) console.log(`[smith] the pty-host kept ${kept} terminal(s)`)
  }
  // SMITH_APNS_ORIGIN sends APNs to a local fake server, for tests.
  const apnsOrigin = process.env.SMITH_APNS_ORIGIN?.trim()
  const notifier = new Notifier(
    options.paths.dataDir,
    () => runtime.settings.data.ntfyUrl,
    {
      apns: new ApnsSender(
        apnsOrigin
          ? { origins: { production: apnsOrigin, development: apnsOrigin } }
          : {}
      ),
    }
  )
  const browser = new BrowserManager(
    options.paths.dataDir,
    () => runtime.settings.data.browserHeadless
  )
  // Tabs of the user's own Chrome, for this machine's agents
  // (services/user-tab.ts).
  const userTabs = new UserTabs()
  // The hub's own label (machines/local-label.ts); the user can rename it.
  const localLabel = await LocalMachineLabel.load(options.paths.dataDir)
  const label = () => localLabel.label()
  const machines = new MachineManager({
    machinesFile: options.paths.machinesFile,
    machinesDir: options.paths.machinesDir,
    ...(options.machineTransport
      ? { transport: options.machineTransport }
      : {}),
  })
  // `smith machine add` and `reconnect` from the web (setup-jobs.ts).
  const setups = new SetupJobs({
    machinesFile: options.paths.machinesFile,
    machinesDir: options.paths.machinesDir,
    hubDir: options.paths.dataDir,
    host: {
      reload: () => machines.reload(),
      retry: (id) => machines.retry(id),
      info: (id) => machines.get(id)?.info(),
      subscribe: (listener) => machines.subscribe(listener),
    },
    terminals,
    launcher: options.launcher ?? currentLauncher(),
    ...(options.setupTransport ? { transport: options.setupTransport } : {}),
  })
  hub.subscribe((event) => notifyFromEvent(event.payload))
  /** The words of a notification for a job that needs the user. */
  const jobNotice = (payload: Record<string, unknown>) => {
    if (payload.reason !== "job") return undefined
    const name = typeof payload.jobName === "string" ? payload.jobName : "job"
    const prompt =
      typeof payload.prompt === "string" && payload.prompt.trim()
        ? payload.prompt.trim()
        : "Type in its terminal"
    return { title: `${name} needs you`, body: prompt }
  }
  const agentLink = (agentId: unknown, machineId?: string) => {
    const base = runtime.settings.data.publicUrl.replace(/\/+$/, "")
    const query = new URLSearchParams()
    if (machineId) query.set("machine", machineId)
    if (typeof agentId === "string") query.set("agent", agentId)
    const path = query.size ? `/?${query.toString()}` : "/"
    return base ? `${base}${path}` : path
  }
  /** Web Push for a remote agent; the title names the machine. */
  const notifyFromRemote = ({ machine, payload }: RemoteEvent) => {
    const settings = runtime.settings.data
    const id = typeof payload.agentId === "string" ? payload.agentId : ""
    const title =
      (typeof payload.title === "string" ? payload.title : undefined) ??
      machine.summary?.agents.find((agent) => agent.id === id)?.title ??
      "Agent"
    if (payload.type === "agent_done" && payload.reason === "agent") {
      // The agent goes on when its timer, watch, or job fires.
      if (!settings.notifyTurnDone || payload.waiting) return
      void notifier.send(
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
      void notifier.send(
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
  machines.onRemoteEvent(notifyFromRemote)
  const notifyFromEvent = (payload: {
    type: string
    [key: string]: unknown
  }) => {
    const settings = runtime.settings.data
    if (payload.type === "agent_done" && payload.reason === "agent") {
      // The agent goes on when its timer, watch, or job fires.
      if (!settings.notifyTurnDone || payload.waiting) return
      void notifier.send({
        title:
          payload.outcome === "error"
            ? "Smith: turn failed"
            : "Smith: turn finished",
        body: typeof payload.title === "string" ? payload.title : "Agent",
        url: agentLink(payload.agentId),
        tag: `done-${String(payload.agentId)}`,
        level: payload.outcome === "error" ? "error" : "success",
        machineId: LOCAL_MACHINE_ID,
        ...(typeof payload.agentId === "string"
          ? { agentId: payload.agentId }
          : {}),
      })
    } else if (payload.type === "agent_status" && payload.needsInput === true) {
      if (!settings.notifyNeedsInput) return
      const id = typeof payload.agentId === "string" ? payload.agentId : ""
      const title = agents.has(id)
        ? (agents.list({}).find((item) => item.id === id)?.title ?? "Agent")
        : "Agent"
      const job = jobNotice(payload)
      void notifier.send({
        title: job ? `Smith: ${job.title}` : "Smith: the agent asks a question",
        body: job ? `${job.body} · ${title}` : title,
        url: agentLink(payload.agentId),
        tag: `ask-${id}`,
        level: "warning",
        machineId: LOCAL_MACHINE_ID,
        ...(id ? { agentId: id } : {}),
      })
    }
  }
  // Search across agents; the index fills in the background.
  const searchIndex = new SearchIndex(
    options.paths.searchIndex,
    options.paths.database
  )
  const search = new AgentSearch(searchIndex, agents)
  // The sidebar operations of the `sidebar` tool and `smith project`.
  const sidebarAgents = (): SidebarAgentInfo[] =>
    agents.list({}).map((agent) => ({
      id: agent.id,
      title: agent.title,
      project: agents.projectOf(agent.id),
      busy: agent.busy,
      needsInput: agent.needsInput,
    }))
  const sidebar = new SidebarService({
    state: runtime.sidebar,
    events: hub,
    machines: () => machines,
    agents: {
      list: sidebarAgents,
      find: (id) => {
        const current = agents.current(id)
        if (!current || !agents.isVisible(current)) return undefined
        return sidebarAgents().find((agent) => agent.id === current)
      },
    },
  })
  host.bind({
    sidebar,
    search,
    agents,
    events: hub,
    terminals,
    harness: runtime.harness,
    settings: () => runtime.settings.data,
    dataDir: options.paths.dataDir,
    notifier,
    browser,
    userTabs,
    machines,
  })
  await agents.load()
  await host.started()
  const ui = new UiRequests(hub)
  const auth = new Auth(runtime.models, ui, runtime.agentDir)
  const gitWatcher = new GitWatcher(hub)
  const githubWatcher = new GitHubWatcher({
    dataDir: options.paths.dataDir,
    hub,
    target: {
      alive: (id) => {
        const current = agents.current(id)
        return Boolean(current && agents.isVisible(current))
      },
      busy: (id) => agents.isBusy(agents.current(id) ?? id),
      prompt: async (id, message, requestId) => {
        const current = agents.current(id) ?? id
        await agents.prompt(current, {
          message,
          images: [],
          streamingBehavior: "followUp",
          requestId,
          from: "GitHub",
        })
        await agents.publishState(current)
      },
    },
  })
  await githubWatcher.load()
  githubWatcher.start()
  const highlight = new HighlightService()
  const updater = new Updater(options.paths.dataDir)
  updater.start()
  let draining = false
  let hurried = false
  let listeningPort = options.port

  const router = createApi({
    runtime,
    dataDir: options.paths.dataDir,
    host,
    notifier,
    agents,
    viewers,
    hub,
    auth,
    ui,
    gitWatcher,
    githubWatcher,
    terminals,
    highlight,
    startedAt: Date.now(),
    port: () => listeningPort,
    listenHosts: () => [options.host],
    draining: () => draining,
    canRestart: () => Boolean(options.onRestartRequest),
    webDir: options.paths.webDir,
    updater,
  })
  const ops = new LocalAgentOps({
    agents,
    runtime,
    hub,
    search,
    dataDir: options.paths.dataDir,
  })
  addMachineServerRoutes(router, {
    agents,
    runtime,
    hub,
    viewers,
    ops,
    userTabs,
  })
  addMcpRoutes(router, { ops, machines, localLabel })
  addSidebarRoutes(router, sidebar)
  // Linear: Smith as an app user of the user's workspace
  // (services/linear-routes.ts).
  const linear = new LinearIntegration({
    file: join(options.paths.dataDir, "linear.json"),
    backendFor: machineBackends(ops, machines),
    publicUrl: () => runtime.settings.data.publicUrl,
  })
  addLinearRoutes(router, linear)
  // Linear agent sessions: a webhook listener on its own port (Tailscale
  // Funnel makes only it public), and the bridge to agents
  // (services/linear-sessions.ts).
  const linearSessions = new LinearSessions({
    file: join(options.paths.dataDir, "linear-sessions.json"),
    service: linear.service,
    config: () => linear.store.data,
    backendFor: (machineId) => linear.backendFor(machineId),
    agentUrl: (machineId, agentId) => linear.agentUrl(machineId, agentId),
  })
  const linearWebhook = new WebhookListener({
    secret: () => linear.store.data.webhookSecret,
    onEvent: (payload) => void linearSessions.handle(payload),
  })
  const listenForLinear = () => {
    if (linear.store.data.webhookSecret)
      void linearWebhook.listen(linear.store.webhookPort)
    else void linearWebhook.close()
  }
  linear.webhookStatus = () =>
    linear.store.data.webhookSecret ? linearWebhook.status() : undefined
  linear.onWebhookSettings = listenForLinear
  // "Open dev servers at localhost on this computer", per machine.
  const localhostForward = new LocalhostForwardSetting(
    join(options.paths.dataDir, "localhost-forward.json")
  )
  addHubRoutes(router, {
    agents,
    runtime,
    hub,
    viewers,
    machines,
    startedAt: Date.now(),
    localLabel,
    setups,
    localhostForward,
    sidebar,
    // Made below, before the first request.
    previewForwards: {
      subscribe: (listener: () => void) => forwardsStatus.subscribe(listener),
    },
  })
  const proxy = new MachineProxy(machines)
  // Previews of dev servers in the Browser tab (services/preview-proxy.ts).
  // Over Tailscale HTTPS, each listener also gets a Tailscale Serve entry.
  const previews = new PreviewProxy(
    options.host,
    machines,
    security,
    new TailscaleServe(
      join(options.paths.dataDir, "preview-tailscale-serve.json")
    )
  )
  // The dev servers that agents announced, and the tunnels of
  // `smith forward` to them (services/preview-tunnel.ts).
  const previewServers = new PreviewServers(
    join(options.paths.dataDir, "preview-servers.json")
  )
  hub.subscribe((event) => {
    if (event.payload.type === "preview_available")
      previewServers.record(event.payload)
  })
  const tunnels = new PreviewTunnels({
    machines,
    servers: previewServers,
    localLabel: label,
  })
  // A machine route: the hub asks each machine for its dev servers.
  router.get("/api/preview/servers", async () => ({
    ok: true,
    servers: await previewServers.list(),
  }))
  // A hub route: the dev servers of all machines, for `smith forward`.
  router.get("/api/preview/forward", async () => ({
    ok: true,
    ...(await tunnels.forwardable()),
  }))
  // Whether the browser runs on this machine (services/same-device.ts). Then
  // it can load the previews of this machine from http://localhost.
  const sameDevice = new SameDevice()
  // The machine that the browser runs on (services/preview-client.ts), and
  // the forwards of dev servers to localhost there
  // (services/preview-reverse.ts).
  const previewClients = new PreviewClients({
    sameDevice,
    machines,
    localLabel: label,
  })
  const reverseListeners = new ReverseListeners()
  const reverseForwards = new ReverseForwards({
    machines,
    tunnels,
    setting: localhostForward,
    local: reverseListeners,
    localLabel: label,
  })
  // The forwarded ports of all machines, for the Machines dialog.
  const forwardsStatus = new PreviewForwardsStatus({
    reverse: reverseForwards,
    tunnels,
    servers: previewServers,
    label: (machineId) =>
      machineId === "local"
        ? localLabel.label()
        : (machines.get(machineId)?.profile.label ?? machineId),
  })
  router.get("/api/preview/forwards", async () => ({
    ok: true,
    ...(await forwardsStatus.list()),
  }))
  // `{ clientId, port }`: close the forward; the client machine stops
  // listening on the port.
  router.delete("/api/preview/forwards", async (request) => {
    const body = await request.body<{ clientId?: unknown; port?: unknown }>()
    if (!validPort(body.port)) throw new ApiError(400, "port must be a port")
    if (typeof body.clientId !== "string" || !body.clientId)
      throw new ApiError(400, "clientId must be a machine ID")
    if (!reverseForwards.stop(body.clientId, body.port))
      throw new ApiError(404, `Port ${body.port} is not forwarded there.`)
    return { ok: true, ...(await forwardsStatus.list()) }
  })
  // The Smith Chrome extension (services/browser-extension.ts): pairing,
  // its socket, and the tabs that it shares with the agents of all
  // machines.
  const extensionHub = new BrowserExtensionHub({
    dataDir: options.paths.dataDir,
    local: userTabs,
    localLabel: label,
    machines,
  })
  // A machine route: the agents here that wait for a tab, for the hub.
  router.get("/api/browser/user-tab/requests", () => ({
    ok: true,
    requests: userTabs.requests(),
  }))
  // Hub routes for Settings → Browser extension.
  router.get("/api/browser/extensions", async () => {
    await extensionHub.refresh()
    return { ok: true, ...extensionHub.status() }
  })
  router.post("/api/browser/extensions/code", () => ({
    ok: true,
    ...extensionHub.pairings.createCode(),
  }))
  router.delete("/api/browser/extensions/:id", (request) => {
    if (!extensionHub.remove(request.params.id ?? ""))
      throw new ApiError(404, "No such extension")
    return { ok: true, ...extensionHub.status() }
  })
  router.get("/api/preview/client", async (request) => {
    const [same, client] = await Promise.all([
      sameDevice.check(request.raw),
      previewClients.find(request.raw),
    ])
    const machine = client.machineId
      ? client.machineId === "local"
        ? undefined
        : machines.get(client.machineId)?.info()
      : undefined
    return {
      ok: true,
      sameDevice: same,
      ...client,
      ...(client.machineId
        ? {
            localhostForward: localhostForward.enabled(client.machineId),
            // A machine with an old Smith cannot listen for the hub.
            canForward:
              client.machineId === "local" ||
              Boolean(machine?.features?.includes("preview-reverse")),
          }
        : {}),
    }
  })
  // A machine route: this machine's addresses, so that the hub can tell
  // whether a browser runs here.
  router.get("/api/preview/reverse/info", async () => ({
    ok: true,
    ips: await sameDevice.selfIps(),
    hostname: hostname(),
  }))
  // `{ targetMachine, port }`: forward the dev server to localhost on the
  // browser's machine.
  router.post("/api/preview/forward-to-client", async (request) => {
    const body = await request.body<{
      targetMachine?: unknown
      port?: unknown
    }>()
    if (!validPort(body.port)) throw new ApiError(400, "port must be a port")
    const targetId =
      typeof body.targetMachine === "string" && body.targetMachine
        ? body.targetMachine
        : "local"
    const client = await previewClients.find(request.raw)
    if (!client.machineId)
      throw new ApiError(
        400,
        "This browser does not run on a machine of this hub."
      )
    try {
      return {
        ok: true,
        ...(await reverseForwards.ensure({
          clientId: client.machineId,
          targetId,
          port: body.port,
        })),
        machineId: client.machineId,
        machineLabel: client.machineLabel,
      }
    } catch (error) {
      // A user error, not a gateway failure of the hub (status < 500).
      const status = error instanceof TunnelError ? error.status : 400
      throw new ApiError(
        status >= 500 ? 400 : status,
        error instanceof Error ? error.message : String(error)
      )
    }
  })
  router.post("/api/preview/open", async (request) => {
    const body = await request.body<{
      machineId?: unknown
      port?: unknown
      loadFrom?: unknown
    }>()
    if (!validPort(body.port)) throw new ApiError(400, "port must be a port")
    const machineId =
      typeof body.machineId === "string" && body.machineId
        ? body.machineId
        : "local"
    const local = machineId === "local"
    // The browser loads the preview from localhost: no Tailscale Serve entry.
    const fromLocalhost = local && body.loadFrom === "localhost"
    try {
      const [opened, same] = await Promise.all([
        previews.open(
          machineId,
          body.port,
          fromLocalhost ? undefined : tailscaleHttpsHost(request.raw.headers)
        ),
        local ? sameDevice.check(request.raw) : false,
      ])
      return { ok: true, ...opened, sameDevice: same }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      throw new ApiError(
        400,
        error instanceof TailscalePreviewError
          ? `${message} Open Smith over plain HTTP, as http://localhost:${listeningPort} on this machine, to use the Preview.`
          : message
      )
    }
  })
  // Which dev server ports of this machine listen now, for the list of dev
  // servers in the Preview: `?ports=5173,3000`. A machine route, not a hub
  // route: the hub sends it on to a remote machine.
  router.get("/api/listening-ports", async (request) => ({
    ok: true,
    listening: await listeningPorts(
      (request.query.get("ports") ?? "").split(",").filter(Boolean)
    ),
  }))
  // Cookies from the user's own browsers for the agent's browser
  // (services/browser-cookie-import.ts). Cookie values never leave the server.
  const cookieImporter = new CookieImporter({ label })
  const userError = (error: unknown) =>
    new ApiError(400, error instanceof Error ? error.message : String(error))
  const profileIdOf = (value: unknown) => {
    if (typeof value !== "string" || !value)
      throw new ApiError(400, "profileId is required")
    return value
  }
  router.get("/api/browser/cookies", async () => ({
    ok: true,
    ...(await browser.importStatus()),
  }))
  router.get("/api/browser/cookies/profiles", () => ({
    ok: true,
    profiles: cookieImporter.profiles().map(publicProfile),
    // The computer whose browsers these are: the dialog names it, because
    // the user may sit at another one.
    computer: {
      name: localLabel.label(),
      platform: process.platform,
    },
  }))
  router.post("/api/browser/cookies/sites", async (request) => {
    const body = await request.body<{ profileId?: unknown }>()
    const profileId = profileIdOf(body.profileId)
    try {
      return { ok: true, ...(await cookieImporter.sites(profileId)) }
    } catch (error) {
      throw userError(error)
    }
  })
  router.post("/api/browser/cookies/import", async (request) => {
    const body = await request.body<{
      profileId?: unknown
      domains?: unknown
    }>()
    const profileId = profileIdOf(body.profileId)
    if (
      !Array.isArray(body.domains) ||
      !body.domains.every((domain) => typeof domain === "string")
    )
      throw new ApiError(400, "domains must be a list of sites")
    let read: Awaited<ReturnType<CookieImporter["cookies"]>>
    try {
      read = await cookieImporter.cookies(profileId, body.domains as string[])
    } catch (error) {
      throw userError(error)
    }
    await browser.importCookies(read.cookies, {
      browser: read.profile.browser,
      browserName: read.profile.browserName,
      profileName: read.profile.name,
    })
    return {
      ok: true,
      added: read.cookies.length,
      ...(await browser.importStatus()),
    }
  })
  router.delete("/api/browser/cookies", async () => {
    await browser.removeImportedCookies()
    return { ok: true, ...(await browser.importStatus()) }
  })
  // The color scheme of the agent's browser follows the Smith theme of the
  // web client. Each machine has its own browser, so the client sends it to
  // each machine (through the hub's proxy). The last viewer wins.
  router.get("/api/browser/color-scheme", () => ({
    ok: true,
    scheme: browser.colorScheme,
  }))
  router.post("/api/browser/color-scheme", async (request) => {
    const body = await request.body<{ scheme?: unknown }>()
    if (!isBrowserColorScheme(body.scheme))
      throw new ApiError(400, 'scheme must be "light" or "dark"')
    const changed = await browser.setColorScheme(body.scheme)
    return { ok: true, scheme: browser.colorScheme, changed }
  })
  router.post("/api/system/shutdown", (request) => {
    const remote = request.raw.socket.remoteAddress ?? ""
    if (!["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(remote)) {
      throw new ApiError(403, "Only a local client may stop Smith")
    }
    setImmediate(() => options.onShutdownRequest?.())
    return { ok: true }
  })
  router.post("/api/system/restart", () => {
    const onRestart = options.onRestartRequest
    if (!onRestart)
      throw new ApiError(501, "This Smith server cannot restart itself")
    if (updater.status().installing)
      throw new ApiError(
        409,
        "An update is installing. Restart when it is done."
      )
    // Answer first: the restart closes the connections. A restart does not
    // wait for active turns; the new server continues them. An old
    // client's `now` does not matter.
    setImmediate(() => onRestart())
    return { ok: true }
  })
  // `smith move-project`: the open database cannot change under the
  // server, so a restart applies the move before it opens the database.
  router.post("/api/system/move-project", async (request) => {
    const remote = request.raw.socket.remoteAddress ?? ""
    if (!["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(remote))
      throw new ApiError(403, "Only a local client may move a project")
    const body = await request.body<{ from?: unknown; to?: unknown }>()
    const from = typeof body.from === "string" ? body.from : ""
    const to = typeof body.to === "string" ? body.to : ""
    if (!isAbsolute(from) || !isAbsolute(to) || from === to)
      throw new ApiError(400, "from and to must be two absolute paths")
    return { ok: true, id: queueMove(from, to) }
  })
  /** Queue a project move and restart, which applies it. */
  const queueMove = (from: string, to: string) => {
    const onRestart = options.onRestartRequest
    if (!onRestart)
      throw new ApiError(501, "This Smith server cannot restart itself")
    if (updater.status().installing)
      throw new ApiError(
        409,
        "An update is installing. Try again when it is done."
      )
    const id = queueProjectMove(options.paths.dataDir, from, to)
    setImmediate(() => onRestart())
    return id
  }
  // Move a project from the web, like `smith move-project`: the folder is
  // at its new path already. A restart rewrites the stored paths; then
  // `GET /api/projects/move/<id>` has the result.
  router.post("/api/projects/move", async (request) => {
    const body = await request.body<{ from?: unknown; to?: unknown }>()
    const expand = (value: unknown) =>
      typeof value === "string" && value.trim()
        ? resolve(value.trim().replace(/^~(?=$|\/)/, homedir()))
        : ""
    const from = expand(body.from)
    const to = expand(body.to)
    if (!from || !to) throw new ApiError(400, "from and to are required")
    if (from === to)
      throw new ApiError(400, "The old and the new path are the same.")
    let directory = false
    try {
      directory = statSync(to).isDirectory()
    } catch {
      throw new ApiError(400, `${to} does not exist. Move the folder first.`)
    }
    if (!directory) throw new ApiError(400, `${to} is not a folder.`)
    return { ok: true, id: queueMove(from, to), from, to }
  })
  router.get("/api/projects/move/:id", (request) => {
    const result = projectMoveResult(
      options.paths.dataDir,
      request.params.id ?? ""
    )
    return { ok: true, done: Boolean(result), ...(result ? { result } : {}) }
  })
  // Updates of Smith itself (services/self-update.ts).
  router.get("/api/system/update", () => ({ ok: true, ...updater.status() }))
  router.post("/api/system/update/check", async () => {
    await updater.check().catch(() => undefined)
    return { ok: true, ...updater.status() }
  })
  // `version` (from a hub, feature `self-update-version`) installs that
  // version, also an older one; without it, the newest on the channel.
  router.post("/api/system/update/install", async (request) => {
    const body = await request.body<{ version?: unknown }>()
    if (body.version !== undefined && !isVersion(body.version))
      throw new ApiError(400, "version must be a version such as 3.1.3")
    try {
      updater.install(body.version)
    } catch (error) {
      throw new ApiError(
        409,
        error instanceof Error ? error.message : String(error)
      )
    }
    return { ok: true, ...updater.status() }
  })
  router.post("/api/system/update/settings", async (request) => {
    const body = await request.body<{ channel?: unknown; check?: unknown }>()
    if (body.channel !== undefined && !isUpdateChannel(body.channel))
      throw new ApiError(400, "channel must be stable or preview")
    updater.setConfig({
      ...(isUpdateChannel(body.channel) ? { channel: body.channel } : {}),
      ...(typeof body.check === "boolean" ? { check: body.check } : {}),
    })
    return { ok: true, ...updater.status() }
  })

  const server = createServer((request, response) => {
    void (async () => {
      try {
        security.check(request)
        if (proxy.handle(request, response)) return
        if (handlePreviewProxy(request, response)) return
        if (await router.handle(request, response)) return
        const path = new URL(request.url ?? "/", "http://localhost").pathname
        if (path.startsWith("/api/") || path === "/events") {
          sendJson(response, 404, {
            ok: false,
            error: `Unknown route: ${request.method} ${path}`,
          })
          return
        }
        if (
          options.paths.webDir &&
          (await serveStatic(options.paths.webDir, request, response))
        )
          return
        sendJson(response, 404, { ok: false, error: "Not found" })
      } catch (error) {
        sendError(response, error)
      }
    })()
  })
  server.keepAliveTimeout = 65_000
  server.headersTimeout = 66_000

  const sockets = new WebSocketServer({
    noServer: true,
    // Files that the user uploads in the Browser tab come as base64.
    maxPayload: 64 * 1024 * 1024,
  })
  server.on(
    "upgrade",
    (request: IncomingMessage, socket: Duplex, head: Buffer) => {
      // The extension's origin is its own, so it has its own check.
      const extension =
        new URL(request.url ?? "/", "http://localhost").pathname ===
        EXTENSION_PATH
      try {
        if (extension) security.checkExtension(request)
        else security.check(request)
      } catch {
        socket.destroy()
        return
      }
      if (extension) {
        extensionHub.upgrade(request, socket, head)
        return
      }
      if (userTabs.upgrade(request, socket, head)) return
      if (proxy.upgrade(request, socket, head)) return
      if (upgradePreviewProxy(request, socket, head)) return
      if (upgradeMachineTunnel(request, socket, head, previewServers)) return
      if (reverseListeners.upgrade(request, socket, head)) return
      if (tunnels.upgrade(request, socket, head)) return
      const url = new URL(request.url ?? "/", "http://localhost")
      if (url.pathname === "/api/browser/ws") {
        sockets.handleUpgrade(request, socket, head, (websocket) => {
          runBrowserSocket(websocket, url.searchParams)
        })
        return
      }
      const match = /^\/api\/terminal\/([^/]+)\/ws$/.exec(url.pathname)
      if (!match) {
        socket.destroy()
        return
      }
      sockets.handleUpgrade(request, socket, head, (websocket) => {
        runTerminalSocket(
          websocket,
          decodeURIComponent(match[1]!),
          url.searchParams
        )
      })
    }
  )

  /**
   * The live view of an agent's browser (services/browser-view.ts). The
   * agent comes from the `agent` query value, or the viewer's selection.
   */
  const runBrowserSocket = (websocket: WebSocket, query: URLSearchParams) => {
    const send = (event: BrowserViewEvent, done?: () => void) => {
      if (websocket.readyState !== websocket.OPEN) return
      websocket.send(JSON.stringify(event), () => done?.())
    }
    const contextId = query.get("context")?.trim() || "default"
    const requested =
      parseAgentId(query.get("agent") ?? undefined) ??
      viewers.get(contextId)?.selectedAgent
    const agentId = agents.current(requested)
    if (!agentId || !agents.has(agentId)) {
      send({ type: "error", error: "Unknown agent" })
      websocket.close()
      return
    }
    const conversationId = conversationIdOf(agentId)
    const view = new BrowserView({
      browser,
      userTabs,
      conversationId: Number(conversationId),
      savedTabs: async () =>
        (
          await runtime.harness.snapshot(
            BrowserDoc,
            conversationId,
            BACKGROUND_CONTEXT
          )
        )?.tabs ?? [],
      send,
    })
    view.start()
    // In order: a click is a move, a down, and an up.
    let queue: Promise<void> = Promise.resolve()
    websocket.on("message", (data) => {
      let message: BrowserViewInput
      try {
        message = JSON.parse(
          (Array.isArray(data)
            ? Buffer.concat(data)
            : data instanceof ArrayBuffer
              ? Buffer.from(data)
              : data
          ).toString("utf8")
        ) as BrowserViewInput
      } catch {
        return
      }
      queue = queue.then(() => view.input(message))
    })
    websocket.on("close", () => view.stop())
  }

  /** The terminal scope for a request, as the HTTP terminal routes compute it. */
  const terminalScope = (query: URLSearchParams) => {
    const contextId = query.get("context")?.trim() || "default"
    const agent = parseAgentId(
      query.get("agentPath") ?? query.get("agent") ?? undefined
    )
    const key = query.get("agentKey")?.trim() || undefined
    const viewer = viewers.get(contextId)
    const scopeTarget =
      key ??
      agent ??
      viewer?.activeDraft?.agentKey ??
      viewer?.selectedAgent ??
      "default"
    const current = agents.current(agent ?? viewer?.selectedAgent)
    const cwd =
      current && agents.has(current)
        ? agents.meta(current).cwd
        : // The same cwd as `baseCwd` in api.ts, so both scopes match.
          ((key?.startsWith("draft:") &&
          key.slice(6).trim() &&
          key.slice(6).trim() !== "default"
            ? key.slice(6).trim()
            : undefined) ??
          viewer?.activeDraft?.cwd ??
          viewer?.sidebarProjects[0] ??
          homedir())
    return `${contextId}:${scopeTarget}:${cwd}`
  }

  const runTerminalSocket = (
    websocket: WebSocket,
    id: string,
    query: URLSearchParams
  ) => {
    const scopeKey = terminalScope(query)
    const viewer = query.get("viewer") ?? undefined
    const send = (event: TerminalEvent) => {
      if (websocket.readyState === websocket.OPEN)
        websocket.send(JSON.stringify(event))
    }
    let subscription: ReturnType<Terminals["subscribe"]>
    try {
      subscription = terminals.subscribe(
        scopeKey,
        id,
        query.get("lastSeq") ? looseNumber(query.get("lastSeq")) : undefined,
        send,
        viewer
      )
    } catch (error) {
      send({
        type: "error",
        error: error instanceof Error ? error.message : String(error),
      })
      websocket.close()
      return
    }
    for (const event of subscription.initial) send(event)
    websocket.on("message", (data) => {
      let message: {
        type?: string
        data?: unknown
        inputSeq?: unknown
        cols?: unknown
        rows?: unknown
      }
      try {
        message = JSON.parse(
          (Array.isArray(data)
            ? Buffer.concat(data)
            : data instanceof ArrayBuffer
              ? Buffer.from(data)
              : data
          ).toString("utf8")
        ) as typeof message
      } catch (error) {
        send({
          type: "error",
          error: error instanceof Error ? error.message : String(error),
        })
        return
      }
      try {
        if (message.type === "input") {
          if (typeof message.data !== "string")
            throw new Error("Terminal input data is required.")
          const acknowledged = terminals.write(
            scopeKey,
            id,
            message.data,
            looseNumber(message.inputSeq),
            viewer
          )
          if (acknowledged !== undefined)
            send({ type: "input_ack", inputSeq: acknowledged })
        } else if (message.type === "resize") {
          terminals.resize(
            scopeKey,
            id,
            looseNumber(message.cols),
            looseNumber(message.rows),
            viewer
          )
        } else if (message.type === "focus") {
          terminals.focus(scopeKey, id, viewer)
        } else if (message.type === "ping") {
          send({ type: "pong" })
        } else {
          throw new Error("Unknown terminal message type.")
        }
      } catch (error) {
        send({
          type: "error",
          error: error instanceof Error ? error.message : String(error),
        })
      }
    })
    websocket.on("close", () => subscription.unsubscribe())
  }

  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject)
      server.listen(options.port, options.host, () => {
        server.off("error", reject)
        const address = server.address()
        if (address && typeof address === "object") listeningPort = address.port
        resolve()
      })
    })
  } catch (error) {
    gitWatcher.stop()
    githubWatcher.stop()
    terminals.shutdown()
    await runtime.close()
    throw error
  }
  machines.start()
  searchIndex.start()
  listenForLinear()
  // Remote machines connect first.
  const resumeLinear = setTimeout(() => linearSessions.resume(), 5000)
  // Free idle memory when the machine is short of it (Linux).
  const pressure = new MemoryPressure({
    terminals,
    jobs: () => runtime.extensions.jobs.liveJobs(),
    browser,
    dropTranscripts: () => agents.dropUnwatchedTranscripts(),
    notifier,
    agentLink: (agentId) => agentLink(agentId),
    agentTitle: (agentId) => {
      const id = agents.current(agentId) ?? agentId
      return agents.has(id) ? agents.summary(id, new Set()).title : undefined
    },
  })
  pressure.start()

  let closing: Promise<void> | undefined
  return {
    server,
    runtime,
    agents,
    machines,
    port: () => listeningPort,
    shutdown(shutdownOptions = {}) {
      closing ??= (async () => {
        draining = true
        if (shutdownOptions.drain) {
          const deadline =
            Date.now() + (shutdownOptions.timeoutMs ?? 10 * 60_000)
          while (
            !hurried &&
            agents.activeTurnCount() > 0 &&
            Date.now() < deadline
          ) {
            await new Promise((resolve) => setTimeout(resolve, 500))
          }
        }
        if (shutdownOptions.restart) {
          hub.push({ type: SERVER_RESTARTING_EVENT })
          // A moment for the event to leave before the connections close.
          await new Promise((resolve) =>
            setTimeout(resolve, RESTART_EVENT_FLUSH_MS)
          )
        }
        host.stopping = true
        updater.stop()
        pressure.stop()
        clearTimeout(resumeLinear)
        linearSessions.close()
        await linearWebhook.close()
        ui.cancelAll()
        auth.cancelLogins()
        gitWatcher.stop()
        githubWatcher.stop()
        terminals.shutdown()
        setups.close()
        notifier.close()
        await machines.close()
        await previews.close()
        forwardsStatus.close()
        reverseForwards.close()
        reverseListeners.close()
        tunnels.close()
        extensionHub.close()
        await userTabs.close()
        await browser.shutdown()
        for (const client of sockets.clients) client.terminate()
        server.closeAllConnections()
        await new Promise<void>((resolve) => server.close(() => resolve()))
        await agents.flushMeta()
        viewers.flush()
        searchIndex.close()
        await runtime.close()
      })()
      return closing
    },
    hurry() {
      hurried = true
    },
  }
}
