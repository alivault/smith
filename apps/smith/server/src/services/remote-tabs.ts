import { randomUUID } from "node:crypto"
import type { IncomingMessage } from "node:http"
import type { WebSocket } from "ws"

import {
  ApiError,
  badRequest,
  conflict,
  forbidden,
  type Handler,
} from "../http.ts"
import { isLoopback } from "../security.ts"
import type { BrowserExtensionHub, TabRequest } from "./browser-extension.ts"
import { isLoopbackIp } from "./same-device.ts"
import { tailscaleHttpsHost } from "./tailscale-serve.ts"

// Both legs carry device credentials. Trust forwarded HTTPS only from the
// local Serve proxy, not from a client on a LAN listener.
export function secureTransport(request: IncomingMessage) {
  if ("encrypted" in request.socket && request.socket.encrypted) return true
  if (!isLoopbackIp(request.socket.remoteAddress)) return false
  const host = new URL(`http://${request.headers.host}`).hostname.replace(
    /^\[|\]$/g,
    ""
  )
  return isLoopback(host) || tailscaleHttpsHost(request.headers) === host
}

type Device = { extensionId: string; token: string }
type Agent = { machineId: string; agentId: string }
export type RemoteAction = Device &
  (
    | { action: "pair"; code: string }
    | (Agent & { action: "list" })
    | (Agent & { action: "share"; at: number; tabId: string })
  )

function handle(value: unknown): value is string {
  return typeof value === "string" && /^[\w-]{1,256}$/.test(value)
}

function parse(body: Record<string, unknown>): RemoteAction {
  const { action, extensionId, token, code, machineId, agentId, at, tabId } =
    body ?? {}
  if (
    !handle(extensionId) ||
    typeof token !== "string" ||
    !/^[a-f0-9]{64}$/.test(token)
  )
    throw badRequest("Invalid extension or device credentials.")
  if (action === "pair" && typeof code === "string" && /^\d{8}$/.test(code))
    return { action, extensionId, token, code }
  if (
    typeof machineId === "string" &&
    /^(local|m_[a-z0-9]{4,32})$/.test(machineId) &&
    typeof agentId === "string" &&
    /^s[1-9]\d{0,15}$/.test(agentId)
  ) {
    if (action === "list")
      return { action, extensionId, token, machineId, agentId }
    if (
      action === "share" &&
      typeof at === "number" &&
      Number.isSafeInteger(at) &&
      at > 0 &&
      handle(tabId)
    )
      return { action, extensionId, token, machineId, agentId, at, tabId }
  }
  throw badRequest("Invalid remote tab request.")
}

export function remoteTabsHandler(hub: BrowserExtensionHub): Handler {
  return async (request, response) => {
    if (!secureTransport(request.raw))
      throw forbidden("Use HTTPS or localhost for remote tab sharing.")
    if (
      request.query.size ||
      !/^application\/json(?:\s*;|$)/i.test(
        request.raw.headers["content-type"] ?? ""
      )
    )
      throw badRequest("Send a JSON body without URL parameters.")
    const action = parse(await request.body())
    const controller = new AbortController()
    response.once("close", () => controller.abort())
    if (response.destroyed) controller.abort()
    return hub.remoteTabs(action, controller.signal)
  }
}

export type Target = Pick<TabRequest, "machineId" | "conversationId" | "at">
export type RemoteResult = {
  type: "remote-tabs-result"
  id: string
  error?: unknown
  tabs?: unknown
}

type Pending = {
  action: RemoteAction["action"]
  request?: TabRequest
  binding?: boolean
  cancel?: () => void
  finish: (result: unknown) => void
  fail: (error: ApiError) => void
}

export const stale = () =>
  conflict(
    "This agent no longer waits for that tab request. Refresh and try again."
  )

