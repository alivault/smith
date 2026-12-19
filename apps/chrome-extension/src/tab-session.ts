/**
 * One shared tab: a CDP endpoint for Playwright that has only this tab and
 * the tabs that it opens (its children).
 *
 * Adapted from the Playwright extension (microsoft/playwright,
 * packages/extension/src/clientSession.ts, ownedTab.ts and cdpPolicy.ts),
 * Copyright (c) Microsoft Corporation, Apache License 2.0. See NOTICE.
 *
 * Changes: one session owns one tab that the user shared, and the tabs that
 * this tab opens. Chrome is behind the `DebuggerApi` interface, so the code
 * runs in tests without Chrome. More CDP methods are refused: the agent must
 * not read the other tabs or the cookies of the full profile.
 *
 * Protocol: the messages are CDP with flat sessions.
 * - Command from Playwright: `{ id, method, params, sessionId? }`
 * - Response: `{ id, sessionId?, result }` or `{ id, sessionId?, error }`
 * - Event: `{ method, params, sessionId? }`
 *
 * Each attached tab is a page target with a session ID that this file makes
 * (`smith-tab-<n>`). The sessions of workers and frames keep Chrome's IDs.
 */

/** The Chrome APIs that a session uses. `background.ts` gives the real ones. */
export interface DebuggerApi {
  attach(tabId: number): Promise<void>
  detach(tabId: number): Promise<void>
  sendCommand(
    target: { tabId: number; sessionId?: string },
    method: string,
    params?: Record<string, unknown>
  ): Promise<unknown>
  /** Open a tab next to `openerTabId`. */
  createTab(options: {
    url?: string
    openerTabId: number
  }): Promise<{ id: number }>
  removeTab(tabId: number): Promise<void>
  /** Show or clear the badge of a tab. */
  badge(tabId: number, shared: boolean): void
}

export type CdpCommand = {
  id: number
  method: string
  params?: Record<string, unknown>
  sessionId?: string
}

export type CdpMessage = Record<string, unknown>

/**
 * Methods that change the browser and not one tab, or that read other
 * tabs or the cookies of the full profile.
 */
const REFUSED_METHODS = new Set([
  "Storage.setCookies",
  "Storage.clearCookies",
  "Storage.getCookies",
  "Network.clearBrowserCookies",
  "Network.clearBrowserCache",
  "Network.getAllCookies",
  "Browser.grantPermissions",
  "Browser.resetPermissions",
  "Browser.setPermission",
  "Browser.close",
  "Browser.crash",
  "Target.attachToTarget",
  "Target.attachToBrowserTarget",
  "Target.activateTarget",
  "Target.getTargets",
  "Target.exposeDevToolsProtocol",
  "Target.createBrowserContext",
  "Target.disposeBrowserContext",
  "Target.getBrowserContexts",
])

export function checkCdpMethod(method: string) {
  if (REFUSED_METHODS.has(method))
    throw new Error(
      `${method} is not allowed: Smith shares one tab, not the browser`
    )
}

/** Chrome does not let extensions debug these pages. */
const NON_DEBUGGABLE = ["chrome:", "chrome-extension:", "edge:", "devtools:"]

export function isDebuggableUrl(url: string | undefined) {
  return !NON_DEBUGGABLE.some((scheme) => url?.startsWith(scheme))
}

type Target = {
  tabId: number
  sessionId: string
  targetInfo: { targetId: string; [key: string]: unknown }
  /** The sessions of the workers and the frames of the tab. */
  children: Set<string>
}

export class TabSession {
  readonly rootTabId: number
  readonly #api: DebuggerApi
  readonly #send: (message: CdpMessage) => void
  readonly #onEnd: (reason: string) => void
  readonly #product: string
  readonly #userAgent: string
  /** The tabs of this session: the shared tab and its children. */
  readonly #tabs = new Set<number>()
  readonly #targets = new Map<number, Target>()
  readonly #attaching = new Map<number, Promise<Target>>()
  /** The tabs with an attached debugger. */
  readonly #attached = new Set<number>()
  #autoAttach = false
  #lastSessionId = 0
  #ended = false

