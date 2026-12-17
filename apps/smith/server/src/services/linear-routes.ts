/**
 * The Linear integration of the hub: Settings → Linear (the OAuth app, the
 * install as the app user, the mappings to Smith projects, the webhook),
 * the Linear tab of the right sidebar (issues, an issue, Start agent), and
 * the hover cards of issue links. All routes are hub routes
 * (`/api/linear/...`); the tokens and secrets never leave the hub.
 */
import type { IncomingHttpHeaders } from "node:http"

import {
  ApiError,
  HANDLED,
  badRequest,
  stringField,
  type Router,
} from "../http.ts"
import {
  RouteAgentBackend,
  type AgentBackend,
  type LinearIssueLink,
} from "../control/agent-route.ts"
import type { MachineManager } from "../machines/manager.ts"
import {
  authorizeUrl,
  exchangeCode,
  LinearClient,
  linearRequestError,
  newState,
} from "./linear-api.ts"
import {
  FUNNEL_PORTS,
  LinearStore,
  mappingFor,
  parseMappings,
  type LinearConfig,
} from "./linear-store.ts"
import {
  issuePrompt,
  issueRef,
  LinearService,
  type LinearIssue,
} from "./linear.ts"
import { WEBHOOK_PATH, type WebhookListenerStatus } from "./linear-webhook.ts"
import { runTailscaleCli, type TailscaleRunner } from "./tailscale-serve.ts"

export const CALLBACK_PATH = "/api/linear/oauth/callback"
/** How long an install may take, from Connect to the redirect. */
const STATE_TTL_MS = 15 * 60_000

/** The origin of a request, as the browser sees it (also behind Serve). */
export function requestOrigin(headers: IncomingHttpHeaders, encrypted = false) {
  const first = (value: string | string[] | undefined) =>
    (Array.isArray(value) ? value[0] : value)?.split(",")[0]?.trim() ?? ""
  const host = first(headers["x-forwarded-host"]) || first(headers.host)
  if (!host) throw badRequest("The request has no host")
  const proto =
    first(headers["x-forwarded-proto"]) || (encrypted ? "https" : "http")
  return `${proto}://${host}`
}

/** The tailnet name of this machine, from `tailscale status`. */
async function selfDnsName(run: TailscaleRunner) {
  try {
    const status = JSON.parse(
      await run(["status", "--json"], { timeoutMs: 5000 })
    ) as { Self?: { DNSName?: string } }
    return (status.Self?.DNSName ?? "").replace(/\.$/, "")
  } catch {
    return ""
  }
}

/** The agent operations on a machine of the hub. */
export type BackendFor = (machineId: string) => AgentBackend

export function machineBackends(
  local: AgentBackend,
  machines: MachineManager
): BackendFor {
  return (machineId) => {
    if (!machineId || machineId === "local") return local
    const connection = machines.get(machineId)
    if (!connection) throw badRequest(`Unknown machine: ${machineId}`)
    if (!connection.online)
      throw badRequest(
        `${connection.profile.label} is ${connection.state}. Try again when it is online.`
      )
    return new RouteAgentBackend((method, path, options) =>
      connection.request(method, path, {
        ...(options?.body !== undefined ? { body: options.body } : {}),
        ...(options?.timeoutMs ? { timeoutMs: options.timeoutMs } : {}),
      })
    )
  }
}

export function issueLink(issue: LinearIssue): LinearIssueLink {
  return {
    id: issue.id,
    identifier: issue.identifier,
    title: issue.title,
    url: issue.url,
  }
}

export class LinearIntegration {
  readonly store: LinearStore
  readonly client: LinearClient
  readonly service: LinearService
  readonly #backendFor: BackendFor
  readonly #publicUrl: () => string
  readonly #tailscale: TailscaleRunner
  readonly #states = new Map<string, { at: number; redirectUrl: string }>()
  #dnsName: Promise<string> | undefined
  /** The webhook listener, when the hub runs one (step 2). */
  webhookStatus: () => WebhookListenerStatus | undefined = () => undefined
  /** Called after the webhook settings changed. */
  onWebhookSettings: () => void = () => undefined