function listedTab(value: unknown) {
  const { id, title, origin } = (value ?? {}) as Record<string, unknown>
  if (
    handle(id) &&
    typeof title === "string" &&
    typeof origin === "string" &&
    URL.canParse(origin)
  ) {
    const url = new URL(origin)
    if (
      (url.protocol === "https:" || url.protocol === "http:") &&
      url.origin === origin
    )
      return { id, title: title.slice(0, 300), origin }
  }
  throw conflict("Chrome sent an invalid tab listing.")
}

/** One broker per authenticated socket. Never store the device token or code
 * with pending operations, or echo arbitrary error text from the socket. */
export class RemoteTabs {
  enabled = false
  readonly #pending = new Map<string, Pending>()

  disable() {
    this.enabled = false
    for (const pending of this.#pending.values())
      pending.fail(
        conflict("Chrome disconnected or disabled remote tab sharing.")
      )
  }

  send(
    action: RemoteAction,
    request: TabRequest | undefined,
    socket: WebSocket,
    signal: AbortSignal
  ) {
    if (signal.aborted) throw conflict("Request cancelled.")
    if (this.#pending.size >= 32)
      throw new ApiError(429, "Too many remote tab requests.")
    const id = randomUUID()
    const message = {
      type: "remote-tabs",
      id,
      action: action.action,
      token: action.token,
      ...(action.action === "pair" ? { code: action.code } : {}),
      ...(request
        ? {
            target: {
              machineId: request.machineId,
              conversationId: request.conversationId,
              at: request.at,
            },
          }
        : {}),
      ...(action.action === "share" ? { tabId: action.tabId } : {}),
    }
    return new Promise<unknown>((resolve, reject) => {
      const abort = () => pending.fail(conflict("Request cancelled."))
      const timer = setTimeout(
        () => pending.fail(new ApiError(408, "Chrome did not answer in time.")),
        20_000
      )
      timer.unref()
      const clear = () => {
        clearTimeout(timer)
        signal.removeEventListener("abort", abort)
        return this.#pending.delete(id)
      }
      const pending: Pending = {
        action: action.action,
        ...(request ? { request } : {}),
        finish: (result) => {
          if (clear()) resolve(result)
        },
        fail: (error) => {
          if (!clear()) return
          reject(error)
          pending.cancel?.()
        },
      }
      this.#pending.set(id, pending)
      signal.addEventListener("abort", abort, { once: true })
      try {
        socket.send(JSON.stringify(message), (error) => {
          if (error) pending.fail(conflict("Chrome disconnected."))
        })
      } catch {
        pending.fail(conflict("Chrome disconnected."))
      }
    })
  }

  result(message: RemoteResult, current: (request: TabRequest) => boolean) {
    const pending = this.#pending.get(message.id)
    if (!pending || pending.binding) return
    if (message.error !== undefined) {
      pending.fail(
        forbidden(
          pending.action === "pair"
            ? "Chrome refused the code. Generate a new pairing code and try again."
            : "Chrome refused access. Refresh the tabs or pair this device again."
        )
      )
      return
    }
    const request = pending.request
    if (pending.action === "pair" && message.tabs === undefined)
      pending.finish({ ok: true })
    else if (
      pending.action === "list" &&
      request &&
      Array.isArray(message.tabs)
    ) {
      if (!current(request)) return pending.fail(stale())
      const { machineId, agentId, at, reason, title } = request
      try {
        pending.finish({
          ok: true,
          request: { machineId, agentId, at, reason, title },
          tabs: message.tabs.map(listedTab),
        })
      } catch {
        pending.fail(conflict("Chrome sent an invalid tab listing."))
      }
    } else pending.fail(conflict("Unexpected response from Chrome."))
  }

  claim(id: string, target: (Omit<Target, "at"> & { at?: number }) | null) {
    const pending = this.#pending.get(id)
    if (!pending || pending.binding) return
    if (pending.action !== "share") {
      pending.fail(conflict("Unexpected share from Chrome."))
      return
    }
    const request = pending.request
    if (
      !request ||
      target?.machineId !== request.machineId ||
      target.conversationId !== request.conversationId ||
      target.at !== request.at
    ) {
      pending.fail(stale())
      return
    }
    pending.binding = true
    return pending
  }
}