  constructor(options: {
    tabId: number
    api: DebuggerApi
    /** Remote sharing verified the document after attaching the debugger. */
    alreadyAttached?: boolean
    /** Send a CDP response or event to Playwright. */
    send: (message: CdpMessage) => void
    /** The session ended; `reason` is for the agent. */
    onEnd: (reason: string) => void
    /** `navigator.userAgent`, for `Browser.getVersion`. */
    userAgent?: string
  }) {
    this.rootTabId = options.tabId
    this.#api = options.api
    this.#send = options.send
    this.#onEnd = options.onEnd
    this.#userAgent = options.userAgent ?? ""
    const version = /Chrome\/([\d.]+)/.exec(this.#userAgent)?.[1]
    this.#product = `Chrome/${version ?? "0.0.0.0"}`
    this.#tabs.add(options.tabId)
    if (options.alreadyAttached) this.#attached.add(options.tabId)
    options.api.badge(options.tabId, true)
  }

  get rootReady() {
    return this.#targets.has(this.rootTabId)
  }

  get ended() {
    return this.#ended
  }

  /** The tabs of the session, the shared tab first. */
  get tabIds() {
    return [...this.#tabs]
  }

  owns(tabId: number) {
    return this.#tabs.has(tabId)
  }

  /** A CDP command from Playwright. */
  async handle(command: CdpCommand) {
    const { id, sessionId } = command
    try {
      const result = await this.#command(
        command.method,
        command.params,
        sessionId
      )
      this.#reply({ id, ...(sessionId ? { sessionId } : {}), result })
    } catch (error) {
      this.#reply({
        id,
        ...(sessionId ? { sessionId } : {}),
        error: cdpError(error),
      })
    }
  }

  #reply(message: CdpMessage) {
    if (!this.#ended) this.#send(message)
  }

  async #command(
    method: string,
    params: Record<string, unknown> | undefined,
    sessionId: string | undefined
  ): Promise<unknown> {
    if (this.#ended) throw new Error("The tab is not shared any more")
    switch (method) {
      case "Browser.getVersion":
        return {
          protocolVersion: "1.3",
          product: this.#product,
          revision: "",
          userAgent: this.#userAgent,
          jsVersion: "",
        }
      case "Browser.setDownloadBehavior":
        // The downloads of the user do not change.
        return {}
      case "Target.setAutoAttach":
        if (sessionId) break
        this.#autoAttach = true
        await Promise.all(
          [...this.#tabs].map((tabId) =>
            this.#attach(tabId).catch(() => undefined)
          )
        )
        return {}
      case "Target.setDiscoverTargets":
        // The other tabs stay hidden.
        if (sessionId) break
        return {}
      case "Target.getTargetInfo":
        if (sessionId) break
        return {}
      case "Target.createTarget":
        return this.#createTarget(
          typeof params?.url === "string" ? params.url : undefined
        )
      case "Target.closeTarget":
        return this.#closeTarget(params?.targetId)
    }
    checkCdpMethod(method)
    const target = this.#targetFor(method, sessionId)
    if (method === "Page.close" && target.tabId === this.rootTabId)
      throw new Error("The agent cannot close the tab that you shared")
    return this.#api.sendCommand(
      target.sessionId === sessionId || !sessionId
        ? { tabId: target.tabId }
        : { tabId: target.tabId, sessionId },
      method,
      params
    )
  }

  async #createTarget(url: string | undefined) {
    const tab = await this.#api.createTab({
      ...(url ? { url } : {}),
      openerTabId: this.rootTabId,
    })
    if (this.#ended) throw new Error("The tab is not shared any more")
    this.#tabs.add(tab.id)
    this.#api.badge(tab.id, true)
    const target = await this.#attach(tab.id)
    return { targetId: target.targetInfo.targetId }
  }

  async #closeTarget(targetId: unknown) {
    const target = [...this.#targets.values()].find(
      (entry) => entry.targetInfo.targetId === targetId
    )
    // The shared tab belongs to the user: the agent cannot close it.
    if (!target || target.tabId === this.rootTabId) return { success: false }
    await this.#api.removeTab(target.tabId)
    return { success: true }
  }

  /** A command with no session is for the browser: send it to a tab. */
  #targetFor(method: string, sessionId: string | undefined) {
    if (!sessionId) {
      const target =
        this.#targets.get(this.rootTabId) ?? [...this.#targets.values()][0]
      if (!target)
        throw new Error(`No attached tab for the browser command ${method}`)
      return target
    }
    const target = [...this.#targets.values()].find(
      (entry) => entry.sessionId === sessionId || entry.children.has(sessionId)
    )
    if (!target) throw new Error(`No tab found for sessionId: ${sessionId}`)
    return target
  }

  #attach(tabId: number): Promise<Target> {
    const existing = this.#targets.get(tabId)
    if (existing) return Promise.resolve(existing)
    const pending = this.#attaching.get(tabId)
    if (pending) return pending
    const attach = (async () => {
      if (!this.#attached.has(tabId)) await this.#api.attach(tabId)
      if (this.#ended || !this.#tabs.has(tabId)) {
        await this.#api.detach(tabId).catch(() => undefined)
        throw new Error(`Tab ${tabId} is not shared`)
      }
      this.#attached.add(tabId)
      const { targetInfo } = (await this.#api.sendCommand(
        { tabId },
        "Target.getTargetInfo"
      )) as { targetInfo: Target["targetInfo"] }
      if (this.#ended || !this.#tabs.has(tabId))
        throw new Error(`Tab ${tabId} is not shared`)
      const target: Target = {
        tabId,
        sessionId: `smith-tab-${++this.#lastSessionId}`,
        targetInfo,
        children: new Set(),
      }
      this.#targets.set(tabId, target)
      this.#send({
        method: "Target.attachedToTarget",
        params: {
          sessionId: target.sessionId,
          targetInfo: { ...targetInfo, attached: true },
          waitingForDebugger: false,
        },
      })
      return target
    })().finally(() => this.#attaching.delete(tabId))
    this.#attaching.set(tabId, attach)
    return attach
  }

  /** An event of `chrome.debugger.onEvent`. */
  debuggerEvent(
    source: { tabId?: number; sessionId?: string },
    method: string,
    params?: unknown
  ) {
    if (this.#ended || source.tabId === undefined) return
    const target = this.#targets.get(source.tabId)
    if (!target) return
    const child = (params ?? {}) as { sessionId?: string }
    if (method === "Target.attachedToTarget" && child.sessionId)
      target.children.add(child.sessionId)
    else if (method === "Target.detachedFromTarget" && child.sessionId)
      target.children.delete(child.sessionId)
    this.#send({
      sessionId: source.sessionId ?? target.sessionId,
      method,
      ...(params === undefined ? {} : { params }),
    })
  }

  /** `chrome.debugger.onDetach`: Chrome or the user detached the debugger. */
  debuggerDetached(tabId: number, reason: string) {
    if (!this.#tabs.has(tabId)) return
    this.#attached.delete(tabId)
    if (tabId === this.rootTabId) {
      this.end(
        reason === "canceled_by_user"
          ? "The user closed Chrome's debugging bar"
          : `Chrome detached the debugger (${reason})`
      )
      return
    }
    this.#release(tabId)
  }

  /** `chrome.tabs.onCreated`: a page of the session opened a tab. */
  tabCreated(tab: { id?: number; openerTabId?: number }) {
    if (this.#ended || tab.id === undefined) return
    if (tab.openerTabId === undefined || !this.#tabs.has(tab.openerTabId))
      return
    if (this.#tabs.has(tab.id)) return
    this.#tabs.add(tab.id)
    this.#api.badge(tab.id, true)
    if (this.#autoAttach) void this.#attach(tab.id).catch(() => undefined)
  }

  /** `chrome.tabs.onRemoved`. */
  tabRemoved(tabId: number) {
    if (!this.#tabs.has(tabId)) return
    this.#attached.delete(tabId)
    if (tabId === this.rootTabId) {
      this.end("The user closed the shared tab")
      return
    }
    this.#release(tabId)
  }

  /** `chrome.tabs.onUpdated` with a new URL: Chrome clears the badge. */
  tabNavigated(tabId: number) {
    if (this.#tabs.has(tabId) && !this.#ended) this.#api.badge(tabId, true)
  }

  #release(tabId: number) {
    this.#tabs.delete(tabId)
    this.#api.badge(tabId, false)
    const target = this.#targets.get(tabId)
    if (!target) return
    this.#targets.delete(tabId)
    this.#send({
      method: "Target.detachedFromTarget",
      params: {
        sessionId: target.sessionId,
        targetId: target.targetInfo.targetId,
      },
    })
  }

  /**
   * End the session: detach the debuggers, clear the badges. The tabs stay
   * open. `onEnd` gets the reason one time.
   */
  end(reason: string) {
    if (this.#ended) return
    this.#ended = true
    for (const tabId of this.#tabs) {
      this.#api.badge(tabId, false)
      if (this.#attached.has(tabId))
        void this.#api.detach(tabId).catch(() => undefined)
    }
    this.#attached.clear()
    this.#targets.clear()
    this.#onEnd(reason)
  }
}

/** `chrome.debugger` gives the CDP error as JSON in the message. */
function cdpError(error: unknown): { code?: number; message: string } {
  const message = error instanceof Error ? error.message : String(error)
  try {
    const parsed = JSON.parse(message) as { code?: number; message?: unknown }
    if (typeof parsed.message === "string")
      return {
        ...(typeof parsed.code === "number" ? { code: parsed.code } : {}),
        message: parsed.message,
      }
  } catch {
    // Not JSON.
  }
  return { message }
}