  constructor(options: {
    file: string
    backendFor: BackendFor
    /** The `publicUrl` setting; empty when not set. */
    publicUrl: () => string
    tailscale?: TailscaleRunner
  }) {
    this.store = new LinearStore(options.file)
    this.client = new LinearClient(this.store)
    this.service = new LinearService(this.client)
    this.#backendFor = options.backendFor
    this.#publicUrl = options.publicUrl
    this.#tailscale = options.tailscale ?? runTailscaleCli
  }

  backendFor(machineId: string) {
    return this.#backendFor(machineId)
  }

  /** The base URL of the hub for links in Linear. */
  hubUrl() {
    return (this.#publicUrl() || this.store.data.hubUrl || "").replace(
      /\/+$/,
      ""
    )
  }

  /** The link to an agent in the Smith web. */
  agentUrl(machineId: string, agentId: string) {
    const query = new URLSearchParams()
    if (machineId && machineId !== "local") query.set("machine", machineId)
    query.set("agent", agentId)
    return `${this.hubUrl()}/?${query.toString()}`
  }

  dnsName() {
    this.#dnsName ??= selfDnsName(this.#tailscale)
    return this.#dnsName
  }

  /** The status for Settings → Linear, without secrets. */
  async status(origin: string) {
    const data = this.store.data
    const dns = await this.dnsName()
    const funnelPort = this.store.funnelPort
    const webhookHost = dns || "<this-machine>.<tailnet>.ts.net"
    const portPart = funnelPort === 443 ? "" : `:${funnelPort}`
    return {
      configured: Boolean(data.clientId && data.clientSecret),
      connected: this.store.connected,
      clientId: data.clientId ?? "",
      clientSecretSet: Boolean(data.clientSecret),
      redirectUrl: `${origin}${CALLBACK_PATH}`,
      ...(data.workspace ? { workspace: data.workspace } : {}),
      ...(data.appUser ? { appUser: data.appUser } : {}),
      ...(data.me ? { me: data.me } : {}),
      mappings: data.mappings,
      webhook: {
        secretSet: Boolean(data.webhookSecret),
        port: this.store.webhookPort,
        funnelPort,
        funnelPorts: FUNNEL_PORTS,
        tailscaleName: dns,
        url: `https://${webhookHost}${portPart}${WEBHOOK_PATH}`,
        funnelCommand: `tailscale funnel --bg --https=${funnelPort} http://127.0.0.1:${this.store.webhookPort}`,
        funnelOffCommand: `tailscale funnel --https=${funnelPort} off`,
        ...(this.webhookStatus() ? { listener: this.webhookStatus() } : {}),
      },
    }
  }

  /** Change the app and webhook settings. */
  updateSettings(body: Record<string, unknown>) {
    const patch: Partial<LinearConfig> = {}
    const text = (key: string) =>
      typeof body[key] === "string" ? (body[key] as string).trim() : undefined
    const clientId = text("clientId")
    if (clientId !== undefined) patch.clientId = clientId || undefined
    const clientSecret = text("clientSecret")
    if (clientSecret !== undefined)
      patch.clientSecret = clientSecret || undefined
    const webhookSecret = text("webhookSecret")
    if (webhookSecret !== undefined)
      patch.webhookSecret = webhookSecret || undefined
    if (body.webhookPort !== undefined) {
      const port = Number(body.webhookPort)
      if (!Number.isInteger(port) || port < 1024 || port > 65535)
        throw badRequest("The webhook port must be a number from 1024 to 65535")
      if ([3141, 3142, 3149, 3150].includes(port))
        throw badRequest(`Smith uses port ${port}. Choose another port.`)
      patch.webhookPort = port
    }
    if (body.funnelPort !== undefined) {
      const port = Number(body.funnelPort)
      if (!FUNNEL_PORTS.includes(port))
        throw badRequest("Tailscale Funnel uses port 443, 8443, or 10000")
      patch.funnelPort = port
    }
    if (body.me !== undefined) {
      const me = body.me as { id?: unknown; name?: unknown } | null
      patch.me =
        me && typeof me.id === "string" && me.id
          ? { id: me.id, name: typeof me.name === "string" ? me.name : "" }
          : undefined
    }
    this.store.update(patch)
    if (body.webhookSecret !== undefined || body.webhookPort !== undefined)
      this.onWebhookSettings()
  }

  /** Start an install: the URL to open, with a new state. */
  connect(origin: string) {
    const { clientId, clientSecret } = this.store.data
    if (!clientId || !clientSecret)
      throw badRequest(
        "Enter the client ID and secret of your Linear app first"
      )
    const now = Date.now()
    for (const [key, value] of this.#states)
      if (now - value.at > STATE_TTL_MS) this.#states.delete(key)
    const state = newState()
    const redirectUrl = `${origin}${CALLBACK_PATH}`
    this.#states.set(state, { at: now, redirectUrl })
    return { url: authorizeUrl({ clientId, redirectUrl, state }) }
  }

  /** Finish an install: exchange the code, and read the workspace. */
  async finish(code: string, state: string) {
    const pending = this.#states.get(state)
    this.#states.delete(state)
    if (!pending || Date.now() - pending.at > STATE_TTL_MS)
      throw new Error("This sign-in link is old or unknown. Connect again.")
    const { clientId, clientSecret } = this.store.data
    if (!clientId || !clientSecret)
      throw new Error("The Linear app settings are missing")
    const tokens = await exchangeCode({
      clientId,
      clientSecret,
      code,
      redirectUrl: pending.redirectUrl,
    })
    this.store.update({
      tokens,
      redirectUrl: pending.redirectUrl,
      hubUrl: new URL(pending.redirectUrl).origin,
    })
    this.service.clear()
    const workspace = await this.service.workspace()
    const previous = this.store.data.workspace
    this.store.update({
      workspace: workspace.organization,
      appUser: workspace.viewer,
      // Mappings belong to a workspace.
      ...(previous && previous.id !== workspace.organization.id
        ? { mappings: [], me: undefined }
        : {}),
    })
    return workspace
  }

  async disconnect() {
    await this.client.revoke()
    this.store.update({ tokens: undefined })
    this.service.clear()
  }

  /** Start an agent on an issue, in the Smith project of its mapping. */
  async startAgent(ref: string, extra?: string) {
    const issue = await this.service.issue(ref)
    const mapping = mappingFor(this.store.data.mappings, issue)
    if (!mapping)
      throw badRequest(
        `No Smith project is set for ${issue.project ? `the project ${issue.project.name} or ` : ""}the team ${issue.team?.name ?? "of this issue"}. Add one in Settings → Linear.`
      )
    const backend = this.#backendFor(mapping.machineId)
    const run = await backend.spawn({
      goal: issuePrompt(issue, extra),
      requestId: `linear-start:${issue.id}:${Date.now()}`,
      cwd: mapping.cwd,
      name: `${issue.identifier} ${issue.title}`.slice(0, 48),
      worktree: issue.branchName ? { branch: issue.branchName } : true,
      linearIssue: issueLink(issue),
    })
    return { machineId: mapping.machineId, agentId: run.agentId, issue }
  }
}

function html(title: string, message: string, ok: boolean) {
  const escape = (text: string) =>
    text.replace(/[&<>"]/g, (char) => `&#${char.charCodeAt(0)};`)
  return {
    status: ok ? 200 : 400,
    body: `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escape(title)}</title><body style="font-family:system-ui;max-width:32rem;margin:4rem auto;padding:0 1rem"><h1>${escape(title)}</h1><p>${escape(message)}</p></body>`,
  }
}

export function addLinearRoutes(router: Router, linear: LinearIntegration) {
  const origin = (request: {
    raw: { headers: IncomingHttpHeaders; socket: unknown }
  }) =>
    requestOrigin(
      request.raw.headers,
      Boolean((request.raw.socket as { encrypted?: boolean }).encrypted)
    )
  const requireConnected = () => {
    if (!linear.store.connected)
      throw badRequest(
        "Linear is not connected. Connect it in Settings → Linear."
      )
  }
  const guard = async <T>(work: () => Promise<T>) => {
    try {
      return await work()
    } catch (error) {
      if (error instanceof ApiError) throw error
      throw linearRequestError(error)
    }
  }

  router.get("/api/linear/status", async (request) => ({
    ok: true,
    ...(await linear.status(origin(request))),
  }))

  router.post("/api/linear/settings", async (request) => {
    linear.updateSettings(await request.body())
    return { ok: true, ...(await linear.status(origin(request))) }
  })

  router.post("/api/linear/connect", (request) => ({
    ok: true,
    ...linear.connect(origin(request)),
  }))

  router.get(CALLBACK_PATH, async (request, response) => {
    const code = stringField(request.query.get("code"))
    const state = stringField(request.query.get("state"))
    const failure =
      stringField(request.query.get("error_description")) ??
      stringField(request.query.get("error"))
    let page: ReturnType<typeof html>
    if (!code || !state) {
      page = html(
        "Linear is not connected",
        failure ?? "The answer of Linear has no code.",
        false
      )
    } else {
      try {
        const workspace = await linear.finish(code, state)
        page = html(
          "Linear is connected",
          `Smith is in the workspace ${workspace.organization.name} as ${workspace.viewer.name}. You can close this tab.`,
          true
        )
      } catch (error) {
        page = html(
          "Linear is not connected",
          error instanceof Error ? error.message : String(error),
          false
        )
      }
    }
    response.writeHead(page.status, {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
    })
    response.end(page.body)
    return HANDLED
  })

  router.post("/api/linear/disconnect", async (request) => {
    await linear.disconnect()
    return { ok: true, ...(await linear.status(origin(request))) }
  })

  router.get("/api/linear/directory", async () => {
    requireConnected()
    return { ok: true, ...(await guard(() => linear.service.directory())) }
  })

  router.post("/api/linear/mappings", async (request) => {
    const body = await request.body<{ mappings?: unknown }>()
    let mappings
    try {
      mappings = parseMappings(body.mappings)
    } catch (error) {
      throw badRequest(error instanceof Error ? error.message : String(error))
    }
    linear.store.update({ mappings })
    return { ok: true, mappings }
  })

  // The team keys and the workspace URL key, for links in messages.
  router.get("/api/linear/keys", async () => {
    if (!linear.store.connected) return { ok: true, teamKeys: [], urlKey: "" }
    const teamKeys = await linear.service.teamKeys().catch(() => [])
    return {
      ok: true,
      teamKeys,
      urlKey: linear.store.data.workspace?.urlKey ?? "",
    }
  })

  router.get("/api/linear/issues", async (request) => {
    requireConnected()
    const query = request.query
    const data = linear.store.data
    const issues = await guard(() =>
      linear.service.listIssues({
        scope: query.get("scope") ?? "mine",
        ...(data.me ? { meId: data.me.id } : {}),
        ...(data.appUser ? { appUserId: data.appUser.id } : {}),
        ...(stringField(query.get("team"))
          ? { teamId: stringField(query.get("team"))! }
          : {}),
        ...(stringField(query.get("state"))
          ? { stateType: stringField(query.get("state"))! }
          : {}),
        ...(stringField(query.get("q"))
          ? { search: stringField(query.get("q"))! }
          : {}),
      })
    )
    return { ok: true, issues }
  })

  router.get("/api/linear/issue", async (request) => {
    requireConnected()
    const ref = issueRef(request.query.get("id"))
    const issue = await guard(() => linear.service.issue(ref))
    const mapping = mappingFor(linear.store.data.mappings, issue)
    return { ok: true, issue, ...(mapping ? { mapping } : {}) }
  })

  router.get("/api/linear/card", async (request) => {
    requireConnected()
    const ref = issueRef(request.query.get("id"))
    return { ok: true, issue: await guard(() => linear.service.card(ref)) }
  })

  router.post("/api/linear/start", async (request) => {
    requireConnected()
    const body = await request.body<{ id?: unknown; prompt?: unknown }>()
    const ref = issueRef(body.id)
    const started = await guard(() =>
      linear.startAgent(
        ref,
        typeof body.prompt === "string" ? body.prompt : undefined
      )
    )
    return {
      ok: true,
      machineId: started.machineId,
      agentId: started.agentId,
      identifier: started.issue.identifier,
    }
  })
}
